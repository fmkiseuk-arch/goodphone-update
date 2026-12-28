//! 일의 종류(2단계 약속 1-2).

/// 한 일의 종류. 글은 약속 1-2의 값 그대로예요.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Sell,
    CustomerOut,
    CustomerBack,
    Send,
    Receive,
    ReceiveOther,
    TakeOver,
    Revive,
    DefectOn,
    DefectOff,
    CancelSend,
    Return,
    Lost,
    CancelOut,
    FixPlace,
}

impl Kind {
    /// 모든 종류(약속 1-2의 차례).
    pub const ALL: [Kind; 15] = [
        Kind::Sell,
        Kind::CustomerOut,
        Kind::CustomerBack,
        Kind::Send,
        Kind::Receive,
        Kind::ReceiveOther,
        Kind::TakeOver,
        Kind::Revive,
        Kind::DefectOn,
        Kind::DefectOff,
        Kind::CancelSend,
        Kind::Return,
        Kind::Lost,
        Kind::CancelOut,
        Kind::FixPlace,
    ];

    /// 약속 1-2의 글을 종류로. 모르는 글(대소문자가 다른 것 포함)이면 `None`.
    pub fn parse(s: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.as_str() == s)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Sell => "sell",
            Kind::CustomerOut => "customer_out",
            Kind::CustomerBack => "customer_back",
            Kind::Send => "send",
            Kind::Receive => "receive",
            Kind::ReceiveOther => "receive_other",
            Kind::TakeOver => "take_over",
            Kind::Revive => "revive",
            Kind::DefectOn => "defect_on",
            Kind::DefectOff => "defect_off",
            Kind::CancelSend => "cancel_send",
            Kind::Return => "return",
            Kind::Lost => "lost",
            Kind::CancelOut => "cancel_out",
            Kind::FixPlace => "fix_place",
        }
    }

    /// 사유가 꼭 있어야 하는 일(설계 3-2): 수령 변경·이관·철회 재입고·보내기 취소·반품·분실·나감 취소·위치 고치기.
    pub fn needs_reason(self) -> bool {
        matches!(
            self,
            Kind::ReceiveOther
                | Kind::TakeOver
                | Kind::Revive
                | Kind::CancelSend
                | Kind::Return
                | Kind::Lost
                | Kind::CancelOut
                | Kind::FixPlace
        )
    }

    /// 앱(`POST /api/v1/actions`)에서 보낼 수 있는 일. 반품·분실·나감 취소·위치 고치기는 PC만 해요.
    pub fn from_app(self) -> bool {
        !matches!(
            self,
            Kind::Return | Kind::Lost | Kind::CancelOut | Kind::FixPlace
        )
    }
}
