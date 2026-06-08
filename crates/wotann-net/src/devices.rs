//! Home-bridge device ledger: a tiny JSON file that records the stable remote iroh ids that have
//! connected to this Mac, and whether a device has been revoked locally.

use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceRecord {
    pub id: String,
    pub first_seen_unix: u64,
    pub last_seen_unix: u64,
    #[serde(default)]
    pub blocked: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct DeviceLedger {
    #[serde(default)]
    devices: Vec<DeviceRecord>,
}

pub fn record_device_seen(path: &Path, id: &str, now_unix: u64) -> Result<DeviceRecord> {
    let mut ledger = read_ledger(path)?;
    let record = match ledger.devices.iter_mut().find(|record| record.id == id) {
        Some(existing) => {
            existing.last_seen_unix = now_unix;
            existing.clone()
        }
        None => {
            let record = DeviceRecord {
                id: id.to_string(),
                first_seen_unix: now_unix,
                last_seen_unix: now_unix,
                blocked: false,
            };
            ledger.devices.push(record.clone());
            record
        }
    };
    ledger.devices.sort_by(|a, b| b.last_seen_unix.cmp(&a.last_seen_unix).then_with(|| a.id.cmp(&b.id)));
    write_ledger(path, &ledger)?;
    Ok(record)
}

pub fn device_is_blocked(path: &Path, id: &str) -> Result<bool> {
    Ok(read_ledger(path)?.devices.iter().any(|record| record.id == id && record.blocked))
}

fn read_ledger(path: &Path) -> Result<DeviceLedger> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.is_empty() => Ok(DeviceLedger::default()),
        Ok(bytes) => serde_json::from_slice(&bytes).with_context(|| format!("read device ledger {}", path.display())),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(DeviceLedger::default()),
        Err(err) => Err(err).with_context(|| format!("read device ledger {}", path.display())),
    }
}

fn write_ledger(path: &Path, ledger: &DeviceLedger) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("create device-ledger directory {}", parent.display()))?;
    }
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(ledger).context("encode device ledger")?;
    std::fs::write(&tmp, bytes).with_context(|| format!("write device-ledger temp file {}", tmp.display()))?;
    set_owner_only(&tmp)?;
    std::fs::rename(&tmp, path).with_context(|| format!("replace device ledger {}", path.display()))?;
    set_owner_only(path)?;
    Ok(())
}

#[cfg(unix)]
fn set_owner_only(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
        .with_context(|| format!("restrict device-ledger permissions on {}", path.display()))
}

#[cfg(not(unix))]
fn set_owner_only(_path: &Path) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("wotann-net-devices-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn records_new_devices_and_updates_last_seen() -> Result<()> {
        let dir = scratch("seen");
        let path = dir.join("bridge.devices.json");

        let first = record_device_seen(&path, "phone-a", 10)?;
        assert_eq!(first.first_seen_unix, 10);
        assert_eq!(first.last_seen_unix, 10);
        assert!(!first.blocked);

        let second = record_device_seen(&path, "phone-a", 42)?;
        assert_eq!(second.first_seen_unix, 10);
        assert_eq!(second.last_seen_unix, 42);
        assert!(!second.blocked);

        let ledger = read_ledger(&path)?;
        assert_eq!(ledger.devices.len(), 1, "a known phone is updated, not duplicated");

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[test]
    fn blocked_lookup_reads_the_ledger_shape_the_app_writes() -> Result<()> {
        let dir = scratch("blocked");
        let path = dir.join("bridge.devices.json");
        let ledger = DeviceLedger {
            devices: vec![DeviceRecord {
                id: "phone-a".to_string(),
                first_seen_unix: 10,
                last_seen_unix: 20,
                blocked: true,
            }],
        };
        write_ledger(&path, &ledger)?;

        assert!(device_is_blocked(&path, "phone-a")?);
        assert!(!device_is_blocked(&path, "phone-b")?);

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn device_ledger_is_owner_only() -> Result<()> {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("perm");
        let path = dir.join("bridge.devices.json");
        record_device_seen(&path, "phone-a", 10)?;

        let mode = std::fs::metadata(&path)?.permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the device ledger is not world-readable");

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
