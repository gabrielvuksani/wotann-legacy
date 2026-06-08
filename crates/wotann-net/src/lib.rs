//! wotann-net: the thin P2P transport for Wotann's cross-device link (#48).
//!
//! A device dials another by its public key (an iroh endpoint id); iroh finds the fastest path
//! (a direct hole-punched connection, falling back to a relay) and the channel is end-to-end
//! encrypted by QUIC + TLS. This crate is deliberately small: it owns the iroh endpoint and a
//! request/response byte channel, nothing more. The UniFFI layer wraps it so the Swift client
//! (and later Kotlin) speak one transport from a single Rust core.
//!
//! Why we own this rather than depend on iroh's own bindings: as of 2026-06 the official
//! Swift/Kotlin FFI bindings are paused and decoupled from core releases (#82), so the roadmap's
//! verdict is to own a thin UniFFI wrapper crate. This is that crate's foundation.

use std::net::SocketAddr;
use std::path::Path;

use anyhow::{Context, Result};
use iroh::{Endpoint, EndpointAddr, SecretKey, endpoint::presets};

/// The ALPN that identifies the Wotann control protocol on the wire. Both ends must agree on it,
/// so an endpoint only accepts Wotann connections and a Wotann client only dials Wotann peers.
pub const WOTANN_ALPN: &[u8] = b"wotann/link/0";

/// A hard ceiling on a single request or response, so a peer cannot make us buffer without bound.
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

/// A bound iroh endpoint: this device's presence on the P2P network. Its [`Node::id`] is the stable
/// public address other devices dial by; it does not change once the device is paired. Cloning is
/// cheap (iroh's `Endpoint` is reference-counted) and shares the one endpoint, so a background event
/// reader can hold its own handle without a second bind.
#[derive(Clone)]
pub struct Node {
    endpoint: Endpoint,
}

impl Node {
    /// Bind a new endpoint that can both dial and accept Wotann connections. Binding the local
    /// socket is offline-safe; relay discovery happens in the background and is not required for a
    /// same-network direct connection.
    pub async fn bind() -> Result<Self> {
        let endpoint = Endpoint::builder(presets::N0)
            .alpns(vec![WOTANN_ALPN.to_vec()])
            .bind()
            .await
            .context("bind iroh endpoint")?;
        Ok(Self { endpoint })
    }

    /// Bind an endpoint with a PERSISTED secret key loaded from (or created at) `key_path`, so this
    /// node's id stays STABLE across restarts. The home bridge uses this: a paired phone stores the id
    /// once and keeps reaching this Mac after a reboot or a bridge restart. Without it iroh generates a
    /// fresh key (and a new id) on every bind, which silently invalidates the phone's stored pairing -
    /// the "couldn't reach your Mac" failure. A client still uses [`bind`]: only the dialed host needs a
    /// stable id, and an ephemeral client id avoids persisting an identity on the phone.
    pub async fn bind_with_key(key_path: &Path) -> Result<Self> {
        let secret_key = load_or_create_secret_key(key_path)?;
        let endpoint = Endpoint::builder(presets::N0)
            .alpns(vec![WOTANN_ALPN.to_vec()])
            .secret_key(secret_key)
            .bind()
            .await
            .context("bind iroh endpoint with a persisted key")?;
        Ok(Self { endpoint })
    }

    /// This device's public key as a hex string: the permanent address a peer dials by.
    pub fn id(&self) -> String {
        self.endpoint.id().to_string()
    }

    /// A loopback-dialable address for this node (its id plus a `127.0.0.1` direct address), for
    /// tests and same-machine pairing where no discovery service is needed.
    pub fn loopback_addr(&self) -> Result<EndpointAddr> {
        let port = self
            .endpoint
            .bound_sockets()
            .into_iter()
            .find(SocketAddr::is_ipv4)
            .context("endpoint has no bound IPv4 socket")?
            .port();
        Ok(EndpointAddr::new(self.endpoint.id())
            .with_ip_addr(SocketAddr::from(([127, 0, 0, 1], port))))
    }

    /// Dial `peer`, send `request`, and return the response bytes. One request/response per call over
    /// a fresh bidirectional QUIC stream; the connection is closed when the exchange completes.
    pub async fn request(&self, peer: EndpointAddr, request: &[u8]) -> Result<Vec<u8>> {
        let conn = self
            .endpoint
            .connect(peer, WOTANN_ALPN)
            .await
            .context("connect to peer")?;
        let (mut send, mut recv) = conn.open_bi().await.context("open bidirectional stream")?;
        send.write_all(request).await.context("write request")?;
        send.finish().context("finish request stream")?;
        let response = recv
            .read_to_end(MAX_MESSAGE_BYTES)
            .await
            .context("read response")?;
        conn.close(0u8.into(), b"done");
        Ok(response)
    }

