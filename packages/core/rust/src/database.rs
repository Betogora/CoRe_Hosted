//! Read-only SQLite file: pages, B-trees and records of the format described at sqlite.org/fileformat2.html.

use std::borrow::Cow;

/// Pages never cross a segment, so a growing file is stored without ever being copied.
const SEGMENT: usize = 1 << 20;
/// Largest collection that is unpacked, declared or not.
const MAX_BYTES: usize = 1536 << 20;
const MAX_DEPTH: usize = 64;

pub type Result<T> = std::result::Result<T, String>;

fn fail<T>(message: &str) -> Result<T> {
    Err(message.to_string())
}

#[derive(Default)]
pub struct Bytes {
    segments: Vec<Vec<u8>>,
    pub len: usize,
}

impl Bytes {
    pub fn is_sqlite(&self) -> bool {
        self.segments.first().is_some_and(|head| head.starts_with(b"SQLite format 3\0"))
    }

    pub fn push(&mut self, mut data: &[u8]) -> Result<()> {
        if self.len + data.len() > MAX_BYTES {
            return fail("Die Anki-Collection ist größer als 1,5 GiB und wird nicht im Browser importiert.");
        }
        while !data.is_empty() {
            let used = self.len % SEGMENT;
            if used == 0 {
                let mut segment = Vec::new();
                if segment.try_reserve_exact(SEGMENT).is_err() {
                    return fail("Für diese Anki-Collection reicht der Arbeitsspeicher nicht.");
                }
                self.segments.push(segment);
            }
            let take = data.len().min(SEGMENT - used);
            self.segments.last_mut().unwrap().extend_from_slice(&data[..take]);
            self.len += take;
            data = &data[take..];
        }
        Ok(())
    }
}

pub struct Database {
    bytes: Bytes,
    page_size: usize,
    reserved: usize,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Value<'a> {
    /// The record has fewer values than the table has columns.
    Missing,
    Null,
    Int(i64),
    Real(f64),
    Text(&'a [u8]),
    Blob(&'a [u8]),
}

/// A row by its place in the file.
#[derive(Clone, Copy)]
pub struct Place {
    pub page: u32,
    pub cell: u16,
}

fn u16_at(data: &[u8], at: usize) -> Result<usize> {
    match data.get(at..at + 2) {
        Some(b) => Ok(usize::from(b[0]) << 8 | usize::from(b[1])),
        None => fail("SQLite-16-Bit-Feld liegt außerhalb der SQLite-Datei."),
    }
}

fn u32_at(data: &[u8], at: usize) -> Result<u32> {
    match data.get(at..at + 4) {
        Some(b) => Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]])),
        None => fail("SQLite-32-Bit-Feld liegt außerhalb der SQLite-Datei."),
    }
}

fn varint(data: &[u8], at: &mut usize) -> Result<i64> {
    let mut value = 0u64;
    for index in 0..9 {
        let Some(&byte) = data.get(*at) else { return fail("SQLite-Varint liegt außerhalb der SQLite-Datei.") };
        *at += 1;
        if index == 8 {
            return Ok((value << 8 | u64::from(byte)) as i64);
        }
        value = value << 7 | u64::from(byte & 0x7f);
        if byte & 0x80 == 0 {
            break;
        }
    }
    Ok(value as i64)
}

fn length(value: i64, invalid: &str) -> Result<usize> {
    usize::try_from(value).ok().filter(|&length| length <= MAX_BYTES).ok_or_else(|| invalid.to_string())
}

