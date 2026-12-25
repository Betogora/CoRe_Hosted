//! Splits a collection into batches that can be translated on their own: notes with all their cards and answers.

use std::collections::{HashMap, HashSet};

use crate::batch::{Table, encode};
use crate::database::{Cursor, Database, Place, Result, Value};

const BATCH_NOTES: usize = 500;
const BATCH_TEXT: usize = 1 << 20;

/// A table's root page and the position of each wanted column in its records; None for a column the table lacks.
#[derive(Default, Clone)]
pub struct Selection {
    pub root: u32,
    pub columns: Vec<Option<usize>>,
}

impl Selection {
    /// Output position per record column, as `Row::values` expects it.
    fn wanted(&self) -> Vec<Option<usize>> {
        let mut wanted = vec![None; self.columns.iter().flatten().max().map_or(0, |last| last + 1)];
        for (position, column) in self.columns.iter().enumerate() {
            if let Some(column) = column {
                wanted[*column] = Some(position);
            }
        }
        wanted
    }
}

/// Ids are integers; generated decks may hold anything else, which is compared by its text.
#[derive(PartialEq, Eq, Hash, PartialOrd, Ord, Clone)]
enum Key {
    Int(i64),
    Other(Vec<u8>),
}

fn key(value: Value, rowid: Option<i64>) -> Key {
    match value {
        Value::Int(value) => Key::Int(value),
        Value::Null if rowid.is_some() => Key::Int(rowid.unwrap()),
        Value::Real(value) if value.fract() == 0.0 && value.abs() < 9e15 => Key::Int(value as i64),
        Value::Real(value) => Key::Other(value.to_string().into_bytes()),
        Value::Text(raw) => match std::str::from_utf8(raw).ok().and_then(|text| text.parse::<i64>().ok().filter(|value| value.to_string() == text)) {
            Some(value) => Key::Int(value),
            None => Key::Other(raw.to_vec()),
        },
        Value::Blob(raw) => Key::Other([b"\0", raw].concat()),
        Value::Null => Key::Other(b"null".to_vec()),
        Value::Missing => Key::Other(b"undefined".to_vec()),
    }
}

/// The rows of a table by one of their columns, in table order per key.
#[derive(Default)]
struct Index {
    entries: Vec<(i64, Place)>,
    others: HashMap<Vec<u8>, Vec<Place>>,
    rows: usize,
}

impl Index {
    fn build(database: &Database, selection: &Selection, column: usize) -> Result<Self> {
        let mut index = Self::default();
        if selection.root == 0 {
            return Ok(index);
        }
        let wanted = selection.wanted();
        let mut cursor = database.cursor(selection.root);
        while let Some((place, row)) = database.next(&mut cursor)? {
            index.rows += 1;
            match key(row.values(&wanted, selection.columns.len())?[column], None) {
                Key::Int(value) => index.entries.push((value, place)),
                Key::Other(text) => index.others.entry(text).or_default().push(place),
            }
        }
        index.entries.sort_by_key(|&(key, _)| key);
        Ok(index)
    }

    fn get(&self, key: &Key) -> Vec<Place> {
        match key {
            Key::Int(value) => {
                let start = self.entries.partition_point(|entry| entry.0 < *value);
                self.entries[start..].iter().take_while(|entry| entry.0 == *value).map(|entry| entry.1).collect()
            }
            Key::Other(text) => self.others.get(text).cloned().unwrap_or_default(),
        }
    }
}

pub struct Collection {
    pub database: Database,
    notes: Selection,
    cards: Selection,
    reviews: Selection,
    cards_by_note: Index,
    reviews_by_card: Index,
    cursor: Option<Cursor>,
    note_count: usize,
    /// Cards already handed out, only tracked when the package has a review history.
    seen_cards: HashSet<Key>,
}

impl Collection {
    pub fn new(database: Database) -> Self {
        Self {
            database,
            notes: Selection::default(),
            cards: Selection::default(),
            reviews: Selection::default(),
            cards_by_note: Index::default(),
            reviews_by_card: Index::default(),
            cursor: None,
            note_count: 0,
            seen_cards: HashSet::new(),
        }
    }

