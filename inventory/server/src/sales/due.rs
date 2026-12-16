//! 받을 때(약속 0-3): 매일 KST 09:15에 한 번(성공이든 실패든 그날 자동은 한 번), 되살린 뒤 성공 판의 파일이
//! 없으면 시각 상관없이 바로(60분에 한 번까지). 판단은 순수 함수 `due`이고, 사실은 `due_in`이 모아요.

pub use super::fetch::Why;
use super::store;
use crate::error::ApiError;
use crate::limits::{SALES_AT_KST_MIN, SALES_MISSING_GAP_MS};
use crate::St;

/// 받을 때인지 볼 사실.
#[derive(Clone, Debug)]
pub struct DueIn {
    pub now_ms: i64,
    /// 제로노트 주소가 있음.
    pub source_set: bool,
    /// 받는 중.
    pub running: bool,
    /// 쓰기 멈춤(복구 모드·디스크 부족 따위).
    pub write_stop: bool,
    /// 오늘(KST) `why = 'daily'`로 시작했고 서버가 꺼져 멈춘 것이 아닌 받기가 있음.
    pub daily_started_today: bool,
    /// 성공 판이 있는데 그 파일이 없음(되살린 뒤).
    pub latest_file_missing: bool,
    /// `why = 'missing'` 받기의 마지막 시작.
    pub last_missing_start: Option<i64>,
}

/// KST 그날의 분(0~1439).
fn kst_minute(ms: i64) -> i64 {
    (ms + 9 * 3_600_000).rem_euclid(86_400_000) / 60_000
}

/// 받을 때면 그 까닭(약속 0-3).
pub fn due(x: &DueIn) -> Option<Why> {
    if !x.source_set || x.running || x.write_stop {
        return None;
    }
    if x.latest_file_missing
        && x.last_missing_start
            .is_none_or(|t| x.now_ms - t >= SALES_MISSING_GAP_MS)
    {
        return Some(Why::Missing);
    }
    if kst_minute(x.now_ms) < SALES_AT_KST_MIN || x.daily_started_today {
        return None;
    }
    Some(Why::Daily)
}

/// 사실을 모아요(막는 일 자리에서). DB를 못 읽으면 `None`(이번 `tick`은 건너요).
pub fn due_in(st: &St, now_ms: i64) -> Option<DueIn> {
    let running = st
        .sales
        .running
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .is_some();
    let today = crate::clock::kst_date(now_ms);
    let (base, (daily, missing), latest) = st
        .db
        .read_sync(move |c| {
            Ok((
                store::source_get(c)?,
                store::due_facts(c, &today)?,
                store::latest_ok(c)?,
            ))
        })
        .map_err(|_: ApiError| ())
        .ok()?;
    let latest_file_missing =
        latest.is_some_and(|id| !store::snap_path(&st.cfg.data_dir, id).exists());
    Some(DueIn {
        now_ms,
        source_set: !base.is_empty(),
        running,
        write_stop: st.mode.write_stop().is_some(),
        daily_started_today: daily,
        latest_file_missing,
        last_missing_start: missing,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2025-12-16 00:00 KST.
    const DAY0: i64 = 1_765_810_800_000;
    const MIN: i64 = 60_000;

    fn at(h: i64, m: i64) -> DueIn {
        DueIn {
            now_ms: DAY0 + (h * 60 + m) * MIN,
            source_set: true,
            running: false,
            write_stop: false,
            daily_started_today: false,
            latest_file_missing: false,
            last_missing_start: None,
        }
    }

    #[test]
    fn daily_at_915_once_a_day() {
        assert_eq!(due(&at(9, 14)), None);
        assert_eq!(due(&at(9, 15)), Some(Why::Daily));
        assert_eq!(
            due(&at(22, 0)),
            Some(Why::Daily),
            "서버가 늦게 켜져도 그날 받아요"
        );
        assert_eq!(due(&at(23, 59)), Some(Why::Daily));
        assert_eq!(due(&at(0, 0)), None);
        // 오늘 자동 받기를 시작했으면(성공이든 실패든) 그날은 다시 안 해요. 서버가 꺼져 멈춘 것(restarted)은
        // `daily_started_today`에 들지 않아 다시 받아요.
        for (h, m) in [(9, 16), (11, 0), (20, 0)] {
            let x = DueIn {
                daily_started_today: true,
                ..at(h, m)
            };
            assert_eq!(due(&x), None, "{h}:{m}");
        }
    }

    #[test]
    fn no_source_running_or_write_stop_means_no() {
        let base = at(10, 0);
        for x in [
            DueIn {
                source_set: false,
                ..at(10, 0)
            },
            DueIn {
                running: true,
                ..at(10, 0)
            },
            DueIn {
                write_stop: true,
                ..at(10, 0)
            },
        ] {
            assert_eq!(due(&x), None);
            let missing = DueIn {
                latest_file_missing: true,
                ..x
            };
            assert_eq!(
                due(&missing),
                None,
                "파일이 없어도 받을 수 없을 때는 안 받아요"
            );
        }
        assert_eq!(due(&base), Some(Why::Daily));
    }

    #[test]
    fn due_restored_file_missing() {
        let x = DueIn {
            daily_started_today: true,
            latest_file_missing: true,
            ..at(3, 0)
        };
        assert_eq!(due(&x), Some(Why::Missing), "시각 상관없이 바로");
        let gap = |mins: i64| DueIn {
            last_missing_start: Some(x.now_ms - mins * MIN),
            ..x
        };
        assert_eq!(due(&gap(30)), None, "60분에 한 번까지");
        assert_eq!(due(&gap(59)), None);
        assert_eq!(due(&gap(60)), Some(Why::Missing));
        assert_eq!(due(&gap(61)), Some(Why::Missing));
    }
}
