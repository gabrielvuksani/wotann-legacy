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
use iroh::{EndpointAddr, endpoint::Connection};

use crate::{MAX_MESSAGE_BYTES, Node, WOTANN_ALPN};

pub(crate) const OP_RPC: u8 = b'R';
pub(crate) const OP_EVENTS: u8 = b'E';

impl Node {
    /// Device side: dial `peer` and return a live connection. iroh multiplexes many streams over ONE
    /// connection, so the live client dials ONCE (WotannClient caches this) and opens a stream per
    /// request rather than reconnecting per call. A fresh connection is a full QUIC handshake, which on
    /// a real network is the dominant cost; reconnecting per rpc is what made the phone laggy and churned
    /// the OS network reporter. The home bridge already accepts many streams per connection.
    pub(crate) async fn dial(&self, peer: EndpointAddr) -> Result<Connection> {
        self.endpoint
            .connect(peer, WOTANN_ALPN)
            .await
            .context("connect to peer")
    }

    /// One RPC over an existing connection: open a fresh bi stream, send the op-tagged body, read the
    /// response. Does NOT close the connection - the caller owns its lifetime so it can be reused.
    /// `rpc_body` is the daemon's own `{"method","params"}` envelope; the home bridge adds the token.
    pub(crate) async fn rpc_on(conn: &Connection, rpc_body: &[u8]) -> Result<Vec<u8>> {
        let (mut send, mut recv) = conn.open_bi().await.context("open stream")?;
        let mut framed = Vec::with_capacity(rpc_body.len() + 1);
        framed.push(OP_RPC);
        framed.extend_from_slice(rpc_body);
        send.write_all(&framed).await.context("write request")?;
        send.finish().context("finish request")?;
        recv.read_to_end(MAX_MESSAGE_BYTES)
            .await
            .context("read response")
    }

    /// Subscribe over an existing connection: open a bi stream, request `session`'s events, and deliver
    /// every SSE frame to `on_frame` as it arrives, until it returns `false` to stop early or the stream
    /// ends. Does NOT close the connection. `last_seq` resumes after a reconnect (the daemon replays the
    /// gap then continues live), or `None` to start at the live edge. This is the path the iOS Work Stage
    /// rides: deltas, the `stage` perception frames, approval prompts, and the done frame, in order.
    pub(crate) async fn subscribe_on<F>(
        conn: &Connection,
        session: &str,
        last_seq: Option<u64>,
        mut on_frame: F,
    ) -> Result<()>
    where
        F: FnMut(Vec<u8>) -> bool,
    {
        let (mut send, mut recv) = conn.open_bi().await.context("open stream")?;
        let mut framed = vec![OP_EVENTS];
        framed.extend_from_slice(session.as_bytes());
        framed.push(b'\n');
        if let Some(seq) = last_seq {
            framed.extend_from_slice(seq.to_string().as_bytes());
        }
        send.write_all(&framed).await.context("write subscribe")?;
        send.finish().context("finish subscribe")?;

        let mut frames = FrameBuffer::new();
        let mut chunk = [0u8; 8192];
        'read: while let Some(n) = recv.read(&mut chunk).await.context("read event frame")? {
            if n == 0 {
                continue;
            }
            frames.push(&chunk[..n]);
            while let Some(frame) = frames.next_frame() {
                if !on_frame(frame) {
                    break 'read;
                }
            }
        }
        Ok(())
    }

    /// Device side: dial `peer`, run one RPC, then close the connection. The one-shot form the examples
    /// and tests use; the live app reuses a connection via WotannClient instead of dialing per call.
    pub async fn bridge_rpc(&self, peer: EndpointAddr, rpc_body: &[u8]) -> Result<Vec<u8>> {
        let conn = self.dial(peer).await?;
        let response = Node::rpc_on(&conn, rpc_body).await;
        conn.close(0u8.into(), b"done");
        response
    }

    /// Device side: dial `peer`, subscribe to `session`'s events, then close the connection. The
    /// one-shot form for the examples and tests; the live app reuses a connection via WotannClient.
    pub async fn bridge_subscribe<F>(
        &self,
        peer: EndpointAddr,
        session: &str,
        last_seq: Option<u64>,
        on_frame: F,
    ) -> Result<()>
    where
        F: FnMut(Vec<u8>) -> bool,
    {
        let conn = self.dial(peer).await?;
        let result = Node::subscribe_on(&conn, session, last_seq, on_frame).await;
        conn.close(0u8.into(), b"done");
        result
    }

    /// Device side: subscribe and return only the FIRST frame (the daemon's `ready` handshake). Proves
    /// the streaming path end to end without a long-lived reader; the bridge proof example uses it.
    pub async fn bridge_subscribe_first(
        &self,
        peer: EndpointAddr,
        session: &str,
    ) -> Result<Vec<u8>> {
        let mut first: Option<Vec<u8>> = None;
        self.bridge_subscribe(peer, session, None, |frame| {
            first = Some(frame);
            false // one frame is enough; stop reading
        })
        .await?;
        first.context("the event stream closed before any frame arrived")
    }
}

