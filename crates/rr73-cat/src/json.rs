//! Requests and events as the JSON the app exchanges with `rr73-wasm`: objects with a `type`.
//!
//! These functions are here rather than in `rr73-wasm` because serde's code is compiled in the
//! crate that calls it, and the release profile builds this one for size (`Cargo.toml` of the
//! workspace). Rig control handles a few messages a second, so speed buys it nothing.

use crate::{elecraft, ic705, yaesu};

macro_rules! json {
    ($($radio:ident),+) => {$(
        impl $radio::Request {
            /// The request a JSON object holds, or what is wrong with it.
            pub fn from_json(json: &str) -> Result<Self, String> {
                serde_json::from_str(json).map_err(|e| format!("request: {e}"))
            }
        }

        impl $radio::Event {
            /// The event a JSON object holds, or what is wrong with it.
            pub fn from_json(json: &str) -> Result<Self, String> {
                serde_json::from_str(json).map_err(|e| format!("event: {e}"))
            }

            /// The events as a JSON array, in their order.
            pub fn array_to_json(events: &[Self]) -> String {
                serde_json::to_string(events).unwrap_or_else(|_| "[]".to_string())
            }
        }
    )+};
}

json!(ic705, elecraft, yaesu);
