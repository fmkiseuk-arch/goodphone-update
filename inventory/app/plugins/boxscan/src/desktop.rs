use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::*;

pub fn init<R: Runtime, C: DeserializeOwned>(
  app: &AppHandle<R>,
  _api: PluginApi<R, C>,
) -> crate::Result<Boxscan<R>> {
  Ok(Boxscan(app.clone()))
}

/// 데스크톱에는 카메라 기능이 없어요.
pub struct Boxscan<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> Boxscan<R> {
  pub async fn scan_photo(&self) -> crate::Result<PhotoScan> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn scan_live(&self, _req: LiveRequest) -> crate::Result<LiveScan> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn pending_result(&self, _req: PendingRequest) -> crate::Result<Pending> {
    Ok(Pending::default())
  }

  pub async fn ack_result(&self, _req: AckRequest) -> crate::Result<Acked> {
    Ok(Acked::default())
  }

  pub async fn import_photos(&self) -> crate::Result<PhotoImport> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn share(&self, _req: ShareRequest) -> crate::Result<Shared> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn read_clipboard(&self) -> crate::Result<Clipboard> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn take_shared_text(&self) -> crate::Result<Clipboard> {
    Ok(Clipboard::default())
  }

  pub async fn thumb(&self, _req: ThumbRequest) -> crate::Result<Thumb> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn models(&self) -> crate::Result<Models> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn set_model(&self, _req: ModelRequest) -> crate::Result<Models> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn import_models(&self, _req: ImportModelsRequest) -> crate::Result<Models> {
    Err(crate::Error::AndroidOnly)
  }

  pub async fn forget_learned(&self) -> crate::Result<Models> {
    Err(crate::Error::AndroidOnly)
  }

  /// 데스크톱에는 최근 앱 목록이 없어요.
  pub fn set_hide_recents(&self, _on: bool) -> crate::Result<()> {
    Ok(())
  }
}