    /// Accept the next incoming connection and serve exactly one request with `handler`, returning
    /// when that exchange completes. A real server loops this; the spike serves one.
    pub async fn accept_one<F>(&self, handler: F) -> Result<()>
    where
        F: FnOnce(Vec<u8>) -> Vec<u8>,
    {
        let incoming = self
            .endpoint
            .accept()
            .await
            .context("endpoint closed before an incoming connection")?;
        let conn = incoming.await.context("accept connection")?;
        let (mut send, mut recv) = conn
            .accept_bi()
            .await
            .context("accept bidirectional stream")?;
        let request = recv
            .read_to_end(MAX_MESSAGE_BYTES)
            .await
            .context("read request")?;
        let response = handler(request);
        send.write_all(&response).await.context("write response")?;
        send.finish().context("finish response stream")?;
        conn.closed().await;
        Ok(())
    }

    /// Gracefully close the endpoint.
    pub async fn close(&self) {
        self.endpoint.close().await;
    }
}

/// Load this node's persisted 32-byte secret key from `path`, creating and saving one on first run so
/// the node id is stable across restarts. The file is this device's private identity (only the derived
/// public id is ever shared), so it is written owner-only (0600). A file of the wrong length is treated
/// as corrupt and regenerated rather than failing the bridge - a stale key just means re-pairing once,
/// which is better than the link never starting.
fn load_or_create_secret_key(path: &Path) -> Result<SecretKey> {
    if let Ok(bytes) = std::fs::read(path) {
        if let Ok(array) = <[u8; 32]>::try_from(bytes.as_slice()) {
            return Ok(SecretKey::from_bytes(&array));
        }
    }
    let key = SecretKey::generate();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("create the key directory {}", parent.display()))?;
    }
    std::fs::write(path, key.to_bytes())
        .with_context(|| format!("write the node key {}", path.display()))?;
    set_owner_only(path)?;
    Ok(key)
}

/// Restrict the key file to its owner (0600). The private identity must not be world-readable.
#[cfg(unix)]
fn set_owner_only(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
        .with_context(|| format!("restrict the key permissions on {}", path.display()))
}

/// Non-Unix has no POSIX mode; the OS default applies. (The home bridge runs on macOS today.)
#[cfg(not(unix))]
fn set_owner_only(_path: &Path) -> Result<()> {
    Ok(())
}

/// The device-side client over the iroh transport (dial, RPC, subscribe). Every platform.
mod bridge;

/// The home-side bridge (proxy iroh connections to the loopback daemon). Off iOS only: its HTTP
/// client pulls a crypto backend that does not link for iOS, and a phone is a client, not a host.
#[cfg(not(target_os = "ios"))]
mod home;

#[cfg(not(target_os = "ios"))]
mod devices;

/// The UniFFI surface: the Swift/Kotlin-callable wrapper over [`Node`].
mod ffi;

// Generates the FFI scaffolding for the `#[uniffi::export]` items in this crate. Must live at the
// crate root. uniffi-bindgen reads the resulting cdylib to emit the Swift (and later Kotlin) binding.
uniffi::setup_scaffolding!();

#[cfg(test)]
mod tests {
    use super::*;

    // The core de-risk: two endpoints, bound locally, actually establish a QUIC connection and
    // exchange bytes over it. No network or discovery service: the client dials the server's
    // loopback direct address. This proves iroh works for our request/response shape.
    #[tokio::test]
    async fn two_local_nodes_exchange_a_message() -> Result<()> {
        let server = Node::bind().await?;
        let client = Node::bind().await?;

        // The ids are distinct, non-empty public keys.
        assert!(!server.id().is_empty());
        assert_ne!(server.id(), client.id());

        let server_addr = server.loopback_addr()?;

        let server_task = tokio::spawn(async move {
            let result = server
                .accept_one(|req| {
                    assert_eq!(req, b"ping", "server should receive the client's request");
                    b"pong".to_vec()
                })
                .await;
            server.close().await;
            result
        });

        let response = client.request(server_addr, b"ping").await?;
        assert_eq!(
            response, b"pong",
            "client should receive the server's response over the P2P link"
        );

        server_task.await.context("server task panicked")??;
        client.close().await;
        Ok(())
    }

