//! 읽은 바코드(JSON 배열, 앱 보고서의 `reads`와 같은 모양)를 분석해서 결과를 보여 줘요.
//! 사용: cargo run -p goodphone-core --example analyze_json -- <reads.json> [--live]
//! 사장님이 보낸 실제 라벨 사진을 같은 엔진(zxing-cpp)으로 읽은 결과를 확인할 때 써요(사진은 저장소에 넣지 않아요).
use goodphone_core::{analyze, analyze_live, Read};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).expect("reads.json 경로를 주세요");
    let text = std::fs::read_to_string(path).expect("파일을 읽지 못했어요");
    let reads: Vec<Read> = serde_json::from_str(&text).expect("reads JSON 모양이 아니에요");
    let a = if args.iter().any(|a| a == "--live") { analyze_live(&reads) } else { analyze(&reads) };
    println!("{}대", a.units.len());
    for u in &a.units {
        println!("  {:?} 폰클번호={} imei={} ean={:?} 문제={:?}", u.brand, u.rep_no.as_deref().unwrap_or("-"), u.imeis.len(), u.ean, u.problems);
    }
    for n in &a.not_phone {
        println!("  (번호 없음) {:?}", n.raws);
    }
}
