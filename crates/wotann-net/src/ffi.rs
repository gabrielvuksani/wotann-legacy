//! The UniFFI surface: the Swift (and later Kotlin) callable wrapper over [`Node`].
//!
//! These methods block on a shared runtime, which is the smallest binding that proves the
//! cross-language path works. The async-facing API and the accept loop follow once the iOS client
//! (#49) consumes this. The point of this first cut is to prove that one Rust core generates a usable
//! Swift binding for our own iroh-backed types, since iroh's own bindings are paused (#82).

use std::sync::{Arc, OnceLock};

use iroh::{EndpointAddr, EndpointId};
use tokio::runtime::Runtime;

use crate::{Node, WOTANN_ALPN};

/// One shared multi-threaded runtime for all FFI calls, built on first use. The iroh endpoint is
/// async; the FFI surface is sync, so each call drives the runtime to completion.
fn runtime() -> &'static Runtime {
    static RUNTIME: OnceLock<Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| Runtime::new().expect("build the wotann-net tokio runtime"))
}

/// Errors crossing the FFI boundary. A single flat string message keeps the generated Swift/Kotlin
/// error type simple for the client to handle.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum NetError {
    #[error("network error: {0}")]
    Net(String),
}

impl From<anyhow::Error> for NetError {
    fn from(err: anyhow::Error) -> Self {
        NetError::Net(err.to_string())
    }
}

/// A bound endpoint, exposed to the client as an opaque handle whose methods are the interface.
#[derive(uniffi::Object)]
pub struct WotannNode {
    inner: Node,
}

#[uniffi::export]
impl WotannNode {
    /// Bind a new endpoint. Blocks on the shared runtime; the async-facing variant arrives with #49.
    #[uniffi::constructor]
    pub fn new() -> Result<Arc<Self>, NetError> {
        let inner = runtime().block_on(Node::bind())?;
        Ok(Arc::new(Self { inner }))
    }

    /// This device's public-key id: the permanent address a peer dials by.
    pub fn id(&self) -> String {
        self.inner.id()
    }

    /// The Wotann protocol ALPN, so a client can display or verify which protocol the link speaks.
    pub fn alpn(&self) -> String {
        String::from_utf8_lossy(WOTANN_ALPN).to_string()
    }
}

/// A client connected to a home Mac, exposed to the iOS app. Holds this device's endpoint and the
/// home's address (its public key); each rpc dials the home over iroh, which finds it by key (a
/// direct hole-punch when possible, else a relay) even when the two are on different networks.
#[derive(uniffi::Object)]
pub struct WotannClient {
    node: Node,
    peer: EndpointAddr,
}

#[uniffi::export]
impl WotannClient {
    /// Connect to the home Mac by its node id (its public key, obtained at pairing). Binds this
    /// device's endpoint; the dial itself happens per rpc. Blocks on the shared runtime.
    #[uniffi::constructor]
    pub fn connect(home_node_id: String) -> Result<Arc<Self>, NetError> {
        let id: EndpointId = home_node_id
            .trim()
            .parse()
            .map_err(|_| NetError::Net("that does not look like a valid pairing id".to_string()))?;
        let node = runtime().block_on(Node::bind())?;
        Ok(Arc::new(Self { node, peer: EndpointAddr::new(id) }))
    }

    /// This device's own node id.
    pub fn device_id(&self) -> String {
        self.node.id()
    }

    /// Run one RPC against the home daemon. `body` is the daemon's own `{"method","params"}` envelope
    /// (the same one the desktop client sends); returns the daemon's JSON response. Blocks on the
    /// runtime; the async-facing variant lands when the iOS app wires its concurrency.
    pub fn rpc(&self, body: String) -> Result<String, NetError> {
        let response = runtime().block_on(self.node.bridge_rpc(self.peer.clone(), body.as_bytes()))?;
        Ok(String::from_utf8_lossy(&response).to_string())
    }
}
