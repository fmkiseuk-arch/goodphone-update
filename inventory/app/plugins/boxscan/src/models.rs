use serde::{Deserialize, Serialize};

/// 카메라가 읽은 바코드 하나. JSON 모양은 `goodphone-core::Read`와 같아요(raw, format, bbox).
pub use goodphone_core::Read;

// 결과를 받는 모델(Device, Phone, LiveScan, ImportedPhoto, PhotoImport)은 너그럽게 읽어요: 칸이 빠져 있으면 빈 값으로 채워요.
// 칸 하나가 빠졌다고(저장 공간이 없어 확인용 자료를 뺀 결과, 예전 판이 폰에 적어 둔 결과) 통째로 못 읽으면 찍은 목록을 잃어요.
// 새 칸을 더할 때도 이 규칙이면 예전 판이 적어 둔 결과를 그대로 읽어요. (칸의 종류를 바꾸는 것은 여전히 못 읽어요. 그건 하지 않아요.)

/// 찍은 폰 정보(시험 보고서용).
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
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

/// 0.0.14부터: 자기 라벨 글씨에서 정해진 이름. `key` = 라벨 열쇠(갤럭시 `SM-A175NZAA`, 아이폰 부품 번호 `MJRP4KH/A`). 부품 번호를 못 읽은 아이폰은 없어요.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Label {
  pub model: String,
  pub colour: String,
  pub capacity: String,
  pub key: Option<String>,
}

/// 찍는 화면 목록의 폰 한 대(사장님이 확인·고친 최종 목록).
/// `source`: "자동"(비춰서 읽음), "사진"(한꺼번에), "직접"(손으로 넣음), "고침"(읽은 번호를 고침)
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Phone {
  pub brand: String,
  pub number: String,
  pub source: String,
  pub original: Option<String>,
  pub raw: Option<String>,
  /// 그 번호가 읽힌 순간의 라벨 사진(읽힌 바코드에 음영을 그린 것). 없을 수도 있어요.
  pub photo: Option<String>,
  /// 0.0.13부터 모델 열쇠: 번호 바코드의 삼성 모델 코드(`SMA175AA`. 완성본부터 자가유통 박스의 짧은 모델 코드 `CTKSM`도). 없을 수도 있어요.
  pub code: Option<String>,
  /// 0.0.13부터 모델 열쇠: 같은 라벨의 상품 바코드(13자리, 표를 모아 정한 것). 정하지 못했으면 없어요.
  /// 완성본부터 옆 박스 것으로 드러난 상품 바코드(모델 코드와 어긋남)도 찍는 화면이 빼고 보내요.
  pub gtin: Option<String>,
  /// 0.0.13부터: 옆 박스와 헷갈려서 상품 바코드를 정하지 못함. 예전 결과에는 칸이 없어서 비어 있어요(화면이 예전 결과로 알아요).
  pub doubt: Option<bool>,
  /// 0.0.14부터: 자기 라벨 글씨에서 정해진 이름. 없으면 null(예전 결과도).
  pub label: Option<Label>,
  /// 0.0.14부터: 같은 열쇠(상품 바코드·모델 코드)의 라벨 이름을 옮기지 않을 박스(라벨이 다투거나, 의심 읽기가 있고 안 정해짐).
  /// 예전 결과에는 칸이 없어서 비어 있어요(null 그대로 화면에 가요: 화면이 이것으로 0.0.14 결과인지 알아요).
  pub label_doubt: Option<bool>,
  /// 0.0.14부터: 모델 코드가 색 하나를 정해요(결과 화면이 코드 열쇠 이름에 색상 칸을 보여요). 예전 결과는 비어 있어요.
  pub code_one_colour: Option<bool>,
  /// 0.1.0부터: 모델 코드만으로 앱 표에서 낸 이름 `{model, colour, capacity}`(이름 찾는 순서 ⑥ "모델 코드"). 없으면 null, 예전 결과도 비어 있어요.
  /// 그대로 날라요(화면이 읽어요).
  pub code_name: Option<serde_json::Value>,
  /// 완성본부터: 네모 코드(데이터매트릭스) 앞 3자의 모델 `{model, colour: "", capacity: ""}`(이름 찾는 순서 ⑦ "네모 코드": 모델만 알아요).
  /// 없으면 null, 예전 결과도 비어 있어요. 그대로 날라요(화면이 읽어요).
  pub matrix_name: Option<serde_json::Value>,
  /// 0.1.0부터: 번호를 꺼낸 바코드의 종류(`CODE_128`·`CODE_39`·`DATA_MATRIX` 등). 직접 넣기·고침과 예전 결과는 비어 있어요.
  pub format: Option<String>,
  /// 0.1.0부터: 자기 라벨의 갤럭시 색 줄이 자가유통용이에요(통신사를 미리 고르는 데만 써요). 예전 결과는 비어 있어요.
  pub self_dist: Option<bool>,
}

