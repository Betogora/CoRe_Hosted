use ruzstd::decoding::errors::{FrameDecoderError, ReadFrameHeaderError};
use ruzstd::decoding::{BlockDecodingStrategy, FrameDecoder};

const STEP: usize = 1 << 20;

/// Unpacks all frames of `input` piece by piece, so `sink` can stop a file that grows beyond its limit.
pub fn unpack(mut input: &[u8], mut sink: impl FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
    let damaged = |_| "Die Zstandard-Daten sind beschädigt.".to_string();
    let mut decoder = FrameDecoder::new();
    let mut buffer = vec![0; 1 << 16];
    while !input.is_empty() {
        match decoder.reset(&mut input) {
            Err(FrameDecoderError::ReadFrameHeaderError(ReadFrameHeaderError::SkipFrame { length, .. })) => {
                input = input.get(length as usize..).ok_or("Die Zstandard-Daten sind beschädigt.")?;
                continue;
            }
            result => result.map_err(damaged)?,
        }
        while !decoder.is_finished() || decoder.can_collect() > 0 {
            if !decoder.is_finished() {
                decoder.decode_blocks(&mut input, BlockDecodingStrategy::UptoBytes(STEP)).map_err(damaged)?;
            }
            loop {
                let read = std::io::Read::read(&mut decoder, &mut buffer).map_err(|_| "Die Zstandard-Daten sind beschädigt.".to_string())?;
                if read == 0 {
                    break;
                }
                sink(&buffer[..read])?;
            }
        }
    }
    Ok(())
}
