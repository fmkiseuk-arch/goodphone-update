//! API 실패 하나의 모양(약속 0-3)과 실패 코드 표(약속 1-10 전부).

use serde_json::{Map, Value};

/// 실패 코드(약속 1-10). HTTP 상태와 기본 글은 [`ApiError::of`]가 정해요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    BadRequest,
    BadNumber,
    BadCarrier,
    PhotoBad,
    PinTooShort,
    Unauthorized,
    BadCredentials,
    Forbidden,
    NeedPerson,
    AppTooOld,
    BadOrigin,
    DupName,
    NoPin,
    WeakAdminPin,
    DeviceOwned,
    DeviceRejected,
    OwnBatch,
    NotFound,
    MethodNotAllowed,
    NotWorking,
    PlaceUnmapped,
    BatchBlocked,
    ActionBlocked,
    BadState,
    ConfirmBlocked,
    Duplicate,
    KeyBound,
    CodeDiffers,
    Changed,
    NumberAlive,
    PhotoNotWanted,
    TooLarge,
    LoginLocked,
    Internal,
    AttendanceDown,
    NotActive,
    Moving,
    ClockWrong,
    DiskLow,
    Busy,
    SalesOff,
    SalesNoData,
    SalesDetailDown,
    BadAdminValue,
    SlipBad,
    SlipDup,
    SlipKeyMissing,
    SeqUsedUp,
    LedgerNotSet,
    FormsNoKit,
    FormsKitBad,
    FormsStale,
    FormsNoForm,
    NoticeNoKit,
    NoticeKitBad,
    PkFile,
    PkChoices,
    PkPlanChanged,
    PkNothing,
    PkImportUsed,
    PriceConfChanged,
    PriceFile,
    PriceNoTabs,
    PriceNoTable,
}

