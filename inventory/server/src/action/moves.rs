//! 이동(설계 6장 · 2단계 약속 1-5·1-7·2-4).

use crate::work;
use rusqlite::Connection;

/// 이동의 폰클 이름(약속 1-5): 보낸 곳이 본점이면 `출고`, 받을 곳이 본점이면 `회수`(아직 남은 폰이 있으면
/// `회수대기`), 그 밖에는 `이동`이에요. 본점은 쓰는 위치 가운데 순서가 가장 앞인 곳이에요(`work::head_office`).
pub fn phoneclick(
    conn: &Connection,
    from: i64,
    to: i64,
    open: bool,
) -> rusqlite::Result<&'static str> {
    let head = work::head_office(conn)?.map(|(id, _)| id);
    Ok(if head == Some(from) {
        "출고"
    } else if head == Some(to) {
        if open {
            "회수대기"
        } else {
            "회수"
        }
    } else {
        "이동"
    })
}
