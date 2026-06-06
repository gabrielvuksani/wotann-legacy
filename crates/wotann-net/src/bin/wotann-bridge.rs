//! The home-side bridge as a standalone process the host app (the Mac) spawns and manages.
//!
//! It binds an iroh node, prints that node's id (the pairing address) on the first line of stdout so
//! the host app can read it and show it in the pair-your-phone screen, then serves: every paired
//! device that dials this node reaches the local daemon over the encrypted link, with the daemon
//! token injected here so the token never leaves this machine. The token is read from a FILE, not a
//! command-line argument, so it never appears in `ps`. Runs until the host app kills it.
//!
//!   wotann-bridge <daemon-base-url> <token-file>
//!   wotann-bridge http://127.0.0.1:7777 ./.agent/token

use std::io::Write;

use wotann_net::Node;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let base = std::env::args()
        .nth(1)
        .ok_or_else(|| anyhow::anyhow!("usage: wotann-bridge <daemon-base-url> <token-file>"))?;
    let token_file = std::env::args()
        .nth(2)
        .ok_or_else(|| anyhow::anyhow!("usage: wotann-bridge <daemon-base-url> <token-file>"))?;
    let token = std::fs::read_to_string(&token_file)
        .map_err(|e| anyhow::anyhow!("could not read the daemon token at {token_file}: {e}"))?
        .trim()
        .to_string();

    let node = Node::bind().await?;
    // First line of stdout is the pairing node id; the host app reads exactly this line.
    println!("{}", node.id());
    std::io::stdout().flush().ok();

    node.serve_bridge(base, token).await
}
