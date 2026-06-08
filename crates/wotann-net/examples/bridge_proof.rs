//! Manual proof of the home-side bridge: an RPC to the real loopback daemon, carried over iroh.
//!
//! Start a daemon first (`bun run daemon`, default 127.0.0.1:7777), then:
//!   cargo run --example bridge_proof -- http://127.0.0.1:7777 "$(cat ../../.agent/token)"
//!
//! It binds a "home" node that serves the bridge to the daemon, a "device" node that dials the home
//! node over iroh, sends a `health` RPC, and prints the daemon's real response. Both nodes are on
//! this machine over a loopback iroh address, so it proves the wire without a second device; a phone
//! will do exactly this over NAT.

use std::time::Duration;

use wotann_net::Node;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let base = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "http://127.0.0.1:7777".to_string());
    let token = std::env::args()
        .nth(2)
        .expect("usage: cargo run --example bridge_proof -- <base_url> <daemon_token>");

    let home = Node::bind().await?;
    let home_addr = home.loopback_addr()?;
    println!("home node id: {}", home.id());

    // Serve the bridge in the background; it forwards each iroh request to the loopback daemon.
    tokio::spawn(async move {
        if let Err(err) = home.serve_bridge(base, token).await {
            eprintln!("bridge stopped: {err}");
        }
    });
    tokio::time::sleep(Duration::from_millis(300)).await; // let the listener come up

    // The device dials the home node and sends the daemon's own RPC envelope over the encrypted link.
    let device = Node::bind().await?;

    // 1) RPC over iroh: ask the real daemon for its health.
    let health = device
        .bridge_rpc(home_addr.clone(), br#"{"method":"health","params":{}}"#)
        .await?;
    println!("rpc health over iroh: {}", String::from_utf8_lossy(&health));

    // 2) Events over iroh: subscribe and receive the daemon's first live frame (the ready handshake).
    let frame = device
        .bridge_subscribe_first(home_addr, "proof-session")
        .await?;
    println!(
        "first event frame over iroh: {}",
        String::from_utf8_lossy(&frame)
    );
    Ok(())
}
