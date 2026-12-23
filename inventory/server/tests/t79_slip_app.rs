//! 판매 ② 계획 A Task 6: 접수 만들기·첫 장부 넣기·앱 주소(약속 1-1 · 1-2 · 2장). 손님·장부 값은 모두 지어낸
//! 것이에요(`홍시험`, `010-0000-0000`, `900101-1000000`).

use goodphone_server::door::fake::FakeMode;
use goodphone_server::slip::row::COLS;
use goodphone_server::slip::{lock, names};
use goodphone_server::testkit::{self, seed, Resp, TestServer, T0};
use goodphone_server::work;
use rusqlite::params;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const KIM: (&str, &str) = ("김시험", "0420");
const LEE: (&str, &str) = ("이시험", "1357");
const PARK: (&str, &str) = ("박시험", "735190");
const DAY_MS: i64 = 86_400_000;

/// 가짜 장부 머리글: 1번 칸 순번, 2번 칸 줄 번호(B칸), 그 뒤로 약속 1-3의 칸 모두.
fn heads() -> Vec<&'static str> {
    let mut h = vec!["순번", "줄"];
    h.extend(COLS);
    h
}

/// 장부 연결 · 대리점 `SK|AB` · 매장 이름표(창동 → 창동점, 다산 → 다산점) · 명단 사본(시험 사람과 겹친 이름 포함).
fn server() -> TestServer {
    let ts = TestServer::start();
    ts.door.set_ledger(&heads(), &[]);
    let cd = seed::place_id(&ts, "창동");
    let ds = seed::place_id(&ts, "다산");
    let roster = json!({
        "at": T0,
        "staff": [
            {"name": "김시험", "home_store": "다산", "test": false, "gen": "g1", "dup": false},
            {"name": "이시험", "home_store": "창동", "test": false, "gen": "g2", "dup": false},
            {"name": "테스트", "home_store": "다산", "test": true, "gen": "g3", "dup": false},
            {"name": "쌍둥이", "home_store": "창동", "test": false, "gen": null, "dup": true},
            {"name": "소속없음", "home_store": null, "test": false, "gen": "g4", "dup": false}
        ],
        "stores": ["다산", "창동"]
    });
    ts.write(|tx| {
        names::put_kind(tx, "agency", &[("SK|AB".into(), "AB".into())], T0)?;
        names::put_kind(
            tx,
            "store",
            &[
                (cd.to_string(), "창동점".into()),
                (ds.to_string(), "다산점".into()),
            ],
            T0,
        )?;
        tx.execute(
            "INSERT INTO local_kv(key, value, updated_at) VALUES ('roster', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![roster.to_string(), T0],
        )
    })
    .unwrap();
    ts
}

/// 검사 정답 파일의 바른 몸(새 `req`, 일련번호만 바꿔요).
fn body(serial: &str) -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = all["base"].clone();
    b["req"] = json!(goodphone_server::ids::new_uuid_v4());
    b["deal"]["serial"] = json!(serial);
    b
}

/// 출근을 찍고 로그인한 직원의 열쇠.
fn staff(ts: &TestServer, who: (&str, &str), store: &str) -> String {
    ts.work_today(who.0, store);
    ts.login(who.0, who.1)
}

fn post(ts: &TestServer, tok: &str, b: &Value) -> Resp {
    ts.http().with_token(tok).post("/api/v1/slips", b)
}

fn get(ts: &TestServer, tok: &str, path: &str) -> Resp {
    ts.http().with_token(tok).get(path)
}

fn ok(r: &Resp) -> Value {
    assert_eq!(r.status, 200, "{} {}", r.code(), r.json());
    r.json()
}

fn slip_count(ts: &TestServer) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM slips", [], |r| r.get(0))
            .unwrap()
    })
}

