//! The home-side P2P bridge: accept iroh connections from paired devices and proxy each request to
//! the loopback daemon, injecting the daemon's local token. Compiled only off iOS - a phone is a
//! client (see `bridge.rs`), and this side's HTTP client (reqwest) pulls a rustls crypto backend
//! (aws-lc-rs) whose C code does not link for iOS.
//!
//! Security shape: the daemon's bearer token never leaves this machine. A remote device is trusted
//! because it holds the paired key (only a paired device can dial; the channel is QUIC + TLS E2E).

use anyhow::{Context, Result};
use futures_util::StreamExt;
use iroh::endpoint::SendStream;
use serde::Deserialize;

use crate::bridge::{OP_EVENTS, OP_RPC};
use crate::devices::{
    DeviceCheckIn, device_is_blocked, device_is_known, record_device_check_in, record_device_seen,
};
use crate::{MAX_MESSAGE_BYTES, Node};

impl Node {
    /// Run the home-side bridge: accept iroh connections and proxy each request to the loopback
    /// daemon at `local_base` (e.g. "http://127.0.0.1:7777"), adding `local_token` as the bearer.
    /// Streams are handled concurrently, so a device's long-lived events subscription never blocks
    /// its RPCs on the same connection. Loops until the endpoint is closed.
    pub async fn serve_bridge(&self, local_base: String, local_token: String) -> Result<()> {
        self.serve_bridge_with_devices(local_base, local_token, None, None)
            .await
    }

    /// Same bridge loop, plus an optional device ledger that records each remote iroh id and refuses
    /// connections the Mac UI has revoked.
    pub async fn serve_bridge_with_devices(
        &self,
        local_base: String,
        local_token: String,
        devices_path: Option<std::path::PathBuf>,
        pairing_code_path: Option<std::path::PathBuf>,
    ) -> Result<()> {
        let http = reqwest::Client::new();
        while let Some(incoming) = self.endpoint.accept().await {
            let base = local_base.clone();
            let token = local_token.clone();
            let http = http.clone();
            let devices_path = devices_path.clone();
            let pairing_code_path = pairing_code_path.clone();
            tokio::spawn(async move {
                let Ok(conn) = incoming.await else { return };
                let remote_id = conn.remote_id().to_string();
                let mut checked_in = true;
                if let Some(path) = devices_path.as_ref() {
                    // Fail closed: a ledger that cannot be read (corrupt or unreadable) refuses the
                    // connection. A missing ledger reads as an empty one, so first-run pairing is
                    // unaffected; only revocation state that cannot be verified errs to revoked.
                    if device_is_blocked(path, &remote_id).unwrap_or(true) {
                        conn.close(0u8.into(), b"revoked");
                        return;
                    }
                    checked_in = pairing_code_path.is_none()
                        || device_is_known(path, &remote_id).unwrap_or(false);
                    if checked_in {
                        let _ = record_device_seen(path, &remote_id, unix_now());
                    }
                }
                while let Ok((send, mut recv)) = conn.accept_bi().await {
                    let Ok(request) = recv.read_to_end(MAX_MESSAGE_BYTES).await else {
                        continue;
                    };
                    if let Some(path) = devices_path.as_ref() {
                        if device_is_blocked(path, &remote_id).unwrap_or(true) {
                            conn.close(0u8.into(), b"revoked");
                            break;
                        }
                        if let Some(result) = handle_device_check_in(
                            &request,
                            path,
                            pairing_code_path.as_deref(),
                            &remote_id,
                            checked_in,
                        ) {
                            checked_in = result.accepted;
                            write_response(send, result.body).await;
                            continue;
                        }
                        if !checked_in {
                            write_response(
                                send,
                                rpc_error_body(
                                    "Pairing code required. Scan the current code on your Mac.",
                                ),
                            )
                            .await;
                            continue;
                        }
                    }
                    let http = http.clone();
                    let base = base.clone();
                    let token = token.clone();
                    tokio::spawn(async move {
                        let _ = handle_request(http, base, token, send, request).await;
                    });
                }
            });
        }
        Ok(())
    }
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

/// Serve one stream: read the op tag, then either run a one-shot RPC or stream events.
async fn handle_request(
    http: reqwest::Client,
    base: String,
    token: String,
    mut send: SendStream,
    request: Vec<u8>,
) -> Result<()> {
    let Some((&tag, rest)) = request.split_first() else {
        return Ok(());
    };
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

async fn write_response(mut send: SendStream, body: Vec<u8>) {
    send.write_all(&body).await.ok();
    send.finish().ok();
}

#[derive(Deserialize)]
struct BridgeRpcEnvelope {
    method: String,
    #[serde(default)]
    params: serde_json::Value,
}

#[derive(Default)]
struct PairingResult {
    accepted: bool,
    body: Vec<u8>,
}

fn handle_device_check_in(
    request: &[u8],
    devices_path: &std::path::Path,
    pairing_code_path: Option<&std::path::Path>,
    remote_id: &str,
    already_known: bool,
) -> Option<PairingResult> {
    let Some((&OP_RPC, rest)) = request.split_first() else {
        return None;
    };
    let Ok(envelope) = serde_json::from_slice::<BridgeRpcEnvelope>(rest) else {
        return None;
    };
    if envelope.method != "devices.checkIn" {
        return None;
    }

    let code = envelope
        .params
        .get("pairingCode")
        .and_then(|value| value.as_str());
    if !already_known && !pairing_code_matches(pairing_code_path, code) {
        return Some(PairingResult {
            accepted: false,
            body: rpc_error_body("Pairing code required. Scan the current code on your Mac."),
        });
    }

    let info = DeviceCheckIn {
        name: clean_optional(
            envelope.params.get("name").and_then(|value| value.as_str()),
            80,
        ),
        platform: clean_optional(
            envelope
                .params
                .get("platform")
                .and_then(|value| value.as_str()),
            40,
        ),
        app_version: clean_optional(
            envelope
                .params
                .get("appVersion")
                .and_then(|value| value.as_str()),
            30,
        ),
    };
    match record_device_check_in(devices_path, remote_id, unix_now(), info) {
        Ok(_) => Some(PairingResult {
            accepted: true,
            body: format!(
                r#"{{"ok":true,"result":{{"deviceId":"{}"}}}}"#,
                remote_id.replace('"', "")
            )
            .into_bytes(),
        }),
        Err(err) => Some(PairingResult {
            accepted: false,
            body: rpc_error_body(&err.to_string()),
        }),
    }
}

fn pairing_code_matches(path: Option<&std::path::Path>, candidate: Option<&str>) -> bool {
    let Some(path) = path else { return true };
    let Some(candidate) = candidate else {
        return false;
    };
    let Ok(expected) = std::fs::read_to_string(path) else {
        return false;
    };
    normalize_pairing_code(&expected) == normalize_pairing_code(candidate)
}

fn normalize_pairing_code(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .flat_map(char::to_uppercase)
        .collect()
}

fn clean_optional(value: Option<&str>, max: usize) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(max).collect::<String>())
}

