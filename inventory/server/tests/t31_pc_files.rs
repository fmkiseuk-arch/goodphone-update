//! PC 화면 파일 시험(약속 0-2·11-6, 설계 11-6): `/pc`·`/pc/`·`/pc/{file}`은 로그인 없이 내장 파일을 주고, 모든
//! 답에 CSP·`nosniff`·`no-store`가 붙어요. 모르는 파일은 404 JSON이에요. 화면 파일에는 HTML 끼워 넣기·인라인
//! 스크립트·바깥 주소가 없고, 디스크의 `pc/` 파일과 내장 파일이 바이트까지 같아요. 글이 아닌 파일은 바코드 엔진
//! (`zxing_reader.wasm`) 하나뿐이에요.

use goodphone_server::db::settings;
use goodphone_server::pc::files::{ADDR_CSP, CSP, FILES, POSTCODE_JS};
use goodphone_server::testkit::{Resp, TestServer};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;

const APP_SCRIPT: &str = r#"<script type="module" src="/pc/app.js"></script>"#;

fn header(r: &Resp, name: &str) -> String {
    r.header(name)
        .unwrap_or_else(|| panic!("머리글 {name}이 없어요(상태 {})", r.status))
}

/// 머리글을 글 그대로 보내고(같은 이름 둘도 돼요) 답을 통째로 읽어요.
fn raw_get(ts: &TestServer, path: &str, headers: &str) -> String {
    let addr = ts.base.strip_prefix("http://").expect("서버 주소");
    let mut s = TcpStream::connect(addr).expect("연결");
    let ask = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\n{headers}Connection: close\r\n\r\n");
    s.write_all(ask.as_bytes()).expect("보내기");
    let mut text = String::new();
    s.read_to_string(&mut text).expect("읽기");
    text
}

/// 화면 파일 답의 공통 머리글.
fn assert_file_headers(r: &Resp, content_type: &str) {
    assert_eq!(r.status, 200);
    assert_eq!(header(r, "content-type"), content_type);
    assert_eq!(
        header(r, "content-security-policy").as_bytes(),
        CSP.as_bytes()
    );
    assert_eq!(header(r, "x-content-type-options"), "nosniff");
    assert_eq!(header(r, "cache-control"), "no-store");
    // 주소 찾기 창(addr.html, 남의 스크립트)이 화면 파일을 새 창으로 열어도 손대지 못해요(떨어져 나가요).
    assert_eq!(
        header(r, "cross-origin-opener-policy"),
        "same-origin-allow-popups"
    );
}

#[test]
fn pc_page_headers() {
    let ts = TestServer::start();
    let http = ts.http();
    for path in ["/pc", "/pc/"] {
        let r = http.get(path);
        assert_file_headers(&r, "text/html; charset=utf-8");
        let text = String::from_utf8(r.body.clone()).unwrap();
        assert!(text.contains(APP_SCRIPT), "{path}에 app.js 줄이 없어요");
    }
    assert_file_headers(&http.get("/pc/app.js"), "text/javascript; charset=utf-8");
    assert_file_headers(&http.get("/pc/style.css"), "text/css; charset=utf-8");
    assert_file_headers(&http.get("/pc/icon.svg"), "image/svg+xml");
    let index = FILES.iter().find(|f| f.path == "index.html").unwrap();
    assert_eq!(http.get("/pc").body, index.bytes);
}

