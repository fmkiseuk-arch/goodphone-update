use tauri::{
  plugin::{Builder, TauriPlugin},
  Manager, Runtime,
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::Boxscan;
#[cfg(mobile)]
use mobile::Boxscan;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and [`tauri::Window`] to access the boxscan APIs.
pub trait BoxscanExt<R: Runtime> {
  fn boxscan(&self) -> &Boxscan<R>;
}

impl<R: Runtime, T: Manager<R>> crate::BoxscanExt<R> for T {
  fn boxscan(&self) -> &Boxscan<R> {
    self.state::<Boxscan<R>>().inner()
  }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("boxscan")
    .invoke_handler(tauri::generate_handler![
      commands::scan_photo,
      commands::scan_live,
      commands::pending_result,
      commands::ack_result,
      commands::import_photos,
      commands::share,
      commands::read_clipboard,
      commands::take_shared_text,
      commands::thumb,
      commands::models,
      commands::set_model,
      commands::import_models,
      commands::forget_learned
    ])
    .setup(|app, api| {
      #[cfg(mobile)]
      let boxscan = mobile::init(app, api)?;
      #[cfg(desktop)]
      let boxscan = desktop::init(app, api)?;
      app.manage(boxscan);
      Ok(())
    })
    .build()
}
