//! Rows as one block of bytes that JavaScript copies out in a single step and hands on to another thread.

use crate::database::Value;

const MISSING: u8 = 0;
const NULL: u8 = 1;
const NUMBER: u8 = 2;
/// Beyond 2^53 a number would lose digits.
const BIG_INTEGER: u8 = 3;
const TEXT: u8 = 4;
const BLOB: u8 = 5;
const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

/// `values` holds a number, or for text and blobs the end of the value: UTF-16 units in `text`, bytes in `blob`.
#[derive(Default)]
pub struct Table {
    columns: usize,
    kinds: Vec<u8>,
    values: Vec<f64>,
    text: Vec<u8>,
    units: usize,
    blob: Vec<u8>,
}

impl Table {
    pub fn new(columns: usize) -> Self {
        Self { columns, ..Self::default() }
    }

    pub fn rows(&self) -> usize {
        self.kinds.len() / self.columns.max(1)
    }

    pub fn text_bytes(&self) -> usize {
        self.text.len()
    }

    fn cell(&mut self, kind: u8, value: f64) {
        self.kinds.push(kind);
        self.values.push(value);
    }

    pub fn push(&mut self, value: Value) {
        match value {
            Value::Missing => self.cell(MISSING, 0.0),
            Value::Null => self.cell(NULL, 0.0),
            Value::Int(value) if value.abs_diff(0) <= MAX_SAFE_INTEGER as u64 => self.cell(NUMBER, value as f64),
            Value::Int(value) => {
                let digits = value.to_string();
                self.units += digits.len();
                self.text.extend_from_slice(digits.as_bytes());
                self.cell(BIG_INTEGER, self.units as f64);
            }
            Value::Real(value) => self.cell(NUMBER, value),
            Value::Text(raw) => {
                self.push_text(raw);
                self.cell(TEXT, self.units as f64);
            }
            Value::Blob(raw) => {
                self.blob.extend_from_slice(raw);
                self.cell(BLOB, self.blob.len() as f64);
            }
        }
    }

    /// Like `TextDecoder`: without a leading byte order mark and with U+FFFD for invalid bytes.
    fn push_text(&mut self, raw: &[u8]) {
        let raw = raw.strip_prefix(b"\xef\xbb\xbf").unwrap_or(raw);
        if raw.is_ascii() {
            self.units += raw.len();
            self.text.extend_from_slice(raw);
            return;
        }
        let text = String::from_utf8_lossy(raw);
        // One unit per leading byte, two for characters of four bytes.
        self.units += text.bytes().map(|byte| usize::from(byte & 0xc0 != 0x80) + usize::from(byte >= 0xf0)).sum::<usize>();
        self.text.extend_from_slice(text.as_bytes());
    }

    fn write(&self, out: &mut Vec<u8>) {
        for size in [self.rows(), self.columns, self.text.len(), self.blob.len()] {
            out.extend_from_slice(&(size as u32).to_le_bytes());
        }
        for value in &self.values {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for bytes in [&self.kinds, &self.text, &self.blob] {
            out.extend_from_slice(bytes);
        }
        out.resize(out.len().next_multiple_of(8), 0);
    }
}

pub fn encode(tables: &[&Table]) -> Vec<u8> {
    let size = tables.iter().map(|table| 24 + table.kinds.len() * 9 + table.text.len() + table.blob.len()).sum();
    let mut out = Vec::with_capacity(size);
    for table in tables {
        table.write(&mut out);
    }
    out
}