/// Accumulates streamed bytes and yields complete SSE frames (each delimited by a blank line, `\n\n`).
/// A single network read may carry a partial frame, several frames, or a boundary mid-chunk, so the
/// split has to be stateful. Isolating it here keeps it a pure, unit-testable unit, separate from the
/// async read loop that feeds it (functional core, imperative shell).
pub(crate) struct FrameBuffer {
    buf: Vec<u8>,
}

impl FrameBuffer {
    pub(crate) fn new() -> Self {
        Self { buf: Vec::new() }
    }

    /// Append freshly-read bytes from the stream.
    pub(crate) fn push(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    /// Take the next complete frame (the bytes before the next `\n\n`), or `None` if no full frame is
    /// buffered yet. The delimiter is consumed; a comment/keep-alive frame is returned verbatim.
    pub(crate) fn next_frame(&mut self) -> Option<Vec<u8>> {
        let boundary = self.buf.windows(2).position(|pair| pair == b"\n\n")?;
        let frame: Vec<u8> = self.buf.drain(..boundary).collect();
        self.buf.drain(..2); // drop the `\n\n` delimiter
        Some(frame)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn frame_buffer_yields_only_complete_frames() {
        let mut fb = FrameBuffer::new();
        fb.push(b"event: a\ndata: 1");
        assert!(
            fb.next_frame().is_none(),
            "a frame with no boundary yet is not yielded"
        );
        fb.push(b"\n\nevent: b\ndata: 2\n\n");
        assert_eq!(fb.next_frame().unwrap(), b"event: a\ndata: 1");
        assert_eq!(fb.next_frame().unwrap(), b"event: b\ndata: 2");
        assert!(fb.next_frame().is_none());
    }

    #[test]
    fn frame_buffer_splits_several_frames_from_one_push() {
        let mut fb = FrameBuffer::new();
        fb.push(b"one\n\ntwo\n\nthree\n\n");
        assert_eq!(fb.next_frame().unwrap(), b"one");
        assert_eq!(fb.next_frame().unwrap(), b"two");
        assert_eq!(fb.next_frame().unwrap(), b"three");
        assert!(fb.next_frame().is_none());
    }

    #[test]
    fn frame_buffer_keeps_a_keepalive_comment_frame() {
        let mut fb = FrameBuffer::new();
        fb.push(b": keep-alive\n\n");
        assert_eq!(fb.next_frame().unwrap(), b": keep-alive");
        assert!(fb.next_frame().is_none());
    }

    #[test]
    fn frame_buffer_empty_yields_none() {
        let mut fb = FrameBuffer::new();
        assert!(fb.next_frame().is_none());
    }

    // The streaming path end to end over a real iroh link: a stub "home" emits several SSE frames
    // (deliberately splitting one across writes), and the device-side reader must reassemble and
    // deliver each frame, in order, exactly once. No daemon: the stub stands in for the home bridge.
    #[tokio::test]
    async fn subscribe_delivers_every_frame_in_order() -> Result<()> {
        let server = Node::bind().await?;
        let client = Node::bind().await?;
        let addr = server.loopback_addr()?;

        let server_task = tokio::spawn(async move {
            let incoming = server
                .endpoint
                .accept()
                .await
                .expect("an incoming connection");
            let conn = incoming.await.expect("accept the connection");
            let (mut send, mut recv) = conn.accept_bi().await.expect("accept the stream");
            let request = recv
                .read_to_end(1024)
                .await
                .expect("read the subscribe request");
            assert_eq!(
                request.first(),
                Some(&OP_EVENTS),
                "the request is an events subscribe"
            );
            // Three frames. The middle one is written in two halves so its boundary lands mid-read,
            // and the third write carries the tail of frame two plus all of frame three.
            send.write_all(b"event: ready\ndata: {}\n\n").await.unwrap();
            send.write_all(b"event: stage\ndata: {\"url\"")
                .await
                .unwrap();
            send.write_all(b":\"ex\"}\n\nevent: done\ndata: {}\n\n")
                .await
                .unwrap();
            send.finish().unwrap();
            conn.closed().await;
            server.close().await;
        });

        let frames = Arc::new(Mutex::new(Vec::<String>::new()));
        let collected = frames.clone();
        client
            .bridge_subscribe(addr, "s1", Some(7), |frame| {
                collected
                    .lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&frame).to_string());
                true
            })
            .await?;
        server_task.await.expect("the server task completes");
        client.close().await;

        let got = frames.lock().unwrap();
        assert_eq!(got.len(), 3, "all three frames are delivered");
        assert!(got[0].contains("ready"), "first frame: {:?}", got[0]);
        assert!(
            got[1].contains("\"url\":\"ex\""),
            "middle frame reassembled across writes: {:?}",
            got[1]
        );
        assert!(got[2].contains("done"), "last frame: {:?}", got[2]);
        Ok(())
    }

