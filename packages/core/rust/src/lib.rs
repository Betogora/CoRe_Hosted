//! Reads Anki collections for the import. JavaScript passes plain numbers and byte ranges; `packages/core/src/ankiCollection.ts`
//! is the only caller. Every fallible function returns 0 on failure and leaves the message in `result`.

pub mod batch;
pub mod collection;
pub mod database;
pub mod zstd;

use std::cell::RefCell;

use collection::{Collection, Selection};
use database::{Bytes, Database};

#[derive(Default)]
struct State {
    incoming: Bytes,
    collection: Option<Collection>,
    result: Vec<u8>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

fn run(work: impl FnOnce(&mut State) -> Result<u32, String>) -> u32 {
    STATE.with_borrow_mut(|state| {
        state.result = Vec::new();
        work(state).unwrap_or_else(|message| {
            state.result = message.into_bytes();
            0
        })
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn allocate(length: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::new();
    if buffer.try_reserve_exact(length).is_err() {
        return std::ptr::null_mut();
    }
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` comes from `allocate(length)` and is not used afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn release(pointer: *mut u8, length: usize) {
    drop(unsafe { Vec::from_raw_parts(pointer, 0, length) });
}

unsafe fn input<'a, T>(pointer: *const T, length: usize) -> &'a [T] {
    if length == 0 { &[] } else { unsafe { std::slice::from_raw_parts(pointer, length) } }
}

#[unsafe(no_mangle)]
pub extern "C" fn result_pointer() -> *const u8 {
    STATE.with_borrow(|state| state.result.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn result_length() -> usize {
    STATE.with_borrow(|state| state.result.len())
}

/// Adds the next bytes of the collection file.
///
/// # Safety
/// `pointer` and `length` describe initialized memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn append(pointer: *const u8, length: usize) -> u32 {
    run(|state| state.incoming.push(unsafe { input(pointer, length) }).map(|()| 1))
}

/// Adds a Zstandard-compressed collection file; 2 when the data are damaged or hold no SQLite file.
///
/// # Safety
/// As for `append`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn append_zstd(pointer: *const u8, length: usize) -> u32 {
    run(|state| {
        let mut bytes = Bytes::default();
        let mut refused = None;
        let unpacked = zstd::unpack(unsafe { input(pointer, length) }, |piece| bytes.push(piece).inspect_err(|message| refused = Some(message.clone())));
        if let Some(message) = refused {
            return Err(message);
        }
        if unpacked.is_err() || !bytes.is_sqlite() {
            return Ok(2);
        }
        state.incoming = bytes;
        Ok(1)
    })
}

/// Unpacks a single file of at most `limit` bytes into the result.
///
/// # Safety
/// As for `append`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn unpack_zstd(pointer: *const u8, length: usize, limit: usize) -> u32 {
    run(|state| {
        let mut out = Vec::new();
        zstd::unpack(unsafe { input(pointer, length) }, |piece| {
            if out.len() + piece.len() > limit || out.try_reserve(piece.len()).is_err() {
                return Err("Eine Datei des Pakets ist entpackt zu groß.".to_string());
            }
            out.extend_from_slice(piece);
            Ok(())
        })?;
        state.result = out;
        Ok(1)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn open() -> u32 {
    run(|state| {
        state.collection = Some(Collection::new(Database::new(std::mem::take(&mut state.incoming))?));
        Ok(1)
    })
}

/// A root page followed by column numbers, -1 for a column the table lacks.
fn selection(numbers: &[i32]) -> Selection {
    match numbers {
        [root, columns @ ..] => Selection { root: *root as u32, columns: columns.iter().map(|&column| usize::try_from(column).ok()).collect() },
        [] => Selection::default(),
    }
}

fn opened(state: &mut State) -> Result<&mut Collection, String> {
    state.collection.as_mut().ok_or_else(|| "Es ist keine Anki-Collection geöffnet.".to_string())
}

/// # Safety
/// `pointer` holds `length` numbers, see `selection`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn read_table(pointer: *const i32, length: usize) -> u32 {
    run(|state| {
        state.result = opened(state)?.table(&selection(unsafe { input(pointer, length) }))?;
        Ok(1)
    })
}

/// # Safety
/// `pointer` holds the selections of notes, cards and reviews one after the other, with `notes`, `cards` and `reviews` numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn select(pointer: *const i32, notes: usize, cards: usize, reviews: usize) -> u32 {
    run(|state| {
        let numbers = unsafe { input(pointer, notes + cards + reviews) };
        let (notes, rest) = numbers.split_at(notes);
        let (cards, reviews) = rest.split_at(cards);
        opened(state)?.select(selection(notes), selection(cards), selection(reviews)).map(|()| 1)
    })
}

/// 1 with a batch in the result, 2 after the last one.
#[unsafe(no_mangle)]
pub extern "C" fn next_batch() -> u32 {
    run(|state| {
        Ok(match opened(state)?.next_batch()? {
            Some(batch) => {
                state.result = batch;
                1
            }
            None => 2,
        })
    })
}

/// Notes (0), cards (1) or reviews (2) read so far.
#[unsafe(no_mangle)]
pub extern "C" fn count(table: usize) -> u32 {
    STATE.with_borrow(|state| state.collection.as_ref().map_or(0, |collection| collection.counts()[table] as u32))
}
