const COMMANDS: &[&str] = &["scan_photo", "scan_live", "pending_result", "ack_result", "import_photos", "share", "read_clipboard", "take_shared_text", "thumb", "models", "set_model", "import_models", "forget_learned"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
