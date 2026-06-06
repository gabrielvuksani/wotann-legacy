// The bindgen entry point, kept in-crate so it always matches the `uniffi` version this crate
// depends on (a mismatched external uniffi-bindgen silently produces wrong bindings). Run it as:
//   cargo run --bin uniffi-bindgen -- generate --library <built dylib> --language swift --out-dir <dir>
fn main() {
    uniffi::uniffi_bindgen_main()
}
