//! Support for deeply nested expressions, such as a long `else if` or `.then` chain.
//!
//! Parsing, compiling and evaluating an expression all recurse into it. The depth
//! that `serde_json` accepts by default, 128, is only about 60 nested operators.
//! We lift that limit, and run on threads with a stack that is large enough for any
//! expression that the `quint` CLI can parse.

use serde::de::DeserializeOwned;
use serde_json::{de::Read, Deserializer};
use std::{io, thread};

/// The stack size for threads that handle Quint expressions. Operating systems only
/// use memory for the part of a stack that is touched.
const STACK_SIZE: usize = 64 * 1024 * 1024;

/// A builder for a thread that can parse, compile and evaluate deeply nested expressions.
pub fn thread_builder(name: impl Into<String>) -> thread::Builder {
    thread::Builder::new()
        .name(name.into())
        .stack_size(STACK_SIZE)
}

/// Like [`serde_json::from_reader`], without a limit on the nesting depth.
pub fn from_reader<T: DeserializeOwned>(reader: impl io::Read) -> serde_json::Result<T> {
    deserialize(Deserializer::from_reader(reader))
}

/// Like [`serde_json::from_str`], without a limit on the nesting depth.
pub fn from_str<T: DeserializeOwned>(input: &str) -> serde_json::Result<T> {
    deserialize(Deserializer::from_str(input))
}

fn deserialize<'de, T: DeserializeOwned>(
    mut deserializer: Deserializer<impl Read<'de>>,
) -> serde_json::Result<T> {
    deserializer.disable_recursion_limit();
    let value = T::deserialize(&mut deserializer)?;
    deserializer.end()?;
    Ok(value)
}