    pub fn table(&self, selection: &Selection) -> Result<Vec<u8>> {
        // The row's own id leads its values.
        let mut table = Table::new(selection.columns.len() + 1);
        let wanted = selection.wanted();
        let mut cursor = self.database.cursor(selection.root);
        while let Some((_, row)) = self.database.next(&mut cursor)? {
            table.push(row.rowid.map_or(Value::Null, Value::Int));
            for value in row.values(&wanted, selection.columns.len())? {
                table.push(value);
            }
        }
        Ok(encode(&[&table]))
    }

    /// In every selection the first column is the row's id, in cards and reviews the second one its owner.
    pub fn select(&mut self, notes: Selection, cards: Selection, reviews: Selection) -> Result<()> {
        self.cards_by_note = Index::build(&self.database, &cards, 1)?;
        self.reviews_by_card = Index::build(&self.database, &reviews, 1)?;
        self.cursor = (notes.root != 0).then(|| self.database.cursor(notes.root));
        (self.notes, self.cards, self.reviews) = (notes, cards, reviews);
        Ok(())
    }

    /// Rows read so far, complete after the last batch: notes, cards, reviews.
    pub fn counts(&self) -> [usize; 3] {
        [self.note_count, self.cards_by_note.rows, self.reviews_by_card.rows]
    }

    fn push_row(&self, table: &mut Table, wanted: &[Option<usize>], columns: usize, place: Place) -> Result<Key> {
        let row = self.database.row(place)?;
        let values = row.values(wanted, columns)?;
        let id = key(values[0], row.rowid);
        push_values(table, &values, row.rowid);
        Ok(id)
    }

    /// The next notes that have cards; the last batch holds the reviews of cards no note owns. None after that.
    pub fn next_batch(&mut self) -> Result<Option<Vec<u8>>> {
        let Some(mut cursor) = self.cursor.take() else { return Ok(None) };
        let (note_columns, card_columns, review_columns) = (self.notes.wanted(), self.cards.wanted(), self.reviews.wanted());
        let mut notes = Table::new(self.notes.columns.len());
        let mut cards = Table::new(self.cards.columns.len());
        let mut reviews = Table::new(self.reviews.columns.len());
        let mut done = true;
        while let Some((_, row)) = self.database.next(&mut cursor)? {
            self.note_count += 1;
            let values = row.values(&note_columns, self.notes.columns.len())?;
            let owned = self.cards_by_note.get(&key(values[0], row.rowid));
            if owned.is_empty() {
                continue;
            }
            push_values(&mut notes, &values, row.rowid);
            for place in owned {
                let card = self.push_row(&mut cards, &card_columns, self.cards.columns.len(), place)?;
                if self.reviews_by_card.rows == 0 {
                    continue;
                }
                for place in self.reviews_by_card.get(&card) {
                    self.push_row(&mut reviews, &review_columns, self.reviews.columns.len(), place)?;
                }
                self.seen_cards.insert(card);
            }
            if notes.rows() >= BATCH_NOTES || notes.text_bytes() >= BATCH_TEXT {
                done = false;
                break;
            }
        }
        if done {
            for &(id, place) in &self.reviews_by_card.entries {
                if !self.seen_cards.contains(&Key::Int(id)) {
                    self.push_row(&mut reviews, &review_columns, self.reviews.columns.len(), place)?;
                }
            }
            for (id, places) in &self.reviews_by_card.others {
                if !self.seen_cards.contains(&Key::Other(id.clone())) {
                    for &place in places {
                        self.push_row(&mut reviews, &review_columns, self.reviews.columns.len(), place)?;
                    }
                }
            }
        } else {
            self.cursor = Some(cursor);
        }
        Ok(Some(encode(&[&notes, &cards, &reviews])))
    }
}

/// An `INTEGER PRIMARY KEY` is stored as NULL in the record; its value is the rowid.
fn push_values(table: &mut Table, values: &[Value], rowid: Option<i64>) {
    for (position, value) in values.iter().enumerate() {
        table.push(match (position, value, rowid) {
            (0, Value::Null, Some(rowid)) => Value::Int(rowid),
            _ => *value,
        });
    }
}