fn as_of(ts: &TestServer, place: &str, seller: &str) -> Value {
    json!({"place_id": seed::place_id(ts, place), "seller": seller})
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

/// 조건이 될 때까지 길어야 `limit` 기다려요(뒤에서 도는 장부 넣기).
fn wait_until(limit: Duration, f: impl Fn() -> bool) -> bool {
    let until = Instant::now() + limit;
    while Instant::now() < until {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

#[test]
fn staff_slip_goes_to_ledger() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let v = ok(&post(&ts, &tok, &body("1234567")));
    let s = &v["slip"];
    assert_eq!(s["ledger"]["state"], "sent");
    assert!(s["ledger"]["row"].as_i64().unwrap() >= 2);
    assert_eq!(s["ledger"]["err"], Value::Null);
    assert_eq!(s["store"], "창동");
    assert_eq!(s["seller"], "김시험");
    assert_eq!(s["by"], "김시험");
    assert_eq!(s["goods"], "SK 이동 · 갤럭시 S25 256GB");
    assert_eq!(s["serial"], "1234567");
    assert_eq!(s["dup_of"], Value::Null);
    let no = s["no"].as_str().unwrap().to_string();
    assert_eq!(no, "261204-0001");
    let rows = ts.door.ledger_rows();
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row["고객명"], "홍시험");
    assert_eq!(row["매장"], "창동점");
    assert_eq!(row["판매자"], "김시험");
    assert_eq!(row["판매일자"]["date"], "2026-12-04");
    let rid: String = ts.read(|c| {
        c.query_row("SELECT rid FROM slips WHERE no = ?1", [&no], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(row["줄"], json!(rid));
}

/// 사장님 결정(2026-12-19, 2번): 판매사 앱 · PC 모두 손님 값을 가리지 않고 그대로 보여 줘요. DB에는 여전히
/// 잠근 것(`secret`)만 있고, 보여 줄 때 열쇠로 열어요.
/// 전체 점검 SLIP-5: 구분이 개인인데 주민번호로는 미성년자면 막지 않고 경고 한 줄을 남겨요(개통실 목록의
/// '경고 있는 것'으로 올라와요). 어른이거나 구분이 미성년자면 그 줄이 없어요.
#[test]
fn minor_as_adult_warns() {
    const LINE: &str = "주민번호로는 미성년자인데 구분이 개인이에요";
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let has = |s: &Value| {
        s["warn"]
            .as_array()
            .unwrap()
            .iter()
            .any(|w| w.as_str() == Some(LINE))
    };
    // 시험 시계는 2026-12-04: 2010-05-05생은 만 16세예요(지어낸 번호).
    let mut b = body("1234501");
    b["cust"]["rrn"] = json!("100505-3000000");
    let s = ok(&post(&ts, &tok, &b))["slip"].clone();
    assert!(has(&s), "{}", s["warn"]);
    // 상세에도 같은 줄이 있어요.
    let no = s["no"].as_str().unwrap();
    let d = ok(&get(&ts, &tok, &format!("/api/v1/slips/{no}")))["slip"].clone();
    assert!(has(&d), "{}", d["warn"]);
    // 어른은 그 줄이 없어요.
    let s = ok(&post(&ts, &tok, &body("1234502")))["slip"].clone();
    assert!(!has(&s), "{}", s["warn"]);
    // 구분을 미성년자로 고르고 법정대리인을 적었으면 그 줄이 없어요.
    let mut b = body("1234503");
    b["cust"]["kind"] = json!("미성년자");
    b["cust"]["rrn"] = json!("100505-3000000");
    b["cust"]["agent"] = json!("홍부모");
    b["cust"]["agent_rel"] = json!("부");
    b["cust"]["agent_phone"] = json!("010-0000-0001");
    b["cust"]["agent_rrn"] = json!("800101-1000000");
    let s = ok(&post(&ts, &tok, &b))["slip"].clone();
    assert!(!has(&s), "{}", s["warn"]);
    assert_eq!(slip_count(&ts), 3);
}

#[test]
fn answer_is_open() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let v = ok(&post(&ts, &tok, &body("1234567")));
    assert_eq!(v["slip"]["cust"]["name"], "홍시험");
    assert_eq!(v["slip"]["cust"]["phone"], "010-0000-0000");
}

/// 가렸던 칸 · '(적음)'으로 숨긴 칸이 상세의 처음 기록(`first`)에 쓴 그대로 나와요(직원 자기 것 · 개통실 모두).
#[test]
fn detail_first_is_open() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let mut b = body("1234567");
    b["cust"]["kind"] = json!("미성년자");
    b["cust"]["rrn"] = json!("100101-3000000");
    b["cust"]["agent"] = json!("홍부모");
    b["cust"]["agent_rel"] = json!("부");
    b["cust"]["agent_phone"] = json!("010-0000-0002");
    b["cust"]["agent_rrn"] = json!("800101-1000000");
    b["cust"]["addr"] = json!("가상시 가상로 1");
    b["deal"]["note"] = json!("시험 특이");
    b["deal"]["memo"] = json!("시험 메모");
    b["deal"]["bank"] = json!("KB국민");
    b["deal"]["account"] = json!("123-45-6789");
    b["deal"]["holder"] = json!("홍시험");
    let no = ok(&post(&ts, &kim, &b))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    let park = ts.login(PARK.0, PARK.1);
    let want = [
        ("고객명", "홍시험"),
        ("전화번호", "010-0000-0000"),
        ("주민번호", "100101-3000000"),
        ("택배주소", "가상시 가상로 1"),
        ("특이사항", "시험 특이"),
        ("판매 메모", "시험 메모"),
        ("계좌", "123-45-6789"),
        ("예금주", "홍시험"),
        ("대리인", "홍부모"),
        ("대리인 연락처", "010-0000-0002"),
        ("대리인 주민번호", "800101-1000000"),
    ];
    for tok in [&kim, &park] {
        let v = ok(&get(&ts, tok, &format!("/api/v1/slips/{no}")));
        let first = v["slip"]["first"].as_array().unwrap().clone();
        for (k, want) in want {
            assert!(first.contains(&json!([k, want])), "{k}");
        }
        let text = Value::Array(first).to_string();
        assert!(
            !text.contains('*') && !text.contains("(적음)"),
            "가린 값이 남았어요"
        );
        assert_eq!(v["slip"]["cust"]["name"], "홍시험");
    }
}

/// 일련번호를 나중에 채우는 접수의 특이사항: `[일련번호 없음] 쓴 글` 그대로.
#[test]
fn serial_later_note_is_open() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let mut b = body("1234567");
    b["deal"]["serial_later"] = json!(true);
    b["deal"]["note"] = json!("시험 특이");
    let no = ok(&post(&ts, &kim, &b))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    let first = v["slip"]["first"].as_array().unwrap();
    assert!(first.contains(&json!(["특이사항", "[일련번호 없음] 시험 특이"])));
}

/// 열쇠 파일이 없으면(못 열면) 예전처럼 가린 값으로 보여요 — 화면이 깨지지 않게.
#[test]
fn no_key_falls_back_to_masked() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let no = ok(&post(&ts, &kim, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    std::fs::remove_file(ts.data_dir().join(lock::KEY_FILE)).unwrap();
    let ts = ts.restart();
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert_eq!(v["slip"]["cust"]["name"], "홍*험");
    assert!(v["slip"]["first"]
        .as_array()
        .unwrap()
        .contains(&json!(["고객명", "홍*험"])));
    assert!(!v.to_string().contains("홍시험"));
    let rows = ok(&get(&ts, &kim, "/api/v1/slips/mine"))["rows"].clone();
    assert_eq!(rows[0]["cust"]["phone"], "010-****-0000");
    // 보여 주기는 읽기만 하는 길이라 열쇠 파일을 새로 만들지 않아요.
    assert!(!ts.data_dir().join(lock::KEY_FILE).exists());
}

/// 열쇠 파일이 있어도 접수를 못 푸는 틀린 열쇠면 가린 값으로 보여요.
#[test]
fn wrong_key_falls_back_to_masked() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let no = ok(&post(&ts, &kim, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    std::fs::write(ts.data_dir().join(lock::KEY_FILE), [7u8; 32]).unwrap();
    let ts = ts.restart();
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert_eq!(v["slip"]["cust"]["name"], "홍*험");
    assert!(!v.to_string().contains("홍시험"));
}

/// 직원은 7일(오늘 포함, [내 접수]와 같은 창)이 지난 자기 접수를 번호로 열면 가린 값으로 봐요(목록에서 사라진 접수의
/// 손님 값이 번호만 알면 계속 열리지 않게). 개통실·관리자는 그대로 열려요.
#[test]
fn staff_old_own_slip_is_masked() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let no = ok(&post(&ts, &kim, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    ts.advance(Duration::from_millis((6 * DAY_MS) as u64));
    ts.work_today(KIM.0, "창동");
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert_eq!(v["slip"]["cust"]["name"], "홍시험");
    ts.advance(Duration::from_millis(DAY_MS as u64));
    ts.work_today(KIM.0, "창동");
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert_eq!(v["slip"]["cust"]["name"], "홍*험");
    assert!(v["slip"]["first"]
        .as_array()
        .unwrap()
        .contains(&json!(["고객명", "홍*험"])));
    assert!(!v.to_string().contains("홍시험"));
    let park = ts.login(PARK.0, PARK.1);
    let v = ok(&get(&ts, &park, &format!("/api/v1/slips/{no}")));
    assert_eq!(v["slip"]["cust"]["name"], "홍시험");
}

/// 같은 `req`로 다시 보내도(약속 0-4) 직원의 7일 지난 자기 접수는 가린 값이에요(새 눈 보안 점검 1).
#[test]
fn staff_old_own_req_replay_is_masked() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let b = body("1234567");
    ok(&post(&ts, &kim, &b));
    ts.advance(Duration::from_millis((6 * DAY_MS) as u64));
    ts.work_today(KIM.0, "창동");
    let v = ok(&post(&ts, &kim, &b));
    assert_eq!(v["slip"]["cust"]["name"], "홍시험");
    ts.advance(Duration::from_millis(DAY_MS as u64));
    ts.work_today(KIM.0, "창동");
    let v = ok(&post(&ts, &kim, &b));
    assert_eq!(v["slip"]["cust"]["name"], "홍*험");
    assert!(!v.to_string().contains("홍시험"), "7일 지난 접수를 다시 보내 손님 값이 보였어요");
    assert_eq!(ts.door.ledger_rows().len(), 1);
}

#[test]
fn db_has_no_plain_customer() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    ok(&post(&ts, &tok, &body("1234567")));
    let bytes = testkit::db_bytes(&ts);
    for plain in ["홍시험", "900101-1000000", "9001011000000", "010-0000"] {
        assert!(!contains(&bytes, plain.as_bytes()), "DB에 손님 값이 있어요");
    }
}

#[test]
fn same_req_same_slip() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let b = body("1234567");
    let a = ok(&post(&ts, &tok, &b));
    let again = ok(&post(&ts, &tok, &b));
    assert_eq!(a["slip"]["no"], again["slip"]["no"]);
    assert_eq!(ts.door.ledger_rows().len(), 1);
    assert_eq!(ts.door.count("ledger_add"), 1);
    assert_eq!(slip_count(&ts), 1);
}

#[test]
fn same_req_other_person_is_bad_state() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "창동");
    let b = body("1234567");
    ok(&post(&ts, &kim, &b));
    let r = post(&ts, &lee, &b);
    assert_eq!((r.status, r.code().as_str()), (409, "bad_state"));
    assert_eq!(slip_count(&ts), 1);
}

