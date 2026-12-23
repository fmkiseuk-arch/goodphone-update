use tauri::{command, AppHandle, Runtime};

use crate::models::*;
use crate::BoxscanExt;
use crate::Result;

#[command]
pub(crate) async fn scan_photo<R: Runtime>(app: AppHandle<R>) -> Result<PhotoScan> {
  app.boxscan().scan_photo().await
}

/// `test` = 0단계 시험 화면([찍기 시작])에서 열어요(시험 줄·[화면 저장]). 일하는 찍기는 빼요.
#[command]
pub(crate) async fn scan_live<R: Runtime>(app: AppHandle<R>, test: Option<bool>) -> Result<LiveScan> {
  app.boxscan().scan_live(LiveRequest { test: test.unwrap_or(false) }).await
}

/// `resume` = 찍다가 앱이 꺼진 일(재고조사·처리·입고 찍기)을 이어 받아요: 찍던 목록을 12시간이 넘었어도 7일까지 꺼내요.
#[command]
pub(crate) async fn pending_result<R: Runtime>(app: AppHandle<R>, resume: Option<bool>) -> Result<Pending> {
  app.boxscan().pending_result(PendingRequest { resume: resume.unwrap_or(false) }).await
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

/// [붙여넣기]를 누른 그때만 불러요. 켤 때나 뒤에서 읽지 않아요(안드로이드가 읽을 때마다 알려요).
#[command]
pub(crate) async fn read_clipboard<R: Runtime>(app: AppHandle<R>) -> Result<Clipboard> {
  app.boxscan().read_clipboard().await
}

/// 다른 앱이 [공유]로 준 글(카톡 등). 한 번 건네면 폰에서 지워져요. 없으면 빈 글이에요.
#[command]
pub(crate) async fn take_shared_text<R: Runtime>(app: AppHandle<R>) -> Result<Clipboard> {
  app.boxscan().take_shared_text().await
}

#[command]
pub(crate) async fn thumb<R: Runtime>(app: AppHandle<R>, path: String, side: Option<u32>) -> Result<Thumb> {
  app.boxscan().thumb(ThumbRequest { path, side: side.unwrap_or(360) }).await
}

#[command]
pub(crate) async fn models<R: Runtime>(app: AppHandle<R>) -> Result<Models> {
  app.boxscan().models().await
}

#[command]
pub(crate) async fn set_model<R: Runtime>(
  app: AppHandle<R>,
  key: String,
  model: String,
  colour: Option<String>,
  capacity: Option<String>,
) -> Result<Models> {
  app
    .boxscan()
    .set_model(ModelRequest { key, model, colour: colour.unwrap_or_default(), capacity: capacity.unwrap_or_default() })
    .await
}

#[command]
pub(crate) async fn import_models<R: Runtime>(app: AppHandle<R>, text: String, replace: Option<bool>) -> Result<Models> {
  app.boxscan().import_models(ImportModelsRequest { text, replace: replace.unwrap_or(false) }).await
}

/// 라벨에서 배운 이름을 모두 지워요(0.0.14 첫 화면 [지우기]). 사장님이 붙인 이름표는 그대로예요.
#[command]
pub(crate) async fn forget_learned<R: Runtime>(app: AppHandle<R>) -> Result<Models> {
  app.boxscan().forget_learned().await
}