/// 찍기 열기. `test` = 0단계 시험 화면에서 열었어요(시험 줄·[화면 저장]을 보여요). 칸 이름은 코틀린 `LiveArgs`와 같아요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct LiveRequest {
  #[serde(default)]
  pub test: bool,
}

/// 찍는 화면 결과. `reads`의 `bbox`는 그 프레임(또는 사진) 기준이에요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct LiveScan {
  pub duration_ms: u64,
  pub scans_dir: String,
  pub device: Device,
  /// 읽은 바코드 원문(확인용). 저장 공간이 없어 결과를 파일로 못 건넨 큰 목록에서는 비어 있어요.
  pub reads: Vec<Read>,
  pub phones: Vec<Phone>,
  /// [한꺼번에]로 찍은 사진 경로들
  pub photos: Vec<String>,
  /// [완료]로 끝낸 결과가 아니라, 찍는 중에 임시로 적어 둔 목록을 되살린 것(찍는 화면이 닫히거나 앱이 꺼졌을 때)
  pub draft: bool,
  /// 이 결과를 화면에 띄웠다고 알려 줄 때 쓰는 이름(`ack_result`). 그때까지 폰에 결과 파일이 남아 있어요. 없으면 알릴 것이 없어요.
  /// (저장 공간이 없어 파일에 못 적은 목록은 앱이 들고 있고, 그 이름표가 와요.)
  pub ack: Option<String>,
  /// 찍는 화면이 닫히며 적어 둔 목록이 있었는데 읽지 못한 수(이때 `phones`는 비어 있어요). 화면이 알려 줘요. 보통은 0이에요.
  pub unreadable: u32,
  /// 저장 공간이 없어 결과를 파일로 못 건넨 큰 목록이라 확인용 자료(`reads`)를 뺐다는 표시. 모델 코드를 붙이지 못해요.
  pub slim: bool,
  /// 0.0.14부터: 열쇠(상품 바코드·모델 코드) → 이번 목록에서 그 열쇠로 옮길 라벨 이름 `{model, colour, capacity, label_key, sources}`.
  /// 결과 화면이 이것으로 같은 열쇠 박스의 이름을 다시 계산해요. 예전 결과에는 없어요.
  pub label_keys: Option<serde_json::Map<String, serde_json::Value>>,
  /// 0.0.14부터: 번호 → 라벨 글씨 보고서(확인용, 보내는 글에 넣어요). 덩치를 줄인 결과(`slim`)에서는 비어 있어요.
  pub labels: Option<serde_json::Value>,
  /// 0.0.14부터: 글씨 읽기 상태 `{state, reads, avg_ms, photo_reads, error}`.
  pub text: Option<serde_json::Value>,
}

/// 못 받은 결과 묻기. `resume` = 찍다가 앱이 꺼진 일을 이어 받아요(찍던 목록을 7일까지 꺼내요). 칸 이름은 코틀린 `PendingArgs`와 같아요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct PendingRequest {
  #[serde(default)]
  pub resume: bool,
}

/// 앱이 켜질 때 묻는 "결과 화면에 전해지지 못한 결과". `live` = 찍기, `import` = 사진에서 읽기. 없으면 비어 있어요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Pending {
  pub live: Option<LiveScan>,
  pub import: Option<PhotoImport>,
  /// 폰에 남아 있지만 모양이 안 맞아 읽지 못한 결과의 수(화면이 알려 줘요). 보통은 0이에요.
  pub unreadable: u32,
  /// 오래돼서 건너뛴 찍기 결과의 수(이어 받을 화면이 "불러오지 못했어요"라고 알려요). 보통은 0이에요.
  pub stale: u32,
  /// `unreadable` 가운데 찍기(`live`) 결과의 수. 이어 받을 화면은 이것만 봐요(사진에서 읽기 결과가 깨진 것과 섞지 않게).
  pub live_unreadable: u32,
}

