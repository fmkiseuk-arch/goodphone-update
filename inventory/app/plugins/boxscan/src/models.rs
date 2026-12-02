use serde::{Deserialize, Serialize};

/// 카메라가 읽은 바코드 하나. JSON 모양은 `goodphone-core::Read`와 같아요(raw, format, bbox).
pub use goodphone_core::Read;

/// 찍은 폰 정보(시험 보고서용).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Device {
  pub model: String,
  pub sdk: u32,
}

/// 한 장 찍기 결과. 취소하면 `reads`가 비어 있어요.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PhotoScan {
  pub width: u32,
  pub height: u32,
  pub photo_path: String,
  pub scans_dir: String,
  pub decode_ms: u64,
  pub device: Device,
  pub reads: Vec<Read>,
  /// 시험용: 단계별로 읽은 바코드 수(사진 전체, 2×2 조각, 3×3 조각, 중복 지우기 전)
  #[serde(default)]
  pub passes: Vec<u32>,
}

/// 찍는 화면 목록의 폰 한 대(사장님이 확인·고친 최종 목록).
/// `source`: "자동"(비춰서 읽음), "사진"(한꺼번에), "직접"(손으로 넣음), "고침"(읽은 번호를 고침)
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Phone {
  pub brand: String,
  pub number: String,
  pub source: String,
  #[serde(default)]
  pub original: Option<String>,
  #[serde(default)]
  pub raw: Option<String>,
}

/// 찍는 화면 결과. `reads`의 `bbox`는 그 프레임(또는 사진) 기준이에요.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LiveScan {
  pub duration_ms: u64,
  pub scans_dir: String,
  pub device: Device,
  pub reads: Vec<Read>,
  #[serde(default)]
  pub phones: Vec<Phone>,
  /// [한꺼번에]로 찍은 사진 경로들
  #[serde(default)]
  pub photos: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ShareRequest {
  pub text: String,
  pub paths: Vec<String>,
}
