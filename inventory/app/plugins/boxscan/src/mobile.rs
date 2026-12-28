use serde::de::DeserializeOwned;
use tauri::{
  plugin::{PluginApi, PluginHandle},
  AppHandle, Runtime,
};

use crate::models::*;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_boxscan);

pub fn init<R: Runtime, C: DeserializeOwned>(
  _app: &AppHandle<R>,
  api: PluginApi<R, C>,
) -> crate::Result<Boxscan<R>> {
  #[cfg(target_os = "android")]
  let handle = api.register_android_plugin("kr.goodphone.boxscan", "BoxScanPlugin")?;
  #[cfg(target_os = "ios")]
  let handle = api.register_ios_plugin(init_plugin_boxscan)?;
  Ok(Boxscan(handle))
}

/// 카메라 화면(코틀린)을 여는 입구.
pub struct Boxscan<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Boxscan<R> {
  pub async fn scan_photo(&self) -> crate::Result<PhotoScan> {
    Ok(self.0.run_mobile_plugin_async("scanPhoto", ()).await?)
  }

  pub async fn scan_live(&self, req: LiveRequest) -> crate::Result<LiveScan> {
    Ok(self.0.run_mobile_plugin_async("scanLive", req).await?)
  }

  pub async fn pending_result(&self, req: PendingRequest) -> crate::Result<Pending> {
    // 통째로 모델에 맞추지 않고, 읽을 수 있는 쪽만 꺼내요(한쪽이 안 맞아도 다른 쪽은 보여 주게)
    let reply: serde_json::Value = self.0.run_mobile_plugin_async("pendingResult", req).await?;
    Ok(Pending::from_reply(&reply))
  }

  pub async fn ack_result(&self, req: AckRequest) -> crate::Result<Acked> {
    Ok(self.0.run_mobile_plugin_async("ackResult", req).await?)
  }

  pub async fn import_photos(&self) -> crate::Result<PhotoImport> {
    Ok(self.0.run_mobile_plugin_async("importPhotos", ()).await?)
  }

  pub async fn share(&self, req: ShareRequest) -> crate::Result<Shared> {
    Ok(self.0.run_mobile_plugin_async("share", req).await?)
  }

  pub async fn read_clipboard(&self) -> crate::Result<Clipboard> {
    Ok(self.0.run_mobile_plugin_async("readClipboard", ()).await?)
  }

  pub async fn take_shared_text(&self) -> crate::Result<Clipboard> {
    Ok(self.0.run_mobile_plugin_async("takeSharedText", ()).await?)
  }

  pub async fn thumb(&self, req: ThumbRequest) -> crate::Result<Thumb> {
    Ok(self.0.run_mobile_plugin_async("thumb", req).await?)
  }

  pub async fn models(&self) -> crate::Result<Models> {
    Ok(self.0.run_mobile_plugin_async("models", ()).await?)
  }

  pub async fn set_model(&self, req: ModelRequest) -> crate::Result<Models> {
    Ok(self.0.run_mobile_plugin_async("setModel", req).await?)
  }

  pub async fn import_models(&self, req: ImportModelsRequest) -> crate::Result<Models> {
    Ok(self.0.run_mobile_plugin_async("importModels", req).await?)
  }

  pub async fn forget_learned(&self) -> crate::Result<Models> {
    Ok(self.0.run_mobile_plugin_async("forgetLearned", ()).await?)
  }

  /// 최근 앱 목록에서 화면을 가릴지 켜거나 꺼요(러스트에서만 불러요, 화면 명령이 아니에요).
  pub fn set_hide_recents(&self, on: bool) -> crate::Result<()> {
    let _: serde_json::Value = self.0.run_mobile_plugin("setHideRecents", HideRecentsRequest { on })?;
    Ok(())
  }
}