impl Code {
    /// (`code` 글, HTTP 상태, 기본 글). `{…}`가 든 글은 쓰는 곳에서 `.msg(…)`로 채워요.
    fn row(self) -> (&'static str, u16, &'static str) {
        match self {
            Code::BadRequest => ("bad_request", 400, "보낸 내용이 맞지 않아요"),
            Code::BadNumber => ("bad_number", 400, "번호 규칙에 안 맞는 번호가 있어요"),
            Code::BadCarrier => ("bad_carrier", 400, "통신사를 골라 주세요"),
            Code::PhotoBad => ("photo_bad", 400, "사진 파일이 맞지 않아요"),
            Code::PinTooShort => (
                "pin_too_short",
                400,
                "출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요",
            ),
            Code::Unauthorized => ("unauthorized", 401, "다시 로그인해 주세요"),
            Code::BadCredentials => (
                "bad_credentials",
                401,
                "이름이나 비밀번호가 맞지 않아요",
            ),
            Code::Forbidden => ("forbidden", 403, "이 로그인으로는 할 수 없는 일이에요"),
            Code::NeedPerson => ("need_person", 403, "이름과 비밀번호를 넣어 주세요"),
            Code::AppTooOld => ("app_too_old", 403, "앱을 업데이트해 주세요"),
            Code::BadOrigin => ("bad_origin", 403, "이 주소에서는 할 수 없어요"),
            Code::DupName => (
                "dup_name",
                403,
                "같은 이름이 둘 있어요. 사장님께 말해 주세요",
            ),
            // 쓰는 곳은 입구가 준 글을 그대로 넣어요. 기본 글은 입구가 주는 설계 4-2의 문장이에요.
            Code::NoPin => (
                "no_pin",
                403,
                "아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).",
            ),
            Code::WeakAdminPin => (
                "weak_admin_pin",
                403,
                "관리자 비밀번호가 너무 쉬워요. 출퇴근 시트 [설정] 탭의 관리자PIN을 6자리 이상으로 바꿔 주세요",
            ),
            Code::DeviceOwned => (
                "device_owned",
                403,
                "이 폰은 {이름} 님 폰으로 등록돼 있어요. 이름이나 폰 주인이 바뀌었으면 관리자에게 PC [설정]에서 이 폰을 [해제]해 달라고 하고, 같이 쓰는 폰이면 '공용 폰'으로 바꿔 달라고 해 주세요",
            ),
            Code::DeviceRejected => (
                "device_rejected",
                403,
                "관리자가 이 기기를 거절했어요. 관리자에게 말해 주세요",
            ),
            Code::OwnBatch => (
                "own_batch",
                403,
                "내가 등록한 묶음은 내가 확인할 수 없어요",
            ),
            Code::NotFound => ("not_found", 404, "찾을 수 없어요"),
            Code::MethodNotAllowed => ("method_not_allowed", 405, "쓸 수 없는 방법이에요"),
            Code::NotWorking => ("not_working", 409, "출근부터 찍어 주세요"),
            Code::PlaceUnmapped => (
                "place_unmapped",
                409,
                "출퇴근 매장 '{매장}'이 재고 위치와 이어지지 않았어요",
            ),
            Code::BatchBlocked => (
                "batch_blocked",
                409,
                "이미 재고에 있는 번호가 {n}개 있어요. 빼고 다시 등록해 주세요.",
            ),
            Code::ActionBlocked => (
                "action_blocked",
                409,
                "안 되는 폰이 {n}대 있어요. 빼고 다시 해 주세요.",
            ),
            Code::BadState => ("bad_state", 409, "지금 상태에서는 할 수 없어요"),
            Code::ConfirmBlocked => ("confirm_blocked", 409, "아직 확인할 수 없어요"),
            Code::Duplicate => ("duplicate", 409, "이미 있는 이름이에요"),
            Code::KeyBound => (
                "key_bound",
                409,
                "이 바코드는 이미 다른 모델에 붙어 있어요",
            ),
            Code::CodeDiffers => (
                "code_differs",
                409,
                "고른 모델이 상자에 적힌 기종과 달라요",
            ),
            Code::Changed => (
                "changed",
                409,
                "그사이 다른 사람이 바꿨어요. 다시 열어서 봐 주세요",
            ),
            Code::NumberAlive => ("number_alive", 409, "그 번호가 다른 곳에 살아 있어요"),
            Code::PhotoNotWanted => ("photo_not_wanted", 409, "기다리는 사진이 아니에요"),
            Code::TooLarge => ("too_large", 413, "너무 커요"),
            Code::LoginLocked => (
                "login_locked",
                429,
                "여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요",
            ),
            Code::Internal => (
                "internal",
                500,
                "서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요",
            ),
            Code::AttendanceDown => (
                "attendance_down",
                503,
                "출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요",
            ),
            Code::NotActive => (
                "not_active",
                503,
                "이 PC는 더 이상 재고 서버가 아니에요",
            ),
            Code::Moving => (
                "moving",
                503,
                "서버를 옮기는 중이에요. 잠시 뒤 다시 해 주세요",
            ),
            Code::ClockWrong => ("clock_wrong", 503, "서버 시계가 틀려요"),
            Code::DiskLow => (
                "disk_low",
                503,
                "서버 디스크가 모자라요. 사진은 나중에 다시 보내요",
            ),
            Code::Busy => ("busy", 503, "잠깐 뒤 다시 해 주세요"),
            Code::SalesOff => (
                "sales_off",
                409,
                "제로노트 주소가 비어 있어요. [자료]에서 주소를 넣어 주세요",
            ),
            Code::SalesNoData => (
                "sales_no_data",
                404,
                "아직 받은 판매 자료가 없어요. 잠시 뒤 다시 해 주세요",
            ),
            Code::SalesDetailDown => (
                "sales_detail_down",
                503,
                "상세를 지금 받을 수 없어요. 잠시 뒤 다시 해 주세요",
            ),
            Code::BadAdminValue => ("bad_admin_value", 400, "관리 값 모양이 맞지 않아요"),
            Code::SlipBad => ("slip_bad", 400, "접수 내용을 확인해 주세요"),
            Code::SlipDup => (
                "slip_dup",
                409,
                "이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요",
            ),
            Code::SlipKeyMissing => (
                "slip_key_missing",
                503,
                "접수 열쇠가 없어요. 관리자에게 알려 주세요",
            ),
            // 그날은 다시 보내도 안 되니 '받았는지 모름(5xx)'이 아니라 받지 않았다고 분명히 답해요(전체 점검 2차 MDOCSB-2).
            Code::SeqUsedUp => (
                "seq_used_up",
                409,
                "오늘 접수번호를 다 썼어요. 관리자에게 알려 주세요",
            ),
            Code::LedgerNotSet => ("ledger_not_set", 409, "판매 장부가 아직 연결되지 않았어요"),
            Code::FormsNoKit => (
                "forms_no_kit",
                404,
                "서식지 위치표가 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요",
            ),
            Code::FormsKitBad => ("forms_kit_bad", 400, "위치표 파일을 확인해 주세요"),
            Code::FormsStale => (
                "forms_stale",
                409,
                "위치표가 새 판으로 바뀌었어요. 화면을 다시 열어 주세요",
            ),
            Code::FormsNoForm => (
                "forms_no_form",
                404,
                "이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요",
            ),
            Code::NoticeNoKit => (
                "notice_no_kit",
                404,
                "안내장 문구 파일이 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요",
            ),
            Code::NoticeKitBad => ("notice_kit_bad", 400, "안내장 문구 파일을 확인해 주세요"),
            Code::PkFile => (
                "pk_file",
                400,
                "폰클 [엑셀다운로드] 파일을 확인해 주세요",
            ),
            Code::PkChoices => ("choices", 400, "위치 고르기를 확인해 주세요"),
            Code::PkPlanChanged => (
                "pk_plan_changed",
                409,
                "그사이 바뀐 것이 있어요. 미리 보기를 다시 받아 주세요",
            ),
            Code::PkNothing => ("pk_nothing", 400, "들여올 폰이 없어요"),
            Code::PkImportUsed => (
                "pk_import_used",
                409,
                "이미 쓴 폰이 있어서 되돌릴 수 없어요",
            ),
            Code::PriceConfChanged => (
                "price_conf_changed",
                409,
                "그사이 다른 관리자가 단가표 설정을 바꿨어요. 다시 열어 주세요",
            ),
            Code::PriceFile => ("price_file", 400, "단가표 엑셀 파일을 확인해 주세요"),
            Code::PriceNoTabs => (
                "price_no_tabs",
                400,
                "시세표 서울·충청·세종 탭을 찾지 못했어요",
            ),
            Code::PriceNoTable => (
                "price_no_table",
                404,
                "단가표가 아직 없어요. 관리자가 [자료] → [단가표]에서 올려 주세요",
            ),
        }
    }
}