/// 설치 전 점검 CFREAL-6: 밖에서 `http://`로 연 화면(클라우드플레어가 `X-Forwarded-Proto: http`로 알려요)은 https 공개
/// 주소로 보내요. 그대로 주면 비밀번호가 잠기지 않은 채 나가고 로그인도 안 돼요. 공개 주소가 아직 없거나(설치 전) 전달
/// 머리글이 없으면(이 PC에서 127.0.0.1로 연 것) 지금까지와 똑같아요.
#[test]
fn pc_page_moves_http_visitors_to_https() {
    let ts = TestServer::start();
    let http = ts.http();
    let public = |url: Value| {
        ts.write(|tx| settings::set_json(tx, "public_url", &url))
            .expect("공개 주소");
        ts.run(ts.state.settings.reload(&ts.state.db))
            .expect("설정 다시 읽기");
    };
    let hsts = "strict-transport-security";
    let plain = |r: &Resp, what: &str| {
        assert_file_headers(r, "text/html; charset=utf-8");
        assert!(r.header(hsts).is_none(), "{what}");
        assert!(r.header("location").is_none(), "{what}");
    };
    let by = |proto: &str| http.with_header("x-forwarded-proto", proto);
    // 설치 전(공개 주소 없음)과 https가 아닌 공개 주소(시험용): 무엇이 붙어 와도 그대로예요.
    for url in [Value::Null, json!("http://127.0.0.1:47180")] {
        public(url.clone());
        for path in ["/pc", "/pc/"] {
            plain(&http.get(path), &format!("{url} {path}"));
            for proto in ["http", "https"] {
                plain(&by(proto).get(path), &format!("{url} {path} {proto}"));
            }
        }
    }
    public(json!("https://inv.example.com"));
    for path in ["/pc", "/pc/"] {
        // 이 PC에서 연 것과 모르는 값은 그대로예요.
        plain(&http.get(path), path);
        for proto in ["", "HTTP", "http, https", "https, http", "ws"] {
            plain(&by(proto).get(path), &format!("{path} {proto:?}"));
        }
        // 같은 머리글이 둘이면 어느 쪽인지 몰라서 그대로예요.
        let two = "X-Forwarded-Proto: http\r\nX-Forwarded-Proto: https\r\n";
        let text = raw_get(&ts, path, two);
        assert!(text.starts_with("HTTP/1.1 200 "), "{path}");
        assert!(!text.to_ascii_lowercase().contains(hsts), "{path}");
        // http로 온 사람만 보내요. http 답에는 HSTS를 붙이지 않아요(브라우저도 받지 않아요).
        let r = by("http").get(path);
        assert_eq!(r.status, 308, "{path}");
        assert_eq!(header(&r, "location"), "https://inv.example.com/pc");
        assert!(r.body.is_empty(), "{path}");
        assert!(r.header(hsts).is_none(), "{path}");
        assert_eq!(header(&r, "x-content-type-options"), "nosniff");
        assert_eq!(header(&r, "cache-control"), "no-store");
        // https로 온 사람은 화면 그대로 + 다음부터 이 주소는 https로만(홈페이지가 같이 쓰는 도메인은 건드리지 않아요).
        let r = by("https").get(path);
        assert_file_headers(&r, "text/html; charset=utf-8");
        assert_eq!(header(&r, hsts), "max-age=2592000", "{path}");
        assert!(r.header("location").is_none(), "{path}");
    }
    // 화면 파일 · 앱 · PC API는 그대로예요(앱은 늘 https 주소를 써요).
    for path in ["/pc/app.js", "/api/v1/hello", "/pc/api/me"] {
        let want = http.get(path).status;
        for proto in ["http", "https"] {
            let r = by(proto).get(path);
            assert_eq!(r.status, want, "{path} {proto}");
            assert!(r.header(hsts).is_none(), "{path} {proto}");
            assert!(r.header("location").is_none(), "{path} {proto}");
        }
    }
}

/// 사장님 기본 검사 ⑥: 택배주소 찾기 창은 다음 주소 검색 스크립트 하나만 바깥에서 받고, 서버 주소·폼 보내기·
/// 틀 넣기는 막아요. COOP를 붙이지 않아, 이 창이 화면 파일을 열면 화면 쪽 COOP로 떨어져 나가요.
#[test]
fn addr_page_headers() {
    let ts = TestServer::start();
    let http = ts.http();
    let r = http.get("/pc/addr.html");
    assert_eq!(r.status, 200);
    assert_eq!(header(&r, "content-type"), "text/html; charset=utf-8");
    assert_eq!(header(&r, "content-security-policy"), ADDR_CSP);
    assert_eq!(header(&r, "x-content-type-options"), "nosniff");
    assert_eq!(header(&r, "cache-control"), "no-store");
    assert!(r.header("cross-origin-opener-policy").is_none());
    let dirs: Vec<&str> = ADDR_CSP.split(';').map(str::trim).collect();
    for want in [
        "default-src 'none'",
        "script-src 'self' https://t1.kakaocdn.net",
        "frame-src postcode.map.kakao.com",
        "connect-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "object-src 'none'",
    ] {
        assert!(dirs.contains(&want), "주소 창 CSP에 {want}가 없어요");
    }
    // 끝나는 예전 주소(t1.daumcdn.net)가 아니라 카카오 주소예요.
    assert!(POSTCODE_JS.starts_with("https://t1.kakaocdn.net/"));
    assert!(!ADDR_CSP.contains("daumcdn"));
    // 주소 창 스크립트(addr.js)는 보통 화면 파일과 같은 머리글이에요.
    assert_file_headers(&http.get("/pc/addr.js"), "text/javascript; charset=utf-8");
}