#[test]
fn rejected_is_not_saved() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let mut b = body("1234567");
    b["sale"]["P"] = json!(1);
    let r = post(&ts, &tok, &b);
    assert_eq!((r.status, r.code().as_str()), (400, "slip_bad"));
    assert_eq!(r.json()["error"]["field"], "sale");
    assert_eq!(slip_count(&ts), 0);
    assert_eq!(ts.door.count("ledger_add"), 0);
    b["sale"]["P"] = json!(955000);
    ok(&post(&ts, &tok, &b));
    assert_eq!(slip_count(&ts), 1);
}

/// 전체 점검 2차 MFLOWSALE-2: 추가지원금은 출고가 − 공시지원금까지예요(화면 계산 파일의 CALC-3 한도와 같아요). 옛 앱이나
/// 손으로 만든 몸이 더 큰 추가지원금을 보내면 받지 않아요(장부의 할부원금이 0 아래로 가지 않게). 공시지원금이 출고가보다
/// 큰 것은 그대로 받아요(CALC-5: 알리기만 해요).
#[test]
fn ext_above_price_minus_sup_is_400() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let money = |sup: i64, ext: i64| {
        let mut b = body("1234567");
        let s = &mut b["sale"];
        s["dc"] = json!("공시");
        s["pay"] = json!("현금");
        s["price"] = json!(1_000_000);
        s["sup"] = json!(sup);
        s["ext"] = json!(ext);
        s["cardAmt"] = json!(0);
        s["cash"] = json!(0);
        s["P"] = json!(0);
        b
    };
    let r = post(&ts, &kim, &money(600_000, 900_000));
    assert_eq!((r.status, r.code().as_str()), (400, "slip_bad"));
    assert_eq!(r.json()["error"]["field"], "sale.ext");
    assert_eq!(
        r.json()["error"]["message"],
        "추가지원금이 출고가 − 공시지원금보다 커요. 상담을 다시 계산해 주세요"
    );
    assert_eq!(slip_count(&ts), 0);
    // 한도와 같으면 받아요(할부원금 0).
    ok(&post(&ts, &kim, &money(600_000, 400_000)));
    // 공시지원금이 출고가보다 커도 추가지원금이 0이면 그대로 받아요.
    let mut over = money(1_200_000, 0);
    over["deal"]["serial"] = json!("1234568");
    ok(&post(&ts, &kim, &over));
    assert_eq!(slip_count(&ts), 2);
}

/// 지어낸 접수 줄을 `by` 이름으로 오늘 날짜에 `n`건 넣어요(차례 `from_seq`부터). 손님 값 자리에는 지어낸 바이트예요.
fn fill_slips(ts: &TestServer, by: &str, role: &str, from_seq: i64, n: i64) {
    let now = ts.state.clock.now_ms();
    let day = goodphone_server::clock::kst_date(now);
    let place = seed::place_id(ts, "창동");
    ts.write(|tx| {
        for seq in from_seq..from_seq + n {
            tx.execute(
                "INSERT INTO slips(req, no, rid, kst_date, seq, created_at, updated_at, by_name,
                                   by_role, seller, place_id, sk, car, typ, goods, serial,
                                   serial_later, usim_only, shown, secret, warn, ledger_state,
                                   ledger_row, ledger_missing)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?7, ?9, '모바일', 'SK', '이동',
                         'SK 이동 · 가상폰 A', '', 0, 0, '{}', x'01020304', '[]', 'sent', 5, '[]')",
                params![
                    format!("00000000-0000-4000-8000-{seq:012}"),
                    format!("261204-{seq:04}"),
                    format!("f{seq:07x}"),
                    day,
                    seq,
                    now,
                    by,
                    role,
                    place
                ],
            )?;
        }
        Ok::<_, rusqlite::Error>(())
    })
    .unwrap();
}

fn event_count(ts: &TestServer, kind: &str) -> i64 {
    ts.read(|c| {
        c.query_row("SELECT COUNT(*) FROM events WHERE kind = ?1", [kind], |r| {
            r.get(0)
        })
        .unwrap()
    })
}

/// 전체 점검 AUTH-6: 접수번호는 모든 매장이 하루 9,999건을 같이 써요. 판매사 한 사람이 하루에 낼 수 있는 접수는
/// 100건까지예요(넘으면 알리고 저장하지 않아요). 다른 사람 · 개통실은 그대로 접수되고, 앞서 보낸 `req`를 다시
/// 보내면 그 접수를 그대로 줘요. 다음 날에는 다시 접수돼요.
#[test]
fn day_cap_per_person() {
    const LINE: &str = "오늘 접수를 너무 많이 보냈어요. 개통실에 알려 주세요";
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "다산");
    let first = body("1234501");
    let s1 = ok(&post(&ts, &kim, &first))["slip"].clone();
    // 김시험 이름으로 98건을 더 지어 넣어요(모두 99건): 100번째까지는 접수돼요.
    fill_slips(&ts, "김시험", "staff", 2, 98);
    ok(&post(&ts, &kim, &body("1234502")));
    assert_eq!(slip_count(&ts), 100);
    let events = event_count(&ts, "slip_add");
    let sent = ts.door.count("ledger_add");
    // 101번째는 알리고 저장하지 않아요.
    let r = post(&ts, &kim, &body("1234503"));
    assert_eq!((r.status, r.code().as_str()), (400, "slip_bad"));
    assert_eq!(r.json()["error"]["message"], LINE);
    assert_eq!(r.json()["error"]["field"], Value::Null);
    assert_eq!(slip_count(&ts), 100);
    assert_eq!(event_count(&ts, "slip_add"), events);
    assert_eq!(ts.door.count("ledger_add"), sent);
    // 앞서 보낸 req를 다시 보내면 그 접수 그대로예요(한도를 넘은 뒤에도).
    let again = ok(&post(&ts, &kim, &first))["slip"].clone();
    assert_eq!(again["no"], s1["no"]);
    assert_eq!(slip_count(&ts), 100);
    // 다른 판매사는 그대로 접수돼요.
    ok(&post(&ts, &lee, &body("1234504")));
    // 개통실이 대신 내는 접수는 한도가 없어요(판매자가 한도를 넘은 사람이어도, 개통실이 100건을 넘겨도).
    fill_slips(&ts, "박시험", "office", 200, 100);
    let park = ts.login(PARK.0, PARK.1);
    let mut b = body("1234505");
    b["as"] = as_of(&ts, "창동", "김시험");
    ok(&post(&ts, &park, &b));
    // 다음 날에는 다시 접수돼요.
    ts.advance(Duration::from_millis(DAY_MS as u64));
    ts.work_today(KIM.0, "창동");
    ok(&post(&ts, &kim, &body("1234506")));
}

