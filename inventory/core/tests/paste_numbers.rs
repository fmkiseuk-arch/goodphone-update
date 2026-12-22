//! 붙여 넣은 글을 읽는 화면 규칙(paste-read.js `numberOfRaw`)과 core `number_of`가 같은 답을 내는지: 같은 정답 파일
//! (server/pc/test/paste-number.json)을 읽어요. 값은 모두 지어낸 것이에요.
use goodphone_core::*;
use serde_json::Value;

fn of(raw: &str, format: &str) -> Option<(&'static str, String)> {
    let read = Read { raw: raw.into(), format: format.into(), bbox: [0.0; 4], t_ms: None, axis: None };
    number_of(&read).map(|(b, n)| (if b == Brand::Apple { "apple" } else { "samsung" }, n))
}

#[test]
fn same_answers_as_the_screen() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../server/pc/test/paste-number.json");
    let v: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() >= 25);
    for c in cases {
        let raw = c["raw"].as_str().unwrap();
        let want = c["out"].as_array().map(|o| (o[0].as_str().unwrap().to_string(), o[1].as_str().unwrap().to_string()));
        // 종류를 모르는 줄(null)은 화면이 네모 코드 → 줄 바코드 차례로 읽어 봐요
        let got = match c["format"].as_str() {
            Some(f) => of(raw, f),
            None => of(raw, "DATA_MATRIX").or_else(|| of(raw, "CODE_128")),
        };
        assert_eq!(got.map(|(b, n)| (b.to_string(), n)), want, "{} {raw:?}", c["format"]);
    }
}