impl Pending {
  /// 코틀린이 준 답(`{live, import, unreadable}`)에서 읽을 수 있는 것만 꺼내요. 한쪽의 모양이 안 맞아도 다른 쪽은 살려요:
  /// 통째로 실패하면 멀쩡한 목록까지 앱을 켤 때마다 숨겨져요. 못 읽은 것은 수만 세어 알려 줘요(파일은 폰에 그대로 있어요).
  /// 코틀린이 읽지 못해 건너뛴 파일의 수(`unreadable`)도 여기에 더해요.
  pub fn from_reply(reply: &serde_json::Value) -> Pending {
    fn part<T: serde::de::DeserializeOwned>(reply: &serde_json::Value, key: &str, unreadable: &mut u32) -> Option<T> {
      let value = reply.get(key).filter(|v| !v.is_null())?;
      match serde_json::from_value(value.clone()) {
        Ok(found) => Some(found),
        Err(_) => {
          *unreadable += 1;
          None
        }
      }
    }
    let mut unreadable = reply.get("unreadable").and_then(|v| v.as_u64()).map_or(0, |n| n.min(u64::from(u32::MAX)) as u32);
    let stale = reply.get("stale").and_then(|v| v.as_u64()).map_or(0, |n| n.min(u64::from(u32::MAX)) as u32);
    let live_unreadable = reply.get("live_unreadable").and_then(|v| v.as_u64()).map_or(0, |n| n.min(u64::from(u32::MAX)) as u32);
    let before = unreadable;
    let live = part(reply, "live", &mut unreadable);
    let live_unreadable = live_unreadable.saturating_add(unreadable - before); // 찍기 결과의 모양이 안 맞은 것도 찍기 쪽에 세요
    let import = part(reply, "import", &mut unreadable);
    Pending { live, import, unreadable, stale, live_unreadable }
  }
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
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct ImportedPhoto {
  pub path: String,
  pub width: u32,
  pub height: u32,
  pub decode_ms: u64,
  pub found: u32,
  /// 시험용: 실제로 한 읽기들("그대로", "곧게", "2배"…)과 잰 기울기(도)
  pub steps: Vec<String>,
  pub skew: f32,
  /// 열지 못한 사진(너무 크거나 사진이 아님). 이때 `path`는 비어 있어요.
  pub failed: bool,
  pub reads: Vec<Read>,
}

/// 사진 파일에서 읽기 결과(카톡 공유·사진첩에서 고른 사진들). 고르지 않고 닫으면 `photos`가 비어 있어요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct PhotoImport {
  pub duration_ms: u64,
  pub scans_dir: String,
  pub device: Device,
  pub photos: Vec<ImportedPhoto>,
  pub phones: Vec<Phone>,
  /// 이 결과를 화면에 띄웠다고 알려 줄 때 쓰는 이름(`ack_result`)
  pub ack: Option<String>,
  /// 저장 공간이 없어 결과를 파일로 못 건넨 큰 결과라 사진마다의 확인용 자료(`reads`)를 뺐다는 표시
  pub slim: bool,
  /// 0.0.14부터: 찍는 화면 결과(`LiveScan`)와 같은 라벨 칸
  pub label_keys: Option<serde_json::Map<String, serde_json::Value>>,
  pub labels: Option<serde_json::Value>,
  pub text: Option<serde_json::Value>,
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

/// [붙여넣기]를 누른 때 복사돼 있던 글(40,000자까지). 글이 아니거나 못 읽었으면 비어 있어요. [공유]로 받은 글도 이 모양이에요.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Clipboard {
  #[serde(default)]
  pub text: String,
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

/// 모델 이름표 한 줄: 열쇠(상품 바코드 13자리, 갤럭시 모델 코드 `SM…`) → 사장님이 붙인 모델·색상·용량.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct ModelEntry {
  pub key: String,
  pub model: String,
  pub colour: String,
  pub capacity: String,
}

/// 이름표 명령의 답: 이름 목록(넣은 순서), 못 읽는 줄을 옆에 두고 고쳤는지(`bad`), 파일을 못 읽어 고치기가 막혔는지(`locked`),
/// 보내기 글(`text`), 넣기에서 센 수(새로·바뀜·그대로·못 읽은 줄·이미 다른 이름이 있어 그대로 둔 열쇠),
/// 0.0.14부터 라벨에서 배운 이름 수(`learned`, 이름표 목록에는 섞이지 않아요).
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Models {
  pub entries: Vec<ModelEntry>,
  pub bad: bool,
  pub locked: bool,
  pub text: String,
  pub added: u32,
  pub changed: u32,
  pub same: u32,
  pub skipped: u32,
  pub conflicts: u32,
  pub learned: u32,
}

/// 이름 붙이기·고치기. 모델이 빈칸이면 그 열쇠를 지워요. 칸 이름은 코틀린 `ModelArgs`와 같아요.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ModelRequest {
  pub key: String,
  pub model: String,
  pub colour: String,
  pub capacity: String,
}

/// 이름표 글 넣기. `replace` = 이미 다른 이름이 있는 열쇠도 넣은 이름으로 바꿔요([넣은 이름으로 바꾸기]).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportModelsRequest {
  pub text: String,
  pub replace: bool,
}

/// 최근 앱 목록 화면 가리기 켜기/끄기(관리자 [설정] ⑩). 칸 이름은 코틀린 `HideRecentsArgs`와 같아요.
#[derive(Debug, Clone, Serialize)]
pub struct HideRecentsRequest {
  pub on: bool,
}