/// POST the request body to the loopback daemon's `/rpc` with the bearer token, returning the response.
async fn forward_rpc(
    http: &reqwest::Client,
    base: &str,
    token: &str,
    body: Vec<u8>,
) -> Result<Vec<u8>> {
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
    let url = events_url(base, session, last_seq);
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
        send.write_all(&chunk)
            .await
            .context("forward an event chunk")?;
    }
    Ok(())
}

/// The daemon events URL for one session. The session id is device-supplied, so it is
/// percent-encoded before interpolation; without that a crafted id like `s1&last_seq=9` or `s#f`
/// would rewrite the daemon query instead of naming a session.
fn events_url(base: &str, session: &str, last_seq: Option<u64>) -> String {
    let mut url = format!(
        "{}/events?session={}",
        base.trim_end_matches('/'),
        encode_query_value(session)
    );
    if let Some(seq) = last_seq {
        url.push_str(&format!("&last_seq={seq}"));
    }
    url
}

/// Percent-encode one URL query value: RFC 3986 unreserved bytes pass through, everything else
/// (including `&`, `=`, `#`, spaces, and multi-byte UTF-8) becomes `%XX`.
fn encode_query_value(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// Parse an events request body: `<session>\n<lastSeq?>`.
fn parse_events_request(rest: &[u8]) -> (String, Option<u64>) {
    let text = String::from_utf8_lossy(rest);
    let mut parts = text.splitn(2, '\n');
    let session = parts.next().unwrap_or("").trim().to_string();
    let last_seq = parts.next().and_then(|s| s.trim().parse::<u64>().ok());
    (session, last_seq)
}

/// A JSON error envelope (matching the daemon's `{ok:false,error:{message}}` shape) for when the
/// bridge itself cannot reach the daemon, so the device sees a structured failure, not a dead stream.
fn rpc_error_body(message: &str) -> Vec<u8> {
    format!(
        r#"{{"ok":false,"error":{{"message":"bridge: {}"}}}}"#,
        message.replace('"', "'")
    )
    .into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn events_url_percent_encodes_a_crafted_session_id() {
        assert_eq!(
            events_url("http://127.0.0.1:7777/", "abc-DEF_123", Some(9)),
            "http://127.0.0.1:7777/events?session=abc-DEF_123&last_seq=9"
        );
        assert_eq!(
            events_url("http://127.0.0.1:7777", "s1&last_seq=9", None),
            "http://127.0.0.1:7777/events?session=s1%26last_seq%3D9"
        );
        assert_eq!(
            events_url("http://127.0.0.1:7777", "s#frag ment", Some(2)),
            "http://127.0.0.1:7777/events?session=s%23frag%20ment&last_seq=2"
        );
        assert_eq!(encode_query_value("caf\u{e9}"), "caf%C3%A9");
    }

    #[tokio::test]
    async fn bridge_refuses_devices_when_the_ledger_cannot_be_read() -> Result<()> {
        let (base, http_task) = http_ok_server().await?;
        let dir = scratch("corrupt-ledger");
        std::fs::create_dir_all(&dir)?;
        let ledger_path = dir.join("bridge.devices.json");
        std::fs::write(&ledger_path, "{not json")?;

        let home = Node::bind().await?;
        let home_addr = home.loopback_addr()?;
        let serving_home = home.clone();
        let bridge_task = tokio::spawn(async move {
            serving_home
                .serve_bridge_with_devices(
                    base,
                    "test-token".to_string(),
                    Some(ledger_path.clone()),
                    None,
                )
                .await
        });

        let phone = Node::bind().await?;
        let conn = phone.dial(home_addr).await?;
        let result = Node::rpc_on(&conn, br#"{"method":"health","params":{}}"#).await;
        assert!(
            result.is_err(),
            "an unreadable revocation ledger fails closed instead of proxying"
        );

        conn.close(0u8.into(), b"done");
        home.close().await;
        phone.close().await;
        bridge_task.abort();
        http_task.abort();
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn bridge_records_and_blocks_remote_device_ids() -> Result<()> {
        let (base, http_task) = http_ok_server().await?;
        let dir = scratch("ledger");
        let ledger_path = dir.join("bridge.devices.json");

        let home = Node::bind().await?;
        let home_addr = home.loopback_addr()?;
        let serving_home = home.clone();
        let bridge_task = tokio::spawn(async move {
            serving_home
                .serve_bridge_with_devices(
                    base,
                    "test-token".to_string(),
                    Some(ledger_path.clone()),
                    None,
                )
                .await
        });

        let phone = Node::bind().await?;
        let phone_id = phone.id();
        let conn = phone.dial(home_addr).await?;
        let response = Node::rpc_on(&conn, br#"{"method":"health","params":{}}"#).await?;
        assert_eq!(response, br#"{"ok":true,"result":{"proof":true}}"#);

        let ledger = std::fs::read_to_string(dir.join("bridge.devices.json"))?;
        assert!(
            ledger.contains(&phone_id),
            "the Mac records the remote phone's stable id"
        );

        let blocked = format!(
            r#"{{"devices":[{{"id":"{phone_id}","first_seen_unix":1,"last_seen_unix":2,"blocked":true}}]}}"#
        );
        std::fs::write(dir.join("bridge.devices.json"), blocked)?;

        let blocked_result = Node::rpc_on(&conn, br#"{"method":"health","params":{}}"#).await;
        assert!(
            blocked_result.is_err(),
            "a revoked phone is refused before opening another stream"
        );

        conn.close(0u8.into(), b"done");
        home.close().await;
        phone.close().await;
        bridge_task.abort();
        http_task.abort();
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn bridge_requires_pairing_code_before_new_device_rpc() -> Result<()> {
        let (base, http_task) = http_ok_server().await?;
        let dir = scratch("pairing-code");
        let ledger_path = dir.join("bridge.devices.json");
        let code_path = dir.join("bridge.pairing-code");
        std::fs::create_dir_all(&dir)?;
        std::fs::write(&code_path, "R7K2M9")?;

        let home = Node::bind().await?;
        let home_addr = home.loopback_addr()?;
        let serving_home = home.clone();
        let bridge_task = tokio::spawn(async move {
            serving_home
                .serve_bridge_with_devices(
                    base,
                    "test-token".to_string(),
                    Some(ledger_path.clone()),
                    Some(code_path.clone()),
                )
                .await
        });

        let phone = Node::bind().await?;
        let phone_id = phone.id();
        let conn = phone.dial(home_addr).await?;

        let refused = Node::rpc_on(&conn, br#"{"method":"health","params":{}}"#).await?;
        let refused_text = String::from_utf8(refused)?;
        assert!(
            refused_text.contains("Pairing code required"),
            "unknown devices are not proxied yet"
        );

        let accepted = Node::rpc_on(
            &conn,
            br#"{"method":"devices.checkIn","params":{"pairingCode":"r7k-2m9","name":"Gabriel's iPhone","platform":"iOS 26","appVersion":"1.0"}}"#,
        )
        .await?;
        assert!(
            String::from_utf8(accepted)?.contains(&phone_id),
            "check-in returns the authenticated phone id"
        );

        let response = Node::rpc_on(&conn, br#"{"method":"health","params":{}}"#).await?;
        assert_eq!(response, br#"{"ok":true,"result":{"proof":true}}"#);

        let ledger = std::fs::read_to_string(dir.join("bridge.devices.json"))?;
        assert!(
            ledger.contains(&phone_id),
            "the phone is recorded after a valid code"
        );
        assert!(
            ledger.contains("Gabriel's iPhone"),
            "the Mac records a recognizable device name"
        );
        assert!(
            ledger.contains("iOS 26"),
            "the Mac records the client platform"
        );

        conn.close(0u8.into(), b"done");
        home.close().await;
        phone.close().await;
        bridge_task.abort();
        http_task.abort();
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    async fn http_ok_server() -> Result<(String, tokio::task::JoinHandle<()>)> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let task = tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf).await;
                let body = br#"{"ok":true,"result":{"proof":true}}"#;
                let header = format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\ncontent-type: application/json\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(header.as_bytes()).await;
                let _ = stream.write_all(body).await;
            }
        });
        Ok((format!("http://{addr}"), task))
    }

    fn scratch(label: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("wotann-net-home-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }
}
