const COMMANDS: &[&str] = &["scan_photo", "scan_live", "import_photos", "share"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