/// Reads the values of a record in order; `wanted[i]` is the output position of column `i`, if it is wanted at all.
fn record<'a>(data: &'a [u8], wanted: &[Option<usize>], out: &mut [Value<'a>]) -> Result<()> {
    let mut at = 0;
    let header = length(varint(data, &mut at)?, "SQLite-Recordheader hat eine ungültige Größe.")?;
    if header < at {
        return fail("SQLite-Recordheader hat eine ungültige Größe.");
    }
    if header > data.len() {
        return fail("SQLite-Recordheader liegt außerhalb der SQLite-Datei.");
    }
    let mut body = header;
    let mut column = 0;
    while at < header {
        let kind = varint(data, &mut at)?;
        let size = match kind {
            0 | 8 | 9 => 0,
            1..=4 => kind as usize,
            5 => 6,
            6 | 7 => 8,
            10 | 11 => return Err(format!("SQLite-Serialtyp {kind} wird nicht unterstützt.")),
            _ => length((kind - 12) / 2, "SQLite-Serialtyp ist zu groß.")?,
        };
        if kind < 0 {
            return fail("SQLite-Serialtyp ist zu groß.");
        }
        let Some(raw) = data.get(body..body + size) else {
            return fail("SQLite-Recordwert liegt außerhalb der SQLite-Datei.");
        };
        body += size;
        if let Some(Some(position)) = wanted.get(column) {
            out[*position] = match kind {
                0 => Value::Null,
                8 => Value::Int(0),
                9 => Value::Int(1),
                7 => Value::Real(f64::from_be_bytes(raw.try_into().unwrap())),
                1..=6 => {
                    let sign = if raw[0] & 0x80 != 0 { -1i64 } else { 0 };
                    Value::Int(raw.iter().fold(sign, |value, &byte| value << 8 | i64::from(byte)))
                }
                _ if kind % 2 == 1 => Value::Text(raw),
                _ => Value::Blob(raw),
            };
        }
        column += 1;
    }
    Ok(())
}

struct Page<'a> {
    data: &'a [u8],
    header: usize,
    kind: u8,
    cells: usize,
}

impl Page<'_> {
    fn interior(&self) -> bool {
        self.kind == 0x05 || self.kind == 0x02
    }
}

pub struct Row<'a> {
    pub rowid: Option<i64>,
    payload: Cow<'a, [u8]>,
}

impl Row<'_> {
    /// The values of the wanted columns in the order of `count` output positions.
    pub fn values(&self, wanted: &[Option<usize>], count: usize) -> Result<Vec<Value<'_>>> {
        let mut out = vec![Value::Missing; count];
        record(&self.payload, wanted, &mut out)?;
        Ok(out)
    }
}

/// Walks a table in key order without holding more than the path to the current page.
pub struct Cursor {
    path: Vec<(u32, usize)>,
    visited: Vec<u64>,
}

impl Database {
    pub fn new(bytes: Bytes) -> Result<Self> {
        if bytes.len < 100 {
            return fail("Die SQLite-Datenbank ist abgeschnitten.");
        }
        let head = &bytes.segments[0];
        if !bytes.is_sqlite() {
            return fail("Die Anki-Collection ist keine gültige SQLite-Datenbank.");
        }
        let raw = u16_at(head, 16)?;
        let page_size = if raw == 1 { 65536 } else { raw };
        if page_size < 512 || !page_size.is_power_of_two() {
            return fail("Die SQLite-Seitengröße ist ungültig.");
        }
        if bytes.len % page_size != 0 {
            return fail("Die SQLite-Dateigröße passt nicht zur Seitengröße.");
        }
        let reserved = usize::from(head[20]);
        if page_size - reserved < 480 {
            return fail("Der reservierte SQLite-Seitenbereich ist ungültig.");
        }
        Ok(Self { bytes, page_size, reserved })
    }

    fn page_bytes(&self, number: u32) -> Result<&[u8]> {
        let index = (number as usize).wrapping_sub(1);
        if number == 0 || index >= self.bytes.len / self.page_size {
            return Err(format!("SQLite-Seitenreferenz {number} ist ungültig."));
        }
        let at = index * self.page_size;
        Ok(&self.bytes.segments[at / SEGMENT][at % SEGMENT..][..self.page_size])
    }

