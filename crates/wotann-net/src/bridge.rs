//! The device-side client over the iroh transport: dial the home Mac and run RPCs or subscribe to
//! its live events. Available on every platform (it is iroh-only). The home-side counterpart that
//! proxies to the loopback daemon lives in `home.rs`, compiled only off iOS - a phone is a client,
//! not a host, and the home bridge's HTTP client pulls a crypto backend that does not link for iOS.
//!
//! Wire: each bidirectional stream is one request, prefixed with a one-byte op tag. `R` is a one-shot
//! RPC (the rest is the daemon's `{"method","params"}` body). `E` subscribes to a session's events
//! (the rest is `<session>\n<lastSeq?>`); the home side then streams the daemon's SSE frames, raw.
//! SSE frames are self-delimiting (`\n\n`), so the client parses them the usual way.

use anyhow::{Context, Result};
use iroh::endpoint::RecvStream;
use iroh::EndpointAddr;

use crate::{Node, MAX_MESSAGE_BYTES, WOTANN_ALPN};

pub(crate) const OP_RPC: u8 = b'R';
pub(crate) const OP_EVENTS: u8 = b'E';

impl Node {
    /// Device side: dial `peer` and run one RPC. `rpc_body` is the daemon's own `{"method","params"}`
    /// envelope; the home bridge adds the token. Returns the daemon's response bytes.
    pub async fn bridge_rpc(&self, peer: EndpointAddr, rpc_body: &[u8]) -> Result<Vec<u8>> {
        let conn = self.endpoint.connect(peer, WOTANN_ALPN).await.context("connect to peer")?;
        let (mut send, mut recv) = conn.open_bi().await.context("open stream")?;
        let mut framed = Vec::with_capacity(rpc_body.len() + 1);
        framed.push(OP_RPC);
        framed.extend_from_slice(rpc_body);
        send.write_all(&framed).await.context("write request")?;
        send.finish().context("finish request")?;
        let response = recv.read_to_end(MAX_MESSAGE_BYTES).await.context("read response")?;
        conn.close(0u8.into(), b"done");
        Ok(response)
    }

    /// Device side: subscribe to `session`'s event channel and return the FIRST frame received (the
    /// daemon's `ready` handshake). Proves the streaming path end to end; a real client keeps reading.
    pub async fn bridge_subscribe_first(&self, peer: EndpointAddr, session: &str) -> Result<Vec<u8>> {
        let conn = self.endpoint.connect(peer, WOTANN_ALPN).await.context("connect to peer")?;
        let (mut send, mut recv) = conn.open_bi().await.context("open stream")?;
        let mut framed = vec![OP_EVENTS];
        framed.extend_from_slice(session.as_bytes());
        framed.push(b'\n');
        send.write_all(&framed).await.context("write subscribe")?;
        send.finish().context("finish subscribe")?;
        let frame = read_first_frame(&mut recv).await?;
        conn.close(0u8.into(), b"done");
        Ok(frame)
    }
}

/// Read from the stream until the first SSE frame boundary (`\n\n`), returning the frame without it.
/// Bounded so a peer cannot make us buffer forever.
pub(crate) async fn read_first_frame(recv: &mut RecvStream) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    while let Some(n) = recv.read(&mut chunk).await.context("read event frame")? {
        if n == 0 {
            continue;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(2).position(|w| w == b"\n\n") {
            buf.truncate(end);
            break;
        }
        if buf.len() > MAX_MESSAGE_BYTES {
            break;
        }
    }
    Ok(buf)
}