/// 사진 바코드(설계 3-10): wasm을 돌리는 일은 `barcode-worker.js` 한 파일의 답에만 허락해요. 화면과 다른 파일의 CSP는
/// 예전 글자 그대로예요(상수끼리 견주면 상수를 잘못 고친 것을 못 잡아서, 여기서는 글자로 적어 견줘요).
#[test]
fn only_the_barcode_worker_may_run_wasm() {
    const WORKER: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; \
                          frame-ancestors 'none'";
    const SCREEN: &str =
        "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'";
    let ts = TestServer::start();
    let http = ts.http();
    let mut worker = 0;
    for path in ["/pc", "/pc/"] {
        assert_eq!(header(&http.get(path), "content-security-policy"), SCREEN);
    }
    for f in FILES {
        let r = http.get(&format!("/pc/{}", f.path));
        assert_eq!(r.status, 200, "{}", f.path);
        assert_eq!(header(&r, "content-type"), f.content_type, "{}", f.path);
        assert!(r.body == f.bytes, "{}의 답이 내장 파일과 달라요", f.path);
        assert_eq!(header(&r, "x-content-type-options"), "nosniff", "{}", f.path);
        assert_eq!(header(&r, "cache-control"), "no-store", "{}", f.path);
        let csp = header(&r, "content-security-policy");
        match f.path {
            "barcode-worker.js" => {
                worker += 1;
                assert_eq!(csp, WORKER);
                assert_eq!(f.content_type, "text/javascript; charset=utf-8");
                assert_eq!(
                    header(&r, "cross-origin-opener-policy"),
                    "same-origin-allow-popups"
                );
            }
            "addr.html" => assert_eq!(csp, ADDR_CSP),
            other => assert_eq!(csp, SCREEN, "{other}"),
        }
        assert_eq!(csp.contains("wasm"), f.path == "barcode-worker.js", "{}", f.path);
    }
    assert_eq!(worker, 1, "barcode-worker.js가 없어요");
}

/// 바코드 엔진과 저작권 글(설계 3-10)의 종류. wasm은 종류가 틀리면 브라우저가 내려받으면서 바로 풀지 못해요.
#[test]
fn barcode_engine_files_have_their_own_types() {
    let ts = TestServer::start();
    let http = ts.http();
    let wasm = http.get("/pc/zxing_reader.wasm");
    assert_file_headers(&wasm, "application/wasm");
    assert!(wasm.body.starts_with(b"\0asm\x01\0\0\0"));
    let license = http.get("/pc/zxing-LICENSE.txt");
    assert_file_headers(&license, "text/plain; charset=utf-8");
    let text = String::from_utf8(license.body.clone()).unwrap();
    // wasm 하나에 넷이 들어 있어요. 저작권 줄이나 허락 글이 하나라도 빠지면 나눠 줄 수 있는 조건을 어기게 돼요.
    for (title, name, words) in [
        ("1. zxing-wasm", "Copyright (c) 2023 Ze-Zheng Wu", "MIT License"),
        ("2. ZXing-C++", "Version 2.0, January 2004", "Apache License"),
        ("3. libzueci", "Copyright (C) 2022 gitlost", "BSD 3-Clause License"),
        ("4. UTF-8 decoder", "Copyright (c) 2008-2009 Bjoern Hoehrmann", "Permission is hereby granted"),
    ] {
        let own = text.split("\n===== ").find(|part| part.starts_with(title));
        assert!(own.is_some_and(|part| part.contains(name) && part.contains(words)), "{title}");
    }
    for lib in ["/pc/zxing-reader.js", "/pc/zxing-share.js"] {
        let r = http.get(lib);
        assert_file_headers(&r, "text/javascript; charset=utf-8");
        // 원래 이름과 판, 무엇을 바꿨는지는 파일 머리에 적어 둬요.
        let head: String = String::from_utf8(r.body.clone()).unwrap().chars().take(900).collect();
        assert!(head.starts_with("//"), "{lib}");
        assert!(head.contains("zxing-wasm 3.1.7") && head.contains("바꾼 곳"), "{lib}");
    }
}

#[test]
fn unknown_pc_file_is_404() {
    let ts = TestServer::start();
    let http = ts.http();
    for path in [
        "/pc/nope.js",
        "/pc/package.json",
        "/pc/logic.test.mjs",
        "/pc/..%2FCargo.toml",
    ] {
        let r = http.get(path);
        assert_eq!(r.status, 404, "{path}");
        assert_eq!(r.code(), "not_found", "{path}");
        assert_eq!(header(&r, "x-content-type-options"), "nosniff", "{path}");
        assert_eq!(header(&r, "cache-control"), "no-store", "{path}");
    }
    assert_eq!(http.request("POST", "/pc").status, 405);
}

/// 빈칸 + `on` + 영문자 하나 이상 + `=` 꼴(인라인 이벤트 속성)이 있는지 글자를 훑어 봐요.
fn has_inline_handler(text: &str) -> bool {
    let b = text.as_bytes();
    for i in 0..b.len() {
        if !b[i].is_ascii_whitespace() || !b[i + 1..].starts_with(b"on") {
            continue;
        }
        let mut j = i + 3;
        while j < b.len() && b[j].is_ascii_alphabetic() {
            j += 1;
        }
        if j > i + 3 && j < b.len() && b[j] == b'=' {
            return true;
        }
    }
    false
}