    // Connection reuse: one dialed connection serves many RPCs as separate multiplexed streams, so the
    // client does not pay a fresh QUIC handshake per call - the per-call dial was the phone's lag and the
    // OS network-reporter churn. The home bridge already accepts many streams per connection.
    #[tokio::test]
    async fn one_connection_serves_many_rpcs() -> Result<()> {
        let server = Node::bind().await?;
        let client = Node::bind().await?;
        let addr = server.loopback_addr()?;

        let server_task = tokio::spawn(async move {
            let conn = server
                .endpoint
                .accept()
                .await
                .expect("a connection")
                .await
                .expect("accept");
            let mut served = 0u32;
            // Each rpc is its own bi stream on the SAME connection; answer two, then stop.
            while let Ok((mut send, mut recv)) = conn.accept_bi().await {
                let _ = recv.read_to_end(1024).await.expect("read request");
                served += 1;
                send.write_all(format!("reply{served}").as_bytes())
                    .await
                    .unwrap();
                send.finish().unwrap();
                if served == 2 {
                    break;
                }
            }
            conn.closed().await;
            server.close().await;
            served
        });

        let conn = client.dial(addr).await?;
        let r1 = Node::rpc_on(&conn, b"one").await?;
        let r2 = Node::rpc_on(&conn, b"two").await?;
        conn.close(0u8.into(), b"done");
        let served = server_task.await.expect("the server task completes");
        client.close().await;

        assert_eq!(r1, b"reply1", "first rpc reply");
        assert_eq!(r2, b"reply2", "second rpc reply over the SAME connection");
        assert_eq!(
            served, 2,
            "both rpcs were served as two streams on one dialed connection"
        );
        Ok(())
    }
}