/// 전체 점검 AUTH-6: 하루 접수번호(9,999)를 다 쓰면 '잠깐 뒤 다시'가 아니라 까닭을 알려요. 전체 점검 2차 MDOCSB-2: 그날은 다시
/// 보내도 안 되니 '들어갔을 수 있어요 · [다시 보내기]'가 되지 않게 서버가 받지 않았다고 분명히 답해요(409 `seq_used_up`).
#[test]
fn day_numbers_used_up_says_why() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    ok(&post(&ts, &kim, &body("1234500")));
    fill_slips(&ts, "박시험", "office", 9_999, 1);
    let r = post(&ts, &kim, &body("1234501"));
    assert_eq!((r.status, r.code().as_str()), (409, "seq_used_up"));
    assert_eq!(
        r.json()["error"]["message"],
        "오늘 접수번호를 다 썼어요. 관리자에게 알려 주세요"
    );
    assert_eq!(slip_count(&ts), 2);
}

#[test]
fn not_working_staff() {
    let ts = server();
    let tok = ts.login(KIM.0, KIM.1);
    let r = post(&ts, &tok, &body("1234567"));
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    assert_eq!(slip_count(&ts), 0);
}

/// 이음새 점검 1: 출근 전에 [접수]를 눌러 '일하지 않음'이 10분 기억된 뒤 바로 출근하면, 10분을 기다리지 않고
/// 입구에 다시 물어서 접수돼요.
#[test]
fn clock_in_right_after_refusal_files_without_waiting() {
    let ts = server();
    let tok = ts.login(KIM.0, KIM.1);
    let r = post(&ts, &tok, &body("1234567"));
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    ts.advance(Duration::from_secs(60));
    ts.work_today(KIM.0, "다산");
    ok(&post(&ts, &tok, &body("1234567")));
    assert_eq!(slip_count(&ts), 1);
}

/// 입구가 죽었을 때: 10분 지난 '일하지 않음'을 `current`가 입구에 물었다 실패하면 `sure`는 한 번 더 묻지
/// 않아요(접수 한 번에 입구 기다림 한 번, 전체 점검 새 눈 I4).
#[test]
fn dead_door_asks_once_per_slip() {
    let ts = server();
    let tok = ts.login(KIM.0, KIM.1);
    let r = post(&ts, &tok, &body("1234567"));
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    ts.advance(Duration::from_secs(11 * 60));
    ts.door.set_op_mode("today", FakeMode::NoAnswer);
    // 한 번 묻기(기한 안 되풀이 포함)가 입구를 몇 번 부르는지는 `current` 한 번으로 재요(`/me`도 `sure`예요).
    let c0 = ts.door.count("today");
    ts.run(work::current(&ts.state, KIM.0));
    let one = ts.door.count("today") - c0;
    assert!(one >= 1);
    let c1 = ts.door.count("today");
    let r = post(&ts, &tok, &body("1234567"));
    assert_eq!((r.status, r.code().as_str()), (409, "not_working"));
    assert_eq!(ts.door.count("today") - c1, one);
    assert_eq!(slip_count(&ts), 0);
}

#[test]
fn staff_as_is_400() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let mut b = body("1234567");
    b["as"] = as_of(&ts, "창동", "김시험");
    let r = post(&ts, &tok, &b);
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], "as");
    let mut b = body("1234567");
    b["dup_ok"] = json!(true);
    let r = post(&ts, &tok, &b);
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], "dup_ok");
    assert_eq!(slip_count(&ts), 0);
}

#[test]
fn office_needs_as() {
    let ts = server();
    let tok = ts.login(PARK.0, PARK.1);
    let r = post(&ts, &tok, &body("1234567"));
    assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
    assert_eq!(r.json()["error"]["field"], "as.place_id");
    let mut b = body("1234567");
    b["as"] = json!({"place_id": 99, "seller": "김시험"});
    let r = post(&ts, &tok, &b);
    assert_eq!(r.json()["error"]["field"], "as.place_id");
    assert_eq!(slip_count(&ts), 0);
}

#[test]
fn office_seller_must_be_on_roster() {
    let ts = server();
    let tok = ts.login(PARK.0, PARK.1);
    for seller in ["테스트", "쌍둥이", "없는사람"] {
        let mut b = body("1234567");
        b["as"] = as_of(&ts, "창동", seller);
        let r = post(&ts, &tok, &b);
        assert_eq!(
            (r.status, r.code().as_str()),
            (400, "bad_request"),
            "{seller}"
        );
        assert_eq!(r.json()["error"]["field"], "as.seller");
    }
    assert_eq!(slip_count(&ts), 0);
    let mut b = body("1234567");
    b["as"] = as_of(&ts, "창동", "이시험");
    let s = ok(&post(&ts, &tok, &b))["slip"].clone();
    assert_eq!(
        (s["store"].as_str(), s["seller"].as_str()),
        (Some("창동"), Some("이시험"))
    );
    assert_eq!(s["by"], "박시험");
    assert_eq!(ts.door.ledger_rows()[0]["판매자"], "이시험");
}

#[test]
fn public_key_needs_person() {
    let ts = server();
    let install = goodphone_server::ids::new_uuid_v4();
    let tok = ts.login_on(&install, KIM.0, KIM.1, None).json()["token"]
        .as_str()
        .unwrap()
        .to_string();
    let device_id: i64 = ts.read(|c| {
        c.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [&install],
            |r| r.get(0),
        )
        .unwrap()
    });
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    let at = ts.state.clock.now_ms();
    ts.write(|tx| goodphone_server::auth::devices::share(tx, device_id, &admin, at))
        .unwrap();
    for r in [
        post(&ts, &tok, &body("1234567")),
        get(&ts, &tok, "/api/v1/slips/mine"),
        get(&ts, &tok, "/api/v1/slips/lists"),
    ] {
        assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    }
    assert_eq!(slip_count(&ts), 0);
}

