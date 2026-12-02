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
  /// 그 번호가 읽힌 순간의 라벨 사진(읽힌 바코드에 음영을 그린 것). 없을 수도 있어요.
  #[serde(default)]
  pub photo: Option<String>,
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
  /// [완료]로 끝낸 결과가 아니라, 찍는 중에 임시로 적어 둔 목록을 되살린 것(찍는 화면이 닫히거나 앱이 꺼졌을 때)
  #[serde(default)]
  pub draft: bool,
  /// 이 결과를 화면에 띄웠다고 알려 줄 때 쓰는 이름(`ack_result`). 그때까지 폰에 결과 파일이 남아 있어요. 없으면 알릴 것이 없어요.
  #[serde(default)]
  pub ack: Option<String>,
}

/// 앱이 켜질 때 묻는 "결과 화면에 전해지지 못한 결과". `live` = 찍기, `import` = 사진에서 읽기. 없으면 비어 있어요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Pending {
  #[serde(default)]
  pub live: Option<LiveScan>,
  #[serde(default)]
  pub import: Option<PhotoImport>,
}

/// 결과를 화면에 띄웠다는 표시. `token` = 결과에 붙어 온 `ack`.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AckRequest {
  pub token: String,
}

/// 그 결과 파일을 지웠는지.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Acked {
  #[serde(default)]
  pub removed: bool,
}

/// 사진 파일에서 읽기: 사진 한 장. `found` = 그 사진에서 읽은 폰 번호 수(이미 목록에 있던 것 포함).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportedPhoto {
  pub path: String,
  pub width: u32,
  pub height: u32,
  pub decode_ms: u64,
  #[serde(default)]
  pub found: u32,
  /// 시험용: 실제로 한 읽기들("그대로", "곧게", "2배"…)과 잰 기울기(도)
  #[serde(default)]
  pub steps: Vec<String>,
  #[serde(default)]
  pub skew: f32,
  /// 열지 못한 사진(너무 크거나 사진이 아님). 이때 `path`는 비어 있어요.
  #[serde(default)]
  pub failed: bool,
  pub reads: Vec<Read>,
}

/// 사진 파일에서 읽기 결과(카톡 공유·사진첩에서 고른 사진들). 고르지 않고 닫으면 `photos`가 비어 있어요.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PhotoImport {
  pub duration_ms: u64,
  pub scans_dir: String,
  pub device: Device,
  #[serde(default)]
  pub photos: Vec<ImportedPhoto>,
  #[serde(default)]
  pub phones: Vec<Phone>,
  /// 이 결과를 화면에 띄웠다고 알려 줄 때 쓰는 이름(`ack_result`)
  #[serde(default)]
  pub ack: Option<String>,
}

/// 보내기. `title` = 보낼 곳 고르는 창의 제목, `copy` = 글을 복사도 해 둘지(카톡은 사진을 보낼 때 글을 빼기도 해요).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ShareRequest {
  pub text: String,
  pub paths: Vec<String>,
  #[serde(default)]
  pub title: String,
  #[serde(default)]
  pub copy: bool,
}

/// 보내기 결과: 실제로 실어 보낸 파일 수(없는 파일은 빼요).
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Shared {
  #[serde(default)]
  pub files: u32,
}

/// 결과 화면에 보여 줄 작은 그림 요청. 앱이 만든 사진 폴더 안의 파일만 돼요. `side` = 긴 변이 이 픽셀쯤 되게.
/// 칸 이름은 코틀린(`ThumbArgs`)·화면(JS)과 똑같이 한 낱말로 둬요: 이름을 바꾸는 규칙(camelCase)에 기대면 한쪽만 바뀌어도 조용히 어긋나요.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ThumbRequest {
  pub path: String,
  pub side: u32,
}

/// 작은 그림(JPEG data URL)과 그 크기.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Thumb {
  pub data: String,
  #[serde(default)]
  pub width: u32,
  #[serde(default)]
  pub height: u32,
}
