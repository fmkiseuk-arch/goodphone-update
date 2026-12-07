//! PC 화면 파일 시험(약속 0-2·11-6, 설계 11-6): `/pc`·`/pc/`·`/pc/{file}`은 로그인 없이 내장 파일을 주고, 모든
//! 답에 CSP·`nosniff`·`no-store`가 붙어요. 모르는 파일은 404 JSON이에요. 화면 파일에는 HTML 끼워 넣기·인라인
//! 스크립트·바깥 주소가 없고, 디스크의 `pc/` 파일과 내장 파일이 바이트까지 같아요.

use goodphone_server::pc::files::{CSP, FILES};
use goodphone_server::testkit::{Resp, TestServer};
use std::collections::BTreeSet;
use std::path::Path;

const APP_SCRIPT: &str = r#"<script type="module" src="/pc/app.js"></script>"#;

fn header(r: &Resp, name: &str) -> String {
    r.header(name)
        .unwrap_or_else(|| panic!("머리글 {name}이 없어요(상태 {})", r.status))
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
    for f in FILES {
        let text = std::str::from_utf8(f.bytes)
            .unwrap_or_else(|_| panic!("{}가 UTF-8 글이 아니에요", f.path))
            .replace("xmlns=\"http://www.w3.org/2000/svg\"", "");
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