/// 최종 점검 ROLE-1: 공용 폰에서 일 하나(입고 · 할 일)에만 쓰라고 준 열쇠는 접수 주소를 열지 못해요. 전에는 그 열쇠로 그
/// 사람의(개통실이면 어느 매장이든) 접수와 손님 값을 보고 새 접수도 넣을 수 있었어요.
#[test]
fn one_job_key_cannot_touch_slips() {
    let ts = server();
    let lee = staff(&ts, LEE, "창동");
    let no = ok(&post(&ts, &lee, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    // 김시험의 폰을 공용으로 바꿔요. 그 뒤 그 폰의 로그인은 일 하나짜리 열쇠를 받아요.
    let install = goodphone_server::ids::new_uuid_v4();
    ts.work_today(KIM.0, "창동");
    assert_eq!(ts.login_on(&install, KIM.0, KIM.1, None).status, 200);
    let admin = goodphone_server::events::Actor {
        name: Some("관리자".to_string()),
        gen: None,
        role: goodphone_server::events::Role::Admin,
        display: Some("관리자".to_string()),
        device_id: None,
    };
    let at = ts.state.clock.now_ms();
    ts.write(|tx| {
        let id = tx.query_row(
            "SELECT device_id FROM devices WHERE install_id = ?1",
            [&install],
            |r| r.get(0),
        )?;
        goodphone_server::auth::devices::share(tx, id, &admin, at)
    })
    .unwrap();
    let one_job = |who: (&str, &str)| {
        let id = goodphone_server::ids::new_uuid_v4();
        let v = ok(&ts.login_on(&install, who.0, who.1, Some(&id)));
        assert_eq!(v["me"]["session"]["scope"], "batch", "{v}");
        v["token"].as_str().unwrap().to_string()
    };
    let one = format!("/api/v1/slips/{no}");
    let tok = one_job(KIM);
    for r in [
        post(&ts, &tok, &body("7654321")),
        get(&ts, &tok, "/api/v1/slips/mine"),
        get(&ts, &tok, "/api/v1/slips/lists"),
        get(&ts, &tok, "/api/v1/slips/serial?n=1234567"),
        get(&ts, &tok, &one),
        // 개통실 사람은 어느 매장 접수든 봐요. 그 사람의 일 하나짜리 열쇠도 안 돼요.
        get(&ts, &one_job(PARK), &one),
    ] {
        assert_eq!((r.status, r.code().as_str()), (403, "need_person"));
    }
    assert_eq!(slip_count(&ts), 1);
    // 자기 폰의 열쇠는 그대로 돼요.
    ok(&get(&ts, &lee, &one));
}

#[test]
fn serial_dup_staff_409() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let first = ok(&post(&ts, &tok, &body("1234567")))["slip"].clone();
    let r = post(&ts, &tok, &body("123-4567"));
    assert_eq!((r.status, r.code().as_str()), (409, "slip_dup"));
    let e = &r.json()["error"];
    assert_eq!(e["no"], first["no"]);
    assert_eq!(e["at"], first["at"]);
    assert_eq!(e["store"], "창동");
    assert_eq!(slip_count(&ts), 1);
}

#[test]
fn serial_dup_office_ok() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let first = ok(&post(&ts, &kim, &body("1234567")))["slip"].clone();
    let park = ts.login(PARK.0, PARK.1);
    let mut b = body("1234567");
    b["as"] = as_of(&ts, "창동", "김시험");
    let r = post(&ts, &park, &b);
    assert_eq!((r.status, r.code().as_str()), (409, "slip_dup"));
    b["dup_ok"] = json!(true);
    let s = ok(&post(&ts, &park, &b))["slip"].clone();
    assert_eq!(s["dup_of"], first["no"]);
    assert_eq!(ts.door.ledger_rows().len(), 2);
}

/// 장부에 안 보내는 일련번호(개통실이 채움 · 유심만)는 남기지도, 겹침을 보지도 않아요.
#[test]
fn unsent_serial_is_not_kept() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let mut later = body("1234567");
    later["deal"]["serial_later"] = json!(true);
    let s = ok(&post(&ts, &tok, &later))["slip"].clone();
    assert_eq!(s["serial"], "");
    let stored: String = ts.read(|c| {
        c.query_row("SELECT serial FROM slips", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(stored, "");
    let s = ok(&post(&ts, &tok, &body("1234567")))["slip"].clone();
    assert_eq!(s["dup_of"], Value::Null);
    assert_eq!(slip_count(&ts), 2);
}

#[test]
fn serial_dup_after_30_days_ok() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    ok(&post(&ts, &tok, &body("1234567")));
    ts.advance(Duration::from_millis((31 * DAY_MS) as u64));
    ts.work_today(KIM.0, "창동");
    let s = ok(&post(&ts, &tok, &body("1234567")))["slip"].clone();
    assert_eq!(s["dup_of"], Value::Null);
    assert_eq!(slip_count(&ts), 2);
}

#[test]
fn agency_not_on_is_bad() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let mut b = body("1234567");
    b["deal"]["agency"] = json!("ZZ");
    let r = post(&ts, &tok, &b);
    assert_eq!((r.status, r.code().as_str()), (400, "slip_bad"));
    assert_eq!(r.json()["error"]["field"], "deal.agency");
    // 다른 통신사의 대리점도 안 돼요.
    ts.write(|tx| names::put_kind(tx, "agency", &[("KT|ZZ".into(), "ZZ".into())], T0))
        .unwrap();
    let r = post(&ts, &tok, &b);
    assert_eq!(r.json()["error"]["field"], "deal.agency");
    assert_eq!(slip_count(&ts), 0);
}

/// 유선의 '기타' 통신사(wcar ETC)는 통신사 글이 그대로 장부 통신사이고, 대리점은 이름표 `<그 글>|<대리점>`에서
/// 켜요. 목록(lists)에도 그 통신사의 대리점이 보여요(마지막 점검 2).
#[test]
fn etc_wired_agency_from_names() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/pc/test/slip-check.json");
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut b = body("");
    b["sale"] = all["wired"].clone();
    b["sale"]["wcar"] = json!("ETC");
    b["sale"]["car"] = json!("딜라이브");
    b["deal"]["agency"] = json!("DL");
    b["deal"]["prev_car"] = json!("");
    let r = post(&ts, &tok, &b);
    assert_eq!(
        r.json()["error"]["field"],
        "deal.agency",
        "켜기 전에는 막혀요"
    );
    ts.write(|tx| {
        names::put_kind(
            tx,
            "agency",
            &[
                ("SK|AB".into(), "AB".into()),
                ("딜라이브|DL".into(), "DL".into()),
            ],
            T0,
        )
    })
    .unwrap();
    let v = ok(&get(&ts, &tok, "/api/v1/slips/lists"));
    assert_eq!(v["agencies"]["딜라이브"], json!(["DL"]));
    assert_eq!(v["agencies"]["SK"], json!(["AB"]));
    let v = ok(&post(&ts, &tok, &b));
    assert_eq!(v["slip"]["ledger"]["state"], "sent");
    let rows = ts.door.ledger_rows();
    assert_eq!(
        (rows[0]["통신사"].as_str(), rows[0]["대리점"].as_str()),
        (Some("딜라이브"), Some("DL"))
    );
}