    // Multi-device: one server node serves TWO clients dialing it concurrently, using the same accept
    // loop shape as serve_bridge (accept each connection, spawn per stream). This is what lets a phone
    // and a simulator (or two phones) pair with one Mac at the same time - the regression guard for it.
    #[tokio::test]
    async fn one_node_serves_two_clients_concurrently() -> Result<()> {
        let server = Node::bind().await?;
        let server_addr = server.loopback_addr()?;

        let serving = {
            let endpoint = server.endpoint.clone();
            tokio::spawn(async move {
                while let Some(incoming) = endpoint.accept().await {
                    tokio::spawn(async move {
                        let Ok(conn) = incoming.await else { return };
                        while let Ok((send, recv)) = conn.accept_bi().await {
                            tokio::spawn(echo(send, recv));
                        }
                    });
                }
            })
        };

        // Two independent clients (distinct ids, like two paired devices) dial the SAME server at once.
        let phone = Node::bind().await?;
        let simulator = Node::bind().await?;
        assert_ne!(phone.id(), simulator.id());

        let (from_phone, from_sim) = tokio::join!(
            phone.request(server_addr.clone(), b"phone"),
            simulator.request(server_addr.clone(), b"simulator"),
        );
        assert_eq!(from_phone?, b"phone", "the phone is served");
        assert_eq!(
            from_sim?, b"simulator",
            "the simulator is served at the same time"
        );

        // And a device can keep making requests after the other connected (no single-device lockout).
        assert_eq!(
            phone.request(server_addr.clone(), b"again").await?,
            b"again"
        );

        serving.abort();
        Ok(())
    }

    #[tokio::test]
    async fn accepted_connection_exposes_the_remote_device_id() -> Result<()> {
        let server = Node::bind().await?;
        let client = Node::bind().await?;
        let server_addr = server.loopback_addr()?;
        let expected_client_id = client.id();

        let endpoint = server.endpoint.clone();
        let accepting = tokio::spawn(async move {
            let incoming = endpoint
                .accept()
                .await
                .context("accept an incoming connection")?;
            let conn = incoming.await.context("complete the incoming connection")?;
            Ok::<String, anyhow::Error>(conn.remote_id().to_string())
        });

        let conn = client.dial(server_addr).await?;
        let remote_id = accepting.await.context("accept task panicked")??;
        assert_eq!(
            remote_id, expected_client_id,
            "the Mac can identify the phone's stable iroh key"
        );

        conn.close(0u8.into(), b"done");
        server.close().await;
        client.close().await;
        Ok(())
    }

    // Echo one stream's request back, the minimal stand-in for the bridge's per-stream handler.
    async fn echo(mut send: iroh::endpoint::SendStream, mut recv: iroh::endpoint::RecvStream) {
        if let Ok(req) = recv.read_to_end(MAX_MESSAGE_BYTES).await {
            let _ = send.write_all(&req).await;
            let _ = send.finish();
            let _ = send.stopped().await;
        }
    }

    // A unique scratch dir per test (same process, so the pid plus a per-test label avoids collisions).
    fn scratch(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("wotann-net-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    // The persisted key round-trips: the first load creates it, the second returns the SAME bytes (so
    // the id will be stable), and a corrupt (wrong-length) file is regenerated instead of failing.
    #[test]
    fn persisted_key_round_trips_and_recovers_from_corruption() -> Result<()> {
        let dir = scratch("key");
        let path = dir.join("bridge.key");

        let first = load_or_create_secret_key(&path)?;
        assert!(path.exists(), "the key file is created on first use");
        let second = load_or_create_secret_key(&path)?;
        assert_eq!(
            first.to_bytes(),
            second.to_bytes(),
            "the persisted key is reused, not regenerated"
        );

        std::fs::write(&path, b"too short to be a key")?;
        let regenerated = load_or_create_secret_key(&path)?;
        assert_ne!(
            regenerated.to_bytes(),
            first.to_bytes(),
            "a corrupt key file is replaced"
        );

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    // The private key file is owner-only; it must never be world-readable.
    #[cfg(unix)]
    #[test]
    fn persisted_key_file_is_owner_only() -> Result<()> {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("keyperm");
        let path = dir.join("bridge.key");
        load_or_create_secret_key(&path)?;
        let mode = std::fs::metadata(&path)?.permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the private key is readable only by its owner");
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    // The fix itself: binding with the SAME persisted key yields the SAME node id across restarts, while
    // an ephemeral bind still gets its own id. This is exactly what makes a phone's stored pairing keep
    // working after the Mac (and its bridge) restarts.
    #[tokio::test]
    async fn bind_with_key_keeps_a_stable_id_across_restarts() -> Result<()> {
        let dir = scratch("bind");
        let path = dir.join("bridge.key");

        let first = Node::bind_with_key(&path).await?;
        let id1 = first.id();
        first.close().await;

        let second = Node::bind_with_key(&path).await?;
        let id2 = second.id();
        second.close().await;

        assert_eq!(
            id1, id2,
            "a persisted key gives the same node id on every bind"
        );

        let ephemeral = Node::bind().await?;
        assert_ne!(
            id1,
            ephemeral.id(),
            "an ephemeral bind still gets its own distinct id"
        );
        ephemeral.close().await;

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
