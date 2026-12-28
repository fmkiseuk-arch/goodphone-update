//! PC 사진 보기(설계 5-5, 약속 2-7): `GET /pc/photos/{sha256}`(받은 사진 그대로)와 `/thumb`(미리 보기). `/pc/api`
//! 밖이라 `X-Gp-*`는 없고, 바깥 층이 `no-store`·`X-Robots-Tag`를 붙여요. 성공·실패 모두 `nosniff`예요. 미리 보기는
//! 크기·메모리 한도를 두고 부를 때마다 만들고(저장하지 않아요), 한꺼번에 둘까지만 풀어요.

use super::gate::OfficeGet;
use crate::error::{ApiError, Code};
use crate::ids;
use crate::photos::{path_of, stored};
use crate::St;
use axum::extract::{Path, State};
use axum::http::header::{CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use jpeg_decoder::{Decoder, PixelFormat};
use jpeg_encoder::{ColorType, Encoder};
use tokio::sync::Semaphore;

/// 미리 보기의 한 변: `scale()`가 고르는 크기 가운데 한 변이라도 이보다 크거나 같은 가장 작은 것.
pub const THUMB_SIDE: u16 = 320;
/// 미리 보기 JPEG 품질.
pub const THUMB_QUALITY: u8 = 70;
/// 머리의 가로 × 세로가 이보다 크면 풀지 않아요. 앱 사진은 긴 변이 2000 픽셀 이하예요. 점진(progressive)
/// JPEG은 줄여 풀어도 계수를 그림 전체만큼(픽셀마다 2~6바이트) 쥐어서 넉넉하게 잡지 않아요.
pub const THUMB_PIXELS_MAX: u64 = 9_000_000;
/// 푸는 데 쓰는 버퍼의 최대 바이트(`set_max_decoding_buffer_size`).
pub const THUMB_DECODE_MAX: usize = 16 << 20;
/// 한꺼번에 푸는 미리 보기 수.
pub static THUMB_SLOTS: Semaphore = Semaphore::const_new(2);

/// 미리 보기 JPEG. 머리가 너무 크거나, 픽셀이 `RGB24`·`L8`이 아니거나, 깨진 파일이면 `None`.
pub fn thumb(jpeg: &[u8]) -> Option<Vec<u8>> {
    let mut d = Decoder::new(jpeg);
    d.set_max_decoding_buffer_size(THUMB_DECODE_MAX);
    d.read_info().ok()?;
    let info = d.info()?;
    if u64::from(info.width) * u64::from(info.height) > THUMB_PIXELS_MAX {
        return None;
    }
    let (w, h) = d.scale(THUMB_SIDE, THUMB_SIDE).ok()?;
    let pixels = d.decode().ok()?;
    let colour = match d.info()?.pixel_format {
        PixelFormat::RGB24 => ColorType::Rgb,
        PixelFormat::L8 => ColorType::Luma,
        PixelFormat::L16 | PixelFormat::CMYK32 => return None,
    };
    let mut out = Vec::new();
    Encoder::new(&mut out, THUMB_QUALITY)
        .encode(&pixels, w, h, colour)
        .ok()?;
    Some(out)
}

fn not_found() -> ApiError {
    ApiError::of(Code::NotFound)
}

fn nosniff(mut res: Response) -> Response {
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

fn answer(r: Result<Vec<u8>, ApiError>) -> Response {
    match r {
        Ok(bytes) => nosniff(
            (
                StatusCode::OK,
                [(CONTENT_TYPE, HeaderValue::from_static("image/jpeg"))],
                bytes,
            )
                .into_response(),
        ),
        Err(e) => nosniff(e.into_response()),
    }
}

/// 세션 → 이름(소문자 16진수 64자) → 받아 둔 사진인지. 맞으면 그 파일의 자리.
async fn find(
    g: Result<OfficeGet, ApiError>,
    st: &St,
    sha256: String,
) -> Result<std::path::PathBuf, ApiError> {
    g?;
    if !ids::is_sha256_hex(&sha256) {
        return Err(not_found());
    }
    let cfg = st.cfg.clone();
    let name = sha256.clone();
    let ok = st.db.read(move |c| Ok(stored(&cfg, c, &name)?)).await?;
    if !ok {
        return Err(not_found());
    }
    Ok(path_of(&st.cfg, &sha256))
}

/// 파일 읽기(와 미리 보기)를 막는 스레드에서 해요. 못 읽거나 미리 보기가 없으면 404.
async fn blocking(
    f: impl FnOnce() -> Option<Vec<u8>> + Send + 'static,
) -> Result<Vec<u8>, ApiError> {
    match tokio::task::spawn_blocking(f).await {
        Ok(Some(bytes)) => Ok(bytes),
        _ => Err(not_found()),
    }
}

/// `GET /pc/photos/{sha256}`: 받은 사진 그대로.
pub async fn photo(
    g: Result<OfficeGet, ApiError>,
    State(st): State<St>,
    Path(sha256): Path<String>,
) -> Response {
    let r = match find(g, &st, sha256).await {
        Ok(path) => blocking(move || std::fs::read(path).ok()).await,
        Err(e) => Err(e),
    };
    answer(r)
}

/// `GET /pc/photos/{sha256}/thumb`: 미리 보기(`thumb`). 자리(`THUMB_SLOTS`)를 받은 뒤에만 풀어요.
pub async fn photo_thumb(
    g: Result<OfficeGet, ApiError>,
    State(st): State<St>,
    Path(sha256): Path<String>,
) -> Response {
    let r = match find(g, &st, sha256).await {
        Ok(path) => in_slot(&THUMB_SLOTS, move || thumb(&std::fs::read(path).ok()?)).await,
        Err(e) => Err(e),
    };
    answer(r)
}

/// 자리(`slots`)를 받은 뒤 `f`를 막는 스레드에서 해요. 자리는 그 스레드가 쥐고 `f`가 끝날 때 놓아요(요청이
/// 끊겨도 풀기가 끝날 때까지 자리를 차지해서, 한꺼번에 푸는 수가 한도를 넘지 않아요).
async fn in_slot(
    slots: &'static Semaphore,
    f: impl FnOnce() -> Option<Vec<u8>> + Send + 'static,
) -> Result<Vec<u8>, ApiError> {
    let slot = slots
        .acquire()
        .await
        .map_err(|_| ApiError::of(Code::Internal))?;
    blocking(move || {
        let _slot = slot;
        f()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    /// 요청이 끊겨(퓨처를 버려) 답을 기다리지 않아도, 자리는 막는 스레드의 풀기가 끝날 때까지 쥐고 있어요.
    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn slot_is_held_until_decode_ends_even_if_request_is_dropped() {
        static SLOTS: Semaphore = Semaphore::const_new(2);
        let (started_tx, started_rx) = tokio::sync::oneshot::channel::<()>();
        let (go_tx, go_rx) = mpsc::channel::<()>();
        let mut req = Box::pin(in_slot(&SLOTS, move || {
            started_tx.send(()).unwrap();
            go_rx.recv().ok();
            Some(vec![1])
        }));
        tokio::select! {
            _ = &mut req => panic!("풀기가 시작 전에 끝났어요"),
            r = started_rx => r.unwrap(),
        }
        drop(req);
        assert_eq!(SLOTS.available_permits(), 1);
        go_tx.send(()).unwrap();
        let all = tokio::time::timeout(Duration::from_secs(10), SLOTS.acquire_many(2)).await;
        assert!(all.is_ok(), "풀기가 끝난 뒤에는 자리를 놓아야 해요");
    }
}