#[test]
fn door_down_answers_wait() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    ts.door.set_op_mode("ledger_add", FakeMode::NoAnswer);
    let s = ok(&post(&ts, &tok, &body("1234567")))["slip"].clone();
    assert_eq!(s["ledger"]["state"], "wait");
    assert_eq!(s["ledger"]["row"], Value::Null);
    assert!(s["ledger"]["err"].is_string());
    ts.door.set_op_mode("ledger_add", FakeMode::Normal);
    ts.door.ledger_fail("ledger_access", 1);
    let s = ok(&post(&ts, &tok, &body("7654321")))["slip"].clone();
    assert_eq!(s["ledger"]["state"], "wait");
    assert_eq!(s["ledger"]["err"], "ledger_access");
    let (tries, gap): (i64, i64) = ts.read(|c| {
        c.query_row(
            "SELECT o.tries, o.next_try_at - s.created_at
             FROM slips s JOIN slip_out o ON o.slip_id = s.slip_id WHERE s.no = ?1",
            [s["no"].as_str().unwrap()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    });
    assert_eq!((tries, gap), (1, 600_000));
}

#[test]
fn slow_door_answers_wait_then_sends() {
    let ts = server();
    let tok = staff(&ts, KIM, "창동");
    ts.door
        .set_delay(Some("ledger_add"), None, Duration::from_secs(8));
    let started = Instant::now();
    let s = ok(&post(&ts, &tok, &body("1234567")))["slip"].clone();
    let took = started.elapsed();
    assert!(took >= Duration::from_millis(5_500), "{took:?}");
    assert!(took < Duration::from_millis(7_900), "{took:?}");
    assert_eq!(s["ledger"]["state"], "wait");
    assert!(wait_until(Duration::from_secs(6), || ts
        .door
        .ledger_rows()
        .len()
        == 1));
    let no = s["no"].as_str().unwrap();
    assert!(wait_until(Duration::from_secs(2), || {
        get(&ts, &tok, &format!("/api/v1/slips/{no}")).json()["slip"]["ledger"]["state"] == "sent"
    }));
}

#[test]
fn two_at_once_two_rows() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "다산");
    ts.door
        .set_delay(Some("ledger_add"), None, Duration::from_millis(300));
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| post(&ts, &kim, &body("1111111")));
        let b = s.spawn(|| post(&ts, &lee, &body("2222222")));
        (a.join().unwrap(), b.join().unwrap())
    });
    let (a, b) = (ok(&a), ok(&b));
    assert_ne!(a["slip"]["no"], b["slip"]["no"]);
    let rows = ts.door.ledger_rows();
    assert_eq!(rows.len(), 2);
    assert_ne!(rows[0]["줄"], rows[1]["줄"]);
    assert!(!ts.door.overlapped("ledger_add", "ledger_add"));
}

#[test]
fn kst_midnight_number_and_date() {
    let ts = server();
    // T0는 한국 2026-12-04 14:05:03이에요. 23:59:59까지 옮겨요.
    let tok = ts.login(KIM.0, KIM.1);
    ts.advance(Duration::from_millis(35_696_000));
    ts.work_today(KIM.0, "창동");
    let s = ok(&post(&ts, &tok, &body("1111111")))["slip"].clone();
    assert_eq!(s["no"], "261204-0001");
    ts.advance(Duration::from_secs(2));
    ts.work_today(KIM.0, "창동");
    let s = ok(&post(&ts, &tok, &body("2222222")))["slip"].clone();
    assert_eq!(s["no"], "261205-0001");
    let rows = ts.door.ledger_rows();
    assert_eq!(rows[0]["판매일자"]["date"], "2026-12-04");
    assert_eq!(rows[1]["판매일자"]["date"], "2026-12-05");
    let s = ok(&post(&ts, &tok, &body("3333333")))["slip"].clone();
    assert_eq!(s["no"], "261205-0002");
}

#[test]
fn mine_lists_my_7_days() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "창동");
    ok(&post(&ts, &kim, &body("1111111")));
    ok(&post(&ts, &lee, &body("2222222")));
    ts.advance(Duration::from_millis((7 * DAY_MS) as u64));
    ts.work_today(KIM.0, "창동");
    let c = ok(&post(&ts, &kim, &body("3333333")))["slip"]["no"].clone();
    let d = ok(&post(&ts, &kim, &body("4444444")))["slip"]["no"].clone();
    let rows = ok(&get(&ts, &kim, "/api/v1/slips/mine"))["rows"].clone();
    let nos: Vec<&Value> = rows.as_array().unwrap().iter().map(|r| &r["no"]).collect();
    assert_eq!(nos, vec![&d, &c]);
    assert!(rows[0].get("first").is_none());
    assert_eq!(rows[0]["cust"]["name"], "홍시험");
    assert_eq!(rows[0]["cust"]["phone"], "010-0000-0000");
}

#[test]
fn get_other_staff_slip_404() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "창동");
    let no = ok(&post(&ts, &kim, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    let r = get(&ts, &lee, &format!("/api/v1/slips/{no}"));
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    let r = get(&ts, &kim, "/api/v1/slips/261204-9999");
    assert_eq!((r.status, r.code().as_str()), (404, "not_found"));
    let v = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert!(v["slip"]["first"].is_array());
}

#[test]
fn office_gets_any() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let no = ok(&post(&ts, &kim, &body("1234567")))["slip"]["no"]
        .as_str()
        .unwrap()
        .to_string();
    let park = ts.login(PARK.0, PARK.1);
    let v = ok(&get(&ts, &park, &format!("/api/v1/slips/{no}")));
    let first = v["slip"]["first"].as_array().unwrap();
    assert!(first.contains(&json!(["고객명", "홍시험"])));
    assert!(first.contains(&json!(["매장", "창동점"])));
}

