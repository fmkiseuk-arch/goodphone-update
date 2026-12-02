use tauri::{command, AppHandle, Runtime};

use crate::models::*;
use crate::BoxscanExt;
use crate::Result;

#[command]
pub(crate) async fn scan_photo<R: Runtime>(app: AppHandle<R>) -> Result<PhotoScan> {
  app.boxscan().scan_photo().await
}

#[command]
pub(crate) async fn scan_live<R: Runtime>(app: AppHandle<R>) -> Result<LiveScan> {
  app.boxscan().scan_live().await
}

#[command]
pub(crate) async fn pending_result<R: Runtime>(app: AppHandle<R>) -> Result<Pending> {
  app.boxscan().pending_result().await
}

#[command]
pub(crate) async fn ack_result<R: Runtime>(app: AppHandle<R>, token: String) -> Result<Acked> {
  app.boxscan().ack_result(AckRequest { token }).await
}

#[command]
pub(crate) async fn import_photos<R: Runtime>(app: AppHandle<R>) -> Result<PhotoImport> {
  app.boxscan().import_photos().await
}

#[command]
pub(crate) async fn share<R: Runtime>(
  app: AppHandle<R>,
  text: String,
  paths: Vec<String>,
  title: Option<String>,
  copy: Option<bool>,
) -> Result<Shared> {
  app.boxscan().share(ShareRequest { text, paths, title: title.unwrap_or_default(), copy: copy.unwrap_or(false) }).await
}

#[command]
pub(crate) async fn thumb<R: Runtime>(app: AppHandle<R>, path: String, side: Option<u32>) -> Result<Thumb> {
  app.boxscan().thumb(ThumbRequest { path, side: side.unwrap_or(360) }).await
}
