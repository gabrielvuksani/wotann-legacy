//! The UniFFI surface: the Swift (and later Kotlin) callable wrapper over [`Node`].
//!
//! These methods block on a shared runtime, which is the smallest binding that proves the
//! cross-language path works. The async-facing API and the accept loop follow once the iOS client
//! (#49) consumes this. The point of this first cut is to prove that one Rust core generates a usable
//! Swift binding for our own iroh-backed types, since iroh's own bindings are paused (#82).

use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use iroh::{EndpointAddr, EndpointId, endpoint::Connection};
use tokio::runtime::Runtime;
use tokio::sync::Mutex as AsyncMutex;
use tokio::task::JoinHandle;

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

/// A live event subscription's sink, implemented by the client (Swift, later Kotlin). The transport
/// calls `on_frame` for each SSE frame the moment it arrives over the link, then `on_end` exactly once
/// when the stream closes (carrying an error message if it ended abnormally, `None` on a clean end).
/// Frames are raw SSE text (`event: ...\ndata: ...`); the client parses them just like the daemon's
/// own stream. Keep the implementation quick - it runs on a transport thread, so hop to your UI actor.
#[uniffi::export(with_foreign)]
pub trait EventSink: Send + Sync {
    fn on_frame(&self, frame: String);
    fn on_end(&self, error: Option<String>);
}

/// A handle to a running subscription. Calling `cancel`, or simply dropping the handle, stops the
/// background reader and tears down its iroh stream. Holding it keeps the subscription alive.
#[derive(uniffi::Object)]
pub struct Subscription {
    task: Mutex<Option<JoinHandle<()>>>,
}