/// 파일 검사 실패의 `field`(받은 파일의 열쇠라 길 수 있어요)를 글자 60자까지만 두고 넘으면 `…`를 붙여요.
pub(crate) fn clip_field(field: &str) -> String {
    const MAX: usize = 60;
    match field.char_indices().nth(MAX) {
        Some((i, _)) => format!("{}…", &field[..i]),
        None => field.to_string(),
    }
}

/// API 실패: HTTP 상태 + `{"error":{"code","message",…extra}}`(약속 0-3).
#[derive(Clone, Debug)]
pub struct ApiError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
    /// 코드마다 더 주는 칸(`field`·`units`·`retry_after_s` 등).
    pub extra: Map<String, Value>,
    /// 로그에만 남기는 서버 안의 까닭(DB 오류면 `sqlite:<코드 이름>:<확장 코드>`). 답에는 넣지 않고, SQL 글·값도
    /// 넣지 않아요. `Db`가 이것이 있는 실패를 로그에 남겨요.
    pub cause: Option<String>,
}

impl ApiError {
    /// 그 코드의 상태와 기본 글로 만들어요.
    pub fn of(code: Code) -> ApiError {
        let (code, status, message) = code.row();
        ApiError {
            status,
            code,
            message: message.to_string(),
            extra: Map::new(),
            cause: None,
        }
    }

    /// 화면에 띄울 글을 바꿔요.
    pub fn msg(mut self, message: impl Into<String>) -> ApiError {
        self.message = message.into();
        self
    }

    /// 어느 칸이 틀렸는지(`field`).
    pub fn field(self, field: &str) -> ApiError {
        self.with("field", Value::from(field))
    }

    /// 코드마다 더 주는 칸 하나.
    pub fn with(mut self, key: &str, v: Value) -> ApiError {
        self.extra.insert(key.to_string(), v);
        self
    }

    /// 몇 초 뒤에 다시 해 볼 수 있는지(`retry_after_s`).
    pub fn retry_after(self, secs: u64) -> ApiError {
        self.with("retry_after_s", Value::from(secs))
    }

    /// 응답 본문. `code`·`message`는 `extra`의 같은 이름 칸보다 앞서요.
    pub fn body(&self) -> Value {
        let mut error = self.extra.clone();
        error.insert("code".to_string(), Value::from(self.code));
        error.insert("message".to_string(), Value::from(self.message.as_str()));
        let mut body = Map::new();
        body.insert("error".to_string(), Value::Object(error));
        Value::Object(body)
    }
}

/// DB 오류는 서버 자신의 오류(`internal`)예요. SQL 글과 값은 답에 넣지 않고, 로그에 남길 SQLite 코드만
/// `cause`에 들어요.
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> ApiError {
        let mut out = ApiError::of(Code::Internal);
        out.cause = Some(sqlite_cause(&e));
        out
    }
}

/// 로그에 남길 DB 오류의 까닭: SQLite가 낸 오류면 `sqlite:<코드 이름>:<확장 코드>`(예:
/// `sqlite:ConstraintViolation:1811`), 그 밖이면 `rusqlite:<오류 종류>`예요. SQLite가 붙인 글·SQL 글·값은 넣지
/// 않아요(종류 이름은 `Debug` 글의 앞 낱말만 써요).
fn sqlite_cause(e: &rusqlite::Error) -> String {
    match e {
        rusqlite::Error::SqliteFailure(f, _) | rusqlite::Error::SqlInputError { error: f, .. } => {
            format!("sqlite:{:?}:{}", f.code, f.extended_code)
        }
        other => {
            let kind: String = format!("{other:?}")
                .chars()
                .take_while(char::is_ascii_alphanumeric)
                .collect();
            format!("rusqlite:{kind}")
        }
    }
}
