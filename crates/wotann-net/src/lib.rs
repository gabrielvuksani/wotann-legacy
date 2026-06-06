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

use anyhow::{Context, Result};
use iroh::{endpoint::presets, Endpoint, EndpointAddr};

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
        Ok(EndpointAddr::new(self.endpoint.id()).with_ip_addr(SocketAddr::from(([127, 0, 0, 1], port))))
    }

    /// Dial `peer`, send `request`, and return the response bytes. One request/response per call over
    /// a fresh bidirectional QUIC stream; the connection is closed when the exchange completes.
    pub async fn request(&self, peer: EndpointAddr, request: &[u8]) -> Result<Vec<u8>> {
        let conn = self.endpoint.connect(peer, WOTANN_ALPN).await.context("connect to peer")?;
        let (mut send, mut recv) = conn.open_bi().await.context("open bidirectional stream")?;
        send.write_all(request).await.context("write request")?;
        send.finish().context("finish request stream")?;
        let response = recv.read_to_end(MAX_MESSAGE_BYTES).await.context("read response")?;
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
        let (mut send, mut recv) = conn.accept_bi().await.context("accept bidirectional stream")?;
        let request = recv.read_to_end(MAX_MESSAGE_BYTES).await.context("read request")?;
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

/// The device-side client over the iroh transport (dial, RPC, subscribe). Every platform.
mod bridge;

/// The home-side bridge (proxy iroh connections to the loopback daemon). Off iOS only: its HTTP
/// client pulls a crypto backend that does not link for iOS, and a phone is a client, not a host.
#[cfg(not(target_os = "ios"))]
mod home;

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
        assert_eq!(response, b"pong", "client should receive the server's response over the P2P link");

        server_task.await.context("server task panicked")??;
        client.close().await;
        Ok(())
    }
}
