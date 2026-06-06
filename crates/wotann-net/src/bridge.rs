//! The home-side P2P bridge: accept iroh connections from paired devices and proxy each request to
//! the loopback daemon, plus the device-side helpers to drive it.
//!
//! Security shape: the daemon's bearer token never leaves this machine. A remote device is trusted
//! because it holds the paired key (only a paired device can dial this endpoint, and the channel is
//! end-to-end encrypted by QUIC + TLS). So the phone carries no daemon secret, just the key.
//!
//! Wire: each bidirectional stream is one request, prefixed with a one-byte op tag. `R` is a one-shot
//! RPC (the rest is the daemon's `{"method","params"}` body; the bridge returns the response and
//! closes). `E` subscribes to the live event channel (the rest is `<session>\n<lastSeq?>`; the bridge
//! opens the daemon's SSE stream and forwards every frame, raw, until the daemon ends or the device
//! disconnects). SSE frames are self-delimiting (`\n\n`), so the device parses them the usual way.

use anyhow::{Context, Result};
use futures_util::StreamExt;
use iroh::endpoint::{RecvStream, SendStream};
use iroh::EndpointAddr;

use crate::{Node, MAX_MESSAGE_BYTES, WOTANN_ALPN};

const OP_RPC: u8 = b'R';
const OP_EVENTS: u8 = b'E';

impl Node {
    /// Run the home-side bridge: accept iroh connections and proxy each request to the loopback
    /// daemon at `local_base` (e.g. "http://127.0.0.1:7777"), adding `local_token` as the bearer.
    /// Streams are handled concurrently, so a device's long-lived events subscription never blocks
    /// its RPCs on the same connection. Loops until the endpoint is closed.
    pub async fn serve_bridge(&self, local_base: String, local_token: String) -> Result<()> {
        let http = reqwest::Client::new();
        while let Some(incoming) = self.endpoint.accept().await {
            let base = local_base.clone();
            let token = local_token.clone();
            let http = http.clone();
            tokio::spawn(async move {
                let Ok(conn) = incoming.await else { return };
                while let Ok((send, recv)) = conn.accept_bi().await {
                    let http = http.clone();
                    let base = base.clone();
                    let token = token.clone();
                    tokio::spawn(async move {
                        let _ = handle_stream(http, base, token, send, recv).await;
                    });
                }
            });
        }
        Ok(())
    }

    /// Device side: dial `peer` and run one RPC. `rpc_body` is the daemon's own `{"method","params"}`
    /// envelope; the bridge adds the token. Returns the daemon's response bytes.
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

/// Serve one stream: read the op tag, then either run a one-shot RPC or stream events.
async fn handle_stream(
    http: reqwest::Client,
    base: String,
    token: String,
    mut send: SendStream,
    mut recv: RecvStream,
) -> Result<()> {
    let request = recv.read_to_end(MAX_MESSAGE_BYTES).await.context("read request")?;
    let Some((&tag, rest)) = request.split_first() else { return Ok(()) };
    match tag {
        OP_RPC => {
            let response = forward_rpc(&http, &base, &token, rest.to_vec())
                .await
                .unwrap_or_else(|err| rpc_error_body(&err.to_string()));
            send.write_all(&response).await.ok();
            send.finish().ok();
        }
        OP_EVENTS => {
            let (session, last_seq) = parse_events_request(rest);
            // Best-effort: a write error means the device disconnected, which is a normal end.
            let _ = forward_events(&http, &base, &token, &session, last_seq, &mut send).await;
            send.finish().ok();
        }
        _ => {
            send.finish().ok();
        }
    }
    Ok(())
}

/// POST the request body to the loopback daemon's `/rpc` with the bearer token, returning the response.
async fn forward_rpc(http: &reqwest::Client, base: &str, token: &str, body: Vec<u8>) -> Result<Vec<u8>> {
    let url = format!("{}/rpc", base.trim_end_matches('/'));
    let response = http
        .post(url)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await
        .context("forward request to the loopback daemon")?;
    let bytes = response.bytes().await.context("read the daemon response")?;
    Ok(bytes.to_vec())
}

/// Open the daemon's `/events` SSE stream for `session` and forward every chunk, raw, over the iroh
/// send stream as it arrives. Returns when the daemon ends the stream or the device disconnects.
async fn forward_events(
    http: &reqwest::Client,
    base: &str,
    token: &str,
    session: &str,
    last_seq: Option<u64>,
    send: &mut SendStream,
) -> Result<()> {
    let mut url = format!("{}/events?session={}", base.trim_end_matches('/'), session);
    if let Some(seq) = last_seq {
        url.push_str(&format!("&last_seq={seq}"));
    }
    let response = http
        .get(url)
        .header("authorization", format!("Bearer {token}"))
        .header("accept", "text/event-stream")
        .send()
        .await
        .context("open the daemon event stream")?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.context("read an event chunk")?;
        send.write_all(&chunk).await.context("forward an event chunk")?;
    }
    Ok(())
}

/// Parse an events request body: `<session>\n<lastSeq?>`.
fn parse_events_request(rest: &[u8]) -> (String, Option<u64>) {
    let text = String::from_utf8_lossy(rest);
    let mut parts = text.splitn(2, '\n');
    let session = parts.next().unwrap_or("").trim().to_string();
    let last_seq = parts.next().and_then(|s| s.trim().parse::<u64>().ok());
    (session, last_seq)
}

/// Read from the stream until the first SSE frame boundary (`\n\n`), returning the frame without it.
/// Bounded so a peer cannot make us buffer forever.
async fn read_first_frame(recv: &mut RecvStream) -> Result<Vec<u8>> {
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

/// A JSON error envelope (matching the daemon's `{ok:false,error:{message}}` shape) for when the
/// bridge itself cannot reach the daemon, so the device sees a structured failure, not a dead stream.
fn rpc_error_body(message: &str) -> Vec<u8> {
    format!(r#"{{"ok":false,"error":{{"message":"bridge: {}"}}}}"#, message.replace('"', "'")).into_bytes()
}