#[test]
fn serial_lookup_stock_and_dup() {
    let ts = server();
    let a17 = seed::model(
        &ts,
        "SM-A175N_128G",
        "그레이",
        Some("128GB"),
        Some("갤럭시 A17"),
    );
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "1234567", Some(a17)), ("samsung", "1234568", None)],
        "2026-12-01",
    );
    let kim = staff(&ts, KIM, "창동");
    let lee = staff(&ts, LEE, "다산");
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=123-4567"));
    assert_eq!(v["n"], "1234567");
    // 어느 폰인지도 알려요(셋째 점검 FLOWALL-4: 옆 상자의 번호를 넣어도 '이 매장 재고예요'만 나왔어요). 직원도 보는
    // 값이라 모델만이고, 입고가 · 거래처는 없어요.
    assert_eq!(
        v["stock"],
        json!({"state": "stock", "place_name": "창동", "here": true,
               "model": {"model_name": "SM-A175N_128G", "pet_name": "갤럭시 A17", "colour": "그레이", "capacity": "128GB"}})
    );
    assert_eq!(v["dup"], Value::Null);
    // 이름을 아직 안 붙인 폰은 모델을 몰라요.
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=1234568"));
    assert_eq!(
        v["stock"],
        json!({"state": "stock", "place_name": "창동", "here": true, "model": null})
    );
    let v = ok(&get(&ts, &lee, "/api/v1/slips/serial?n=1234567"));
    assert_eq!(v["stock"]["here"], false);
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=7777777"));
    assert_eq!(v["stock"], Value::Null);
    let first = ok(&post(&ts, &kim, &body("1234567")))["slip"].clone();
    let v = ok(&get(&ts, &lee, "/api/v1/slips/serial?n=1234567"));
    assert_eq!(
        v["dup"],
        json!({"no": first["no"], "at": first["at"], "store": "창동"})
    );
    for bad in ["12", "", "1234567890123456789012"] {
        let r = get(&ts, &kim, &format!("/api/v1/slips/serial?n={bad}"));
        assert_eq!((r.status, r.code().as_str()), (400, "bad_request"));
        assert_eq!(r.json()["error"]["field"], "n");
    }
}

/// 이음새 점검 5: 이미 판매(개통)로 나간 폰은 `stock` 없이 `out`(나감 종류·때)으로 알려요. 처음 보는 번호는 둘 다 없어요.
#[test]
fn serial_lookup_out_phone() {
    let ts = server();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "1234567", None)],
        "2026-12-01",
    );
    seed::mark_out(&ts, "1234567", "sale", false);
    let kim = staff(&ts, KIM, "창동");
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=1234567"));
    assert_eq!(v["stock"], Value::Null);
    assert_eq!(v["out"]["kind"], "sale");
    assert!(v["out"]["at"].as_i64().is_some_and(|at| at > 0));
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=7777777"));
    assert_eq!(
        (v["stock"].clone(), v["out"].clone()),
        (Value::Null, Value::Null)
    );
    // 전체 점검 2차 FLOWS-4: 번호 꼴로 브랜드를 아는 번호는 `shape`이 없고(null), 모르는 꼴(워치 · 태블릿 · 긴 S/N ·
    // IMEI)은 `shape: "unknown"`이에요. 화면이 '재고에 없는 번호예요' 대신 꼴이 달라 맞춰 보지 못했다고 알려요.
    assert_eq!(v["shape"], Value::Null);
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=ABCDE12345"));
    assert_eq!(v["shape"], Value::Null);
    let v = ok(&get(&ts, &kim, "/api/v1/slips/serial?n=123456789012345"));
    assert_eq!(v["shape"], "unknown");
    assert_eq!(
        (v["stock"].clone(), v["out"].clone()),
        (Value::Null, Value::Null)
    );
}

/// 접수 답의 경고 줄들 가운데 재고와 맞춰 본 줄(장부 이름표 경고는 빼요).
fn warns(v: &Value) -> Vec<String> {
    v["slip"]["warn"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w.as_str().unwrap().to_string())
        .filter(|w| !w.starts_with("장부 이름이 없어서"))
        .collect()
}

/// 전체 점검 SLIP-8: 저장하는 일련번호가 재고와 맞지 않으면 접수 경고에 한 줄을 남겨요(개통실 목록의 '경고 있는
/// 것'으로 올라와요). 막지 않고 재고도 바꾸지 않아요. 접수 매장의 재고(고객분출 포함) · 장부에 안 보내는 일련번호
/// (개통실이 채움 · 유심만)는 줄이 없어요. 번호 꼴로 브랜드를 모르는 번호는 '재고 번호 꼴이 아니에요' 줄이에요(2차 FLOWS-4).
#[test]
fn stock_mismatch_warns() {
    let ts = server();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[
            ("samsung", "4810001", None),
            ("samsung", "4810003", None),
            ("samsung", "4810004", None),
            ("samsung", "4810005", None),
            ("apple", "ABCDE12345", None),
        ],
        "2026-12-01",
    );
    seed::batch(
        &ts,
        "다산",
        "stock",
        &[
            ("samsung", "4810002", None),
            ("samsung", "4810006", None),
            ("samsung", "4810007", None),
            ("samsung", "4810008", None),
        ],
        "2026-12-01",
    );
    seed::mark_out(&ts, "4810003", "sale", false);
    seed::set_unit(&ts, "4810004", "state = 'customer_out'");
    seed::set_unit(&ts, "4810005", "state = 'transit'");
    seed::set_unit(&ts, "4810006", "state = 'customer_out'");
    let kim = staff(&ts, KIM, "창동");
    let none: [&str; 0] = [];
    let filed = |b: &Value| warns(&ok(&post(&ts, &kim, b)));
    assert_eq!(filed(&body("4810001")), none, "접수 매장 재고");
    assert_eq!(filed(&body("abcde-12345")), none, "아이폰 10자도 접수 매장 재고면 없음");
    assert_eq!(filed(&body("4810002")), ["다른 매장(다산) 재고예요"]);
    assert_eq!(filed(&body("4810003")), ["이미 나간 번호예요(판매)"]);
    assert_eq!(filed(&body("4810099")), ["재고에 없는 번호예요"]);
    assert_eq!(filed(&body("ZZZZZ99999")), ["재고에 없는 번호예요"]);
    assert_eq!(filed(&body("4810004")), none, "접수 매장의 고객분출");
    assert_eq!(filed(&body("4810005")), ["이동 중인 폰이에요(창동에서)"]);
    assert_eq!(filed(&body("4810006")), ["다산 고객분출 폰이에요"]);
    // 번호 꼴로 브랜드를 모르면(7자리 숫자 · 10자가 아님) 재고와 맞춰 보지 못해요. 막지 않지만 개통실이 알게 한 줄을 남겨요
    // (워치 · 태블릿이거나 갤럭시를 긴 S/N · IMEI로 적은 것, 전체 점검 2차 FLOWS-4).
    const SHAPE: &str = "재고 번호 꼴이 아니에요(갤럭시 7자리 · 아이폰 10자리)";
    assert_eq!(filed(&body("R58N12")), [SHAPE]);
    assert_eq!(filed(&body("12345678")), [SHAPE]);
    assert_eq!(filed(&body("123456789012345")), [SHAPE], "15자리 IMEI");
    // 장부에 안 보내는 일련번호는 보지 않아요.
    let mut later = body("4810098");
    later["deal"]["serial_later"] = json!(true);
    assert_eq!(filed(&later), none);
    let mut usim = body("");
    usim["deal"]["usim_only"] = json!(true);
    assert_eq!(filed(&usim), none);
    // 개통실은 고른 매장으로 봐요.
    let park = ts.login(PARK.0, PARK.1);
    let mut b = body("4810007");
    b["as"] = as_of(&ts, "다산", "김시험");
    assert_eq!(warns(&ok(&post(&ts, &park, &b))), none);
    let mut b = body("4810008");
    b["as"] = as_of(&ts, "창동", "김시험");
    assert_eq!(
        warns(&ok(&post(&ts, &park, &b))),
        ["다른 매장(다산) 재고예요"]
    );
    // 상세에도 같은 줄이 있고, 접수는 재고를 바꾸지 않아요.
    let v = ok(&post(&ts, &kim, &body("4810097")));
    let no = v["slip"]["no"].as_str().unwrap();
    let d = ok(&get(&ts, &kim, &format!("/api/v1/slips/{no}")));
    assert_eq!(warns(&d), ["재고에 없는 번호예요"]);
    let states: Vec<(String, String)> = ts.read(|c| {
        let mut q = c
            .prepare("SELECT number, state FROM units ORDER BY number")
            .unwrap();
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.map(Result::unwrap).collect()
    });
    let state_of = |n: &str| states.iter().find(|(x, _)| x == n).unwrap().1.as_str();
    assert_eq!(state_of("4810001"), "stock");
    assert_eq!(state_of("4810002"), "stock");
    assert_eq!(state_of("4810003"), "out");
    assert_eq!(state_of("4810004"), "customer_out");
    assert_eq!(state_of("4810005"), "transit");
}