    fn page(&self, number: u32) -> Result<Page<'_>> {
        let data = self.page_bytes(number)?;
        let header = if number == 1 { 100 } else { 0 };
        let kind = data[header];
        if !matches!(kind, 0x02 | 0x05 | 0x0a | 0x0d) {
            return Err(format!("SQLite-Seitentyp {kind} wird im MVP noch nicht gelesen."));
        }
        Ok(Page { data, header, kind, cells: u16_at(data, header + 3)? })
    }

    fn cell_offset(&self, page: &Page, index: usize) -> Result<usize> {
        let pointers = page.header + if page.interior() { 12 } else { 8 };
        let at = u16_at(page.data, pointers + index * 2)?;
        if at < pointers || at + 4 > page.data.len() {
            return fail("SQLite-Zelloffset ist ungültig.");
        }
        Ok(at)
    }

    fn payload<'a>(&'a self, page: &Page<'a>, at: usize, total: i64) -> Result<Cow<'a, [u8]>> {
        let total = length(total, "SQLite-Payloadgröße ist ungültig.")?;
        if total > self.bytes.len {
            return fail("SQLite-Payloadgröße ist ungültig.");
        }
        let usable = self.page_size - self.reserved;
        let max_local = if page.kind == 0x0d { usable - 35 } else { (usable - 12) * 64 / 255 - 23 };
        let min_local = (usable - 12) * 32 / 255 - 23;
        let local = if total <= max_local {
            total
        } else {
            let candidate = min_local + (total - min_local) % (usable - 4);
            if candidate <= max_local { candidate } else { min_local }
        };
        let Some(first) = page.data.get(at..at + local) else {
            return fail("Lokaler SQLite-Payload liegt außerhalb der SQLite-Datei.");
        };
        if local == total {
            return Ok(Cow::Borrowed(first));
        }
        let mut out = Vec::with_capacity(total);
        out.extend_from_slice(first);
        let mut next = u32_at(page.data, at + local)?;
        // Every page adds bytes until the payload is complete, so a cycle ends at its length.
        while next != 0 && out.len() < total {
            let data = self.page_bytes(next)?;
            let take = (usable - 4).min(total - out.len());
            out.extend_from_slice(&data[4..4 + take]);
            next = u32_at(data, 0)?;
        }
        if out.len() != total {
            return fail("SQLite-Overflow-Kette endet vor dem vollständigen Payload.");
        }
        Ok(Cow::Owned(out))
    }

    fn row_on<'a>(&'a self, page: &Page<'a>, index: usize) -> Result<Row<'a>> {
        let mut at = self.cell_offset(page, index)? + if page.kind == 0x02 { 4 } else { 0 };
        let total = varint(page.data, &mut at)?;
        let rowid = if page.kind == 0x0d { Some(varint(page.data, &mut at)?) } else { None };
        Ok(Row { rowid, payload: self.payload(page, at, total)? })
    }

    pub fn row(&self, place: Place) -> Result<Row<'_>> {
        self.row_on(&self.page(place.page)?, usize::from(place.cell))
    }

    pub fn cursor(&self, root: u32) -> Cursor {
        Cursor { path: vec![(root, 0)], visited: Vec::new() }
    }

    /// The next row in key order; tables without rowids also keep rows on their inner pages.
    pub fn next(&self, cursor: &mut Cursor) -> Result<Option<(Place, Row<'_>)>> {
        while let Some(&(number, step)) = cursor.path.last() {
            let page = self.page(number)?;
            if step == 0 {
                let (word, bit) = (number as usize / 64, number % 64);
                if cursor.visited.len() <= word {
                    cursor.visited.resize(word + 1, 0);
                }
                if cursor.visited[word] >> bit & 1 == 1 || cursor.path.len() > MAX_DEPTH {
                    return fail("SQLite-B-Baum enthält eine zyklische Seitenreferenz.");
                }
                cursor.visited[word] |= 1 << bit;
            }
            cursor.path.last_mut().unwrap().1 += 1;
            if !page.interior() {
                if step < page.cells {
                    return Ok(Some((Place { page: number, cell: step as u16 }, self.row_on(&page, step)?)));
                }
                cursor.path.pop();
                continue;
            }
            // Steps alternate between child `i` and, on index pages, the row beside it.
            let index = step / 2;
            if step % 2 == 0 {
                let child = if index < page.cells {
                    u32_at(page.data, self.cell_offset(&page, index)?)?
                } else {
                    u32_at(page.data, page.header + 8)?
                };
                cursor.path.push((child, 0));
            } else if index >= page.cells {
                cursor.path.pop();
            } else if page.kind == 0x02 {
                return Ok(Some((Place { page: number, cell: index as u16 }, self.row_on(&page, index)?)));
            }
        }
        Ok(None)
    }
}