#[uniffi::export]
impl Subscription {
    /// Stop the subscription's background reader. Idempotent; safe to call more than once.
    pub fn cancel(&self) {
        if let Ok(mut task) = self.task.lock() {
            if let Some(handle) = task.take() {
                handle.abort();
            }
        }
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        // A dropped handle must not leak its reader task, so abort it on the way out too.
        if let Ok(mut task) = self.task.lock() {
            if let Some(handle) = task.take() {
                handle.abort();
            }
        }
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

/// A client connected to a home Mac, exposed to the iOS app. Holds this device's endpoint, the home's
/// address (its public key), and a CACHED connection. iroh multiplexes streams over one connection, so
/// every rpc and the event stream share a single connection instead of each paying a fresh QUIC
/// handshake - dialing per call was the phone's lag and what churned the OS network reporter. iroh finds
/// the home by key (a direct hole-punch when possible, else a relay), even across networks.
#[derive(uniffi::Object)]
pub struct WotannClient {
    node: Node,
    peer: EndpointAddr,
    conn: Arc<AsyncMutex<Option<Connection>>>,
}

#[uniffi::export]
impl WotannClient {
    /// Connect to the home Mac by its node id (its public key, obtained at pairing). Binds this device's
    /// endpoint; the first rpc or subscribe dials the home and the connection is then reused. Blocks on
    /// the shared runtime.
    #[uniffi::constructor]
    pub fn connect(home_node_id: String) -> Result<Arc<Self>, NetError> {
        connect_with_node(home_node_id, None)
    }

    /// Connect with this phone's endpoint key persisted to disk. This keeps the phone's device id stable
    /// across app launches, which lets the Mac's Devices screen show and revoke the actual phone.
    #[uniffi::constructor]
    pub fn connect_persisted(
        home_node_id: String,
        device_key_file: String,
    ) -> Result<Arc<Self>, NetError> {
        connect_with_node(home_node_id, Some(device_key_file))
    }

    /// This device's own node id.
    pub fn device_id(&self) -> String {
        self.node.id()
    }

    /// Run one RPC against the home daemon over the shared connection. `body` is the daemon's own
    /// `{"method","params"}` envelope (the same one the desktop client sends); returns the daemon's JSON
    /// response. Blocks on the runtime. A cached connection can die between calls (sleep, a network
    /// change); a transport failure clears it and redials once before surfacing the error.
    pub fn rpc(&self, body: String) -> Result<String, NetError> {
        let node = self.node.clone();
        let peer = self.peer.clone();
        let cache = self.conn.clone();
        runtime().block_on(async move {
            match rpc_once(&node, &peer, &cache, body.as_bytes()).await {
                Ok(response) => Ok(response),
                Err(_) => {
                    *cache.lock().await = None;
                    rpc_once(&node, &peer, &cache, body.as_bytes()).await
                }
            }
        })
    }

    /// Subscribe to a session's live event stream and deliver each SSE frame to `sink` as it arrives:
    /// the agent's reply deltas, the `stage` perception frames the Work Stage re-renders, approval
    /// prompts, and the done frame, in order. `last_seq` resumes after a reconnect (the daemon replays
    /// the gap it kept, then continues live), or `None` to start at the live edge. The stream rides the
    /// shared connection. Returns immediately with a handle; the reader runs on the shared runtime until
    /// the stream ends or the handle is cancelled or dropped, at which point `sink.on_end` fires once.
    pub fn subscribe(
        &self,
        session: String,
        last_seq: Option<u64>,
        sink: Arc<dyn EventSink>,
    ) -> Arc<Subscription> {
        let node = self.node.clone();
        let peer = self.peer.clone();
        let cache = self.conn.clone();
        let task = runtime().spawn(async move {
            let result: Result<(), NetError> = match live_conn(&node, &peer, &cache).await {
                Ok(conn) => Node::subscribe_on(&conn, &session, last_seq, |frame| {
                    sink.on_frame(String::from_utf8_lossy(&frame).to_string());
                    true
                })
                .await
                .map_err(NetError::from),
                Err(err) => Err(err),
            };
            // A dead connection clears the cache so the app's re-subscribe redials rather than reusing it.
            if result.is_err() {
                *cache.lock().await = None;
            }
            sink.on_end(result.err().map(|err| err.to_string()));
        });
        Arc::new(Subscription {
            task: Mutex::new(Some(task)),
        })
    }
}

fn connect_with_node(
    home_node_id: String,
    device_key_file: Option<String>,
) -> Result<Arc<WotannClient>, NetError> {
    let id: EndpointId = home_node_id
        .trim()
        .parse()
        .map_err(|_| NetError::Net("that does not look like a valid pairing id".to_string()))?;
    let node = match device_key_file {
        Some(path) => runtime().block_on(Node::bind_with_key(Path::new(&path)))?,
        None => runtime().block_on(Node::bind())?,
    };
    Ok(Arc::new(WotannClient {
        node,
        peer: EndpointAddr::new(id),
        conn: Arc::new(AsyncMutex::new(None)),
    }))
}

/// Return a live connection to the home Mac, reusing the cached one or dialing a fresh one. iroh
/// multiplexes streams over a single connection, so every rpc and the event stream share this one
/// connection instead of each paying a fresh QUIC handshake. The caller clears the cache on a transport
/// failure so the next call redials.
async fn live_conn(
    node: &Node,
    peer: &EndpointAddr,
    cache: &AsyncMutex<Option<Connection>>,
) -> Result<Connection, NetError> {
    let mut guard = cache.lock().await;
    if let Some(conn) = guard.as_ref() {
        return Ok(conn.clone());
    }
    let conn = node.dial(peer.clone()).await?;
    *guard = Some(conn.clone());
    Ok(conn)
}

/// One RPC over the shared connection (dialing if there is none yet), as a JSON string.
async fn rpc_once(
    node: &Node,
    peer: &EndpointAddr,
    cache: &AsyncMutex<Option<Connection>>,
    body: &[u8],
) -> Result<String, NetError> {
    let conn = live_conn(node, peer, cache).await?;
    let response = Node::rpc_on(&conn, body).await?;
    Ok(String::from_utf8_lossy(&response).to_string())
}
