//! The home-side P2P bridge: accept iroh connections from paired devices and proxy each request to
//! the loopback daemon, injecting the daemon's local token.
//!
//! Security shape: the daemon's bearer token never leaves this machine. A remote device is trusted
//! because it holds the paired key (only a paired device can dial this endpoint, and the channel is
//! end-to-end encrypted by QUIC + TLS). So the phone carries no daemon secret, just the key.

use anyhow::{Context, Result};

use crate::{Node, MAX_MESSAGE_BYTES};

impl Node {
    /// Run the home-side bridge: accept iroh connections and proxy each request to the loopback
    /// daemon at `local_base` (e.g. "http://127.0.0.1:7777"), adding `local_token` as the bearer.
    /// Each request is one bidirectional stream; a device multiplexes many over one connection.
    /// Loops until the endpoint is closed.
    pub async fn serve_bridge(&self, local_base: String, local_token: String) -> Result<()> {
        let http = reqwest::Client::new();
        while let Some(incoming) = self.endpoint.accept().await {
            let base = local_base.clone();
            let token = local_token.clone();
            let http = http.clone();
            tokio::spawn(async move {
                let Ok(conn) = incoming.await else { return };
                loop {
                    let Ok((mut send, mut recv)) = conn.accept_bi().await else { break };
                    let request = match recv.read_to_end(MAX_MESSAGE_BYTES).await {
                        Ok(bytes) => bytes,
                        Err(_) => break,
                    };
                    let response = forward_rpc(&http, &base, &token, request)
                        .await
                        .unwrap_or_else(|err| rpc_error_body(&err.to_string()));
                    if send.write_all(&response).await.is_err() {
                        break;
                    }
                    if send.finish().is_err() {
                        break;
                    }
                }
            });
        }
        Ok(())
    }
}

/// POST the request body to the loopback daemon's `/rpc` with the bearer token, returning the response
/// bytes. The body is the daemon's own RPC envelope (`{"method","params"}`); the bridge is a dumb
/// proxy that only adds the local token, so the device never needs it.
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

/// A JSON error envelope (matching the daemon's `{ok:false,error:{message}}` shape) for when the
/// bridge itself cannot reach the daemon, so the device sees a structured failure, not a dead stream.
fn rpc_error_body(message: &str) -> Vec<u8> {
    format!(r#"{{"ok":false,"error":{{"message":"bridge: {}"}}}}"#, message.replace('"', "'")).into_bytes()
}