#[test]
fn lists_staff_vs_office() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let v = ok(&get(&ts, &kim, "/api/v1/slips/lists"));
    assert_eq!(v["agencies"], json!({"SK": ["AB"], "KT": [], "LG": []}));
    assert_eq!(v["routes"], json!([]));
    assert_eq!(v["as"], Value::Null);
    let park = ts.login(PARK.0, PARK.1);
    let v = ok(&get(&ts, &park, "/api/v1/slips/lists"));
    let places = v["as"]["places"].as_array().unwrap();
    assert!(places.contains(&json!({"place_id": seed::place_id(&ts, "창동"), "name": "창동"})));
    assert_eq!(places.len(), 3);
    assert_eq!(
        v["as"]["sellers"],
        json!([
            {"name": "김시험", "place_id": seed::place_id(&ts, "다산")},
            {"name": "이시험", "place_id": seed::place_id(&ts, "창동")},
            {"name": "소속없음", "place_id": null}
        ])
    );
}

#[test]
fn no_forbidden_keys() {
    let ts = server();
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "1234567", None)],
        "2026-12-01",
    );
    let kim = staff(&ts, KIM, "창동");
    let park = ts.login(PARK.0, PARK.1);
    let s = ok(&post(&ts, &kim, &body("1234567")));
    let no = s["slip"]["no"].as_str().unwrap().to_string();
    let mut answers = vec![s];
    for tok in [&kim, &park] {
        for path in [
            "/api/v1/slips/mine".to_string(),
            "/api/v1/slips/lists".to_string(),
            "/api/v1/slips/serial?n=1234567".to_string(),
            format!("/api/v1/slips/{no}"),
        ] {
            answers.push(ok(&get(&ts, tok, &path)));
        }
    }
    for v in answers {
        assert_eq!(testkit::forbidden_keys_in(&v), Vec::<String>::new());
    }
}

/// 가림을 풀어도(사장님 2번) 손님 값은 화면 답에만 있어요: 서버 로그 · 기록(`events`)에는 이름 · 전화 · 주민번호 ·
/// 주소 · 계좌 · 특이사항 · 메모가 없어요. 장부가 답하지 않음 → 관리자 [다시 넣기](또 실패) → 다시 넣기로 들어감,
/// 앱 · PC(개통실 · 관리자)의 목록 · 상세를 모두 지나요.
#[test]
fn customer_values_not_in_log_or_events() {
    let ts = server();
    let kim = staff(&ts, KIM, "창동");
    let mut b = body("4812501");
    b["cust"]["kind"] = json!("미성년자");
    b["cust"]["name"] = json!("로그없는손님");
    b["cust"]["phone"] = json!("010-5555-6666");
    b["cust"]["rrn"] = json!("100101-3000000");
    b["cust"]["agent"] = json!("로그없는부모");
    b["cust"]["agent_rel"] = json!("부");
    b["cust"]["agent_phone"] = json!("010-5555-7777");
    b["cust"]["agent_rrn"] = json!("800101-1000000");
    b["cust"]["addr"] = json!("가상시 로그로 7");
    b["deal"]["note"] = json!("특이값로그시험");
    b["deal"]["memo"] = json!("메모값로그시험");
    b["deal"]["bank"] = json!("KB국민");
    b["deal"]["account"] = json!("987-65-4321");
    b["deal"]["holder"] = json!("로그없는예금주");
    ts.door.set_op_mode("ledger_add", FakeMode::NoAnswer);
    let s = ok(&post(&ts, &kim, &b))["slip"].clone();
    assert_eq!(s["ledger"]["state"], "wait");
    assert_eq!(s["cust"]["name"], "로그없는손님", "답에는 그대로(가림 풂)");
    let no = s["no"].as_str().unwrap().to_string();
    let admin = ts.pc_admin();
    let r = admin.post(&format!("/pc/api/slips/{no}/resend"), &json!({}));
    assert_eq!(r.status, 200, "{}", r.json());
    ts.door.set_op_mode("ledger_add", FakeMode::Normal);
    ts.advance(Duration::from_secs(3_600));
    ts.tick();
    assert!(
        wait_until(Duration::from_secs(10), || ts.door.ledger_rows().len() == 1),
        "다시 넣기로 장부에 들어가야 해요"
    );
    let park = ts.login(PARK.0, PARK.1);
    for tok in [&kim, &park] {
        ok(&get(&ts, tok, "/api/v1/slips/mine"));
        let v = ok(&get(&ts, tok, &format!("/api/v1/slips/{no}")));
        assert_eq!(v["slip"]["cust"]["name"], "로그없는손님");
    }
    let office = ts.pc_office(PARK.0);
    for h in [&office, &admin] {
        ok(&h.get("/pc/api/slips"));
        ok(&h.get(&format!("/pc/api/slips/{no}")));
    }
    let lines = ts.log.lines();
    assert!(
        lines.iter().any(|l| l.contains("slip_ledger_failed"))
            && lines.iter().any(|l| l.contains("slip_ledger")),
        "장부 넣기 실패 · 성공이 로그에 있어야 시험이 뜻이 있어요: {lines:?}"
    );
    let events: Vec<String> = ts.read(|c| {
        c.prepare("SELECT kind || ' ' || COALESCE(data, '') FROM events")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    });
    assert!(!events.is_empty());
    let needles = [
        "로그없는손님",
        "로그없는부모",
        "로그없는예금주",
        "010-5555-6666",
        "01055556666",
        "010-5555-7777",
        "01055557777",
        "100101-3000000",
        "1001013000000",
        "800101-1000000",
        "8001011000000",
        "가상시 로그로 7",
        "987-65-4321",
        "987654321",
        "특이값로그시험",
        "메모값로그시험",
    ];
    for (place, hay) in [("로그", lines.join("\n")), ("기록", events.join("\n"))] {
        for n in needles {
            assert!(!hay.contains(n), "{place}에 손님 값({n})이 남았어요");
        }
    }
}