#[test]
fn no_html_injection_in_pc_files() {
    const BANNED: [&str; 14] = [
        "innerHTML",
        "outerHTML",
        "insertAdjacentHTML",
        "document.write",
        "eval(",
        "new Function",
        "javascript:",
        "http://",
        "https://",
        "<style",
        "style=",
        "srcdoc",
        "setAttribute('on",
        "setAttribute(\"on",
    ];
    // 글이 아닌 파일은 바코드 엔진 하나뿐이에요(글을 다른 종류로 올려서 이 검사를 비켜 가지 못하게 이름까지 봐요).
    let binary: Vec<&str> = FILES
        .iter()
        .filter(|f| f.content_type == "application/wasm")
        .map(|f| f.path)
        .collect();
    assert_eq!(binary, ["zxing_reader.wasm"]);
    for f in FILES.iter().filter(|f| !binary.contains(&f.path)) {
        let mut text = std::str::from_utf8(f.bytes)
            .unwrap_or_else(|_| panic!("{}가 UTF-8 글이 아니에요", f.path))
            .replace("xmlns=\"http://www.w3.org/2000/svg\"", "");
        // 바깥 주소는 주소 찾기 창의 다음 스크립트 한 줄만 허락해요.
        if f.path == "addr.html" {
            text = text.replace(POSTCODE_JS, "");
        }
        for bad in BANNED {
            assert!(!text.contains(bad), "{}에 {bad}가 있어요", f.path);
        }
    }
    let index = FILES.iter().find(|f| f.path == "index.html").unwrap();
    let index = std::str::from_utf8(index.bytes).unwrap();
    assert_eq!(index.matches("<script").count(), 1);
    assert!(index.contains(APP_SCRIPT));
    assert!(!has_inline_handler(index));
    assert!(has_inline_handler("<p onclick=\"x\">"));
    assert!(has_inline_handler("<p\tonload=x>"));
    assert!(!has_inline_handler("<p one>"));
    let addr = FILES.iter().find(|f| f.path == "addr.html").unwrap();
    let addr = std::str::from_utf8(addr.bytes).unwrap();
    assert_eq!(addr.matches("<script").count(), 2);
    assert_eq!(addr.matches("https://").count(), 1);
    let daum = format!(r#"<script src="{POSTCODE_JS}"></script>"#);
    let own = r#"<script type="module" src="/pc/addr.js"></script>"#;
    let (d, o) = (addr.find(&daum), addr.find(own));
    assert!(
        d.is_some() && o.is_some() && d < o,
        "다음 스크립트가 addr.js보다 먼저예요"
    );
    assert!(!has_inline_handler(addr));
}

/// `.js` 글에서 `from './…'`·`import('./…')`가 가리키는 파일 이름들.
fn imports(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for lead in ["from './", "from \"./", "import('./", "import(\"./"] {
        let mut rest = text;
        while let Some(at) = rest.find(lead) {
            rest = &rest[at + lead.len()..];
            let end = rest
                .find(['\'', '"'])
                .unwrap_or_else(|| panic!("닫는 따옴표가 없어요"));
            out.push(rest[..end].to_string());
        }
    }
    out
}

#[test]
fn every_import_is_embedded() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("pc");
    let mut on_disk = BTreeSet::new();
    for entry in std::fs::read_dir(&dir).unwrap() {
        let entry = entry.unwrap();
        if !entry.file_type().unwrap().is_file() {
            continue;
        }
        let name = entry.file_name().into_string().unwrap();
        if name != "package.json" {
            on_disk.insert(name);
        }
    }
    let embedded: BTreeSet<String> = FILES.iter().map(|f| f.path.to_string()).collect();
    assert_eq!(on_disk, embedded);
    assert_eq!(embedded.len(), FILES.len(), "같은 이름이 두 번 있어요");
    for f in FILES {
        let disk = std::fs::read(dir.join(f.path)).unwrap();
        assert!(
            disk == f.bytes,
            "{}의 디스크 바이트가 내장과 달라요",
            f.path
        );
        if f.path.ends_with(".js") {
            let text = std::str::from_utf8(f.bytes).unwrap();
            for name in imports(text) {
                assert!(
                    embedded.contains(&name),
                    "{}가 가져오는 {name}이 없어요",
                    f.path
                );
            }
        }
    }
    assert_eq!(
        imports("import { a } from './a.js';\nconst b = import('./b.js');"),
        ["a.js", "b.js"]
    );
}
