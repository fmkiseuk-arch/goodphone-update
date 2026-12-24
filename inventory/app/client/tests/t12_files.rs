//! Task 12: 타우리 명령 · CSP · 앱 백업 끄기(파일 글만 봐요).
use std::path::PathBuf;

const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const COMMANDS: [&str; 59] = [
    "inv_status",
    "inv_login",
    "inv_login_wait",
    "inv_logout",
    "inv_me",
    "inv_lists",
    "inv_draft_get",
    "inv_draft_new",
    "inv_draft_save",
    "inv_draft_begin_scan",
    "inv_draft_attach",
    "inv_draft_drop",
    "inv_check",
    "inv_register",
    "inv_take_warning",
    "inv_outbox",
    "inv_fix",
    "inv_kakao",
    "inv_lookup",
    "inv_recent",
    "inv_set_address",
    "inv_pump",
    "inv_app_opened",
    "inv_new_id",
    "inv_look",
    "inv_act",
    "inv_act_draft",
    "inv_act_set",
    "inv_act_begin_scan",
    "inv_act_attach",
    "inv_incoming",
    "inv_stock",
    "inv_kakao_move",
    "inv_stocktake_get",
    "inv_stocktake_new",
    "inv_stocktake_begin_scan",
    "inv_stocktake_attach",
    "inv_stocktake_finish",
    "inv_stocktake_drop",
    "inv_stocktake_last",
    "inv_stocktake_refind_begin",
    "inv_stocktake_refind_attach",
    "inv_stocktake_refind_view",
    "inv_stocktake_found_send",
    "inv_stocktake_remove",
    "inv_stocktake_set_place",
    "inv_sales_sync",
    "inv_sales_stored",
    "inv_sales_prefetch",
    "inv_sales_detail",
    "inv_sales_img",
    "inv_sales_favs",
    "inv_sales_favs_put",
    "inv_slip_post",
    "inv_slip_mine",
    "inv_slip_get",
    "inv_slip_serial",
    "inv_slip_lists",
    "inv_price",
];

const DOMAINS: [&str; 5] = ["root", "file", "database", "sharedpref", "external"];

fn tauri_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src-tauri")
}

fn read(rel: &str) -> String {
    let p = tauri_dir().join(rel);
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))
}

#[test]
fn csp_is_strict() {
    let conf: serde_json::Value = serde_json::from_str(&read("tauri.conf.json")).unwrap();
    let csp = conf["app"]["security"]["csp"].as_str().expect("csp 글");
    assert_eq!(csp, CSP);
    assert!(!csp.contains("'unsafe-inline'"));
    assert!(!csp.contains("'unsafe-eval'"));
    assert!(!csp.replace("http://ipc.localhost", "").contains("http:"), "{csp}");
    assert!(!csp.contains("https:"), "{csp}");
}

/// `<tag …>`에서 `<tag`부터 첫 `>`까지.
fn open_tag<'a>(text: &'a str, tag: &str) -> &'a str {
    let start = text.find(&format!("<{tag}")).unwrap_or_else(|| panic!("<{tag} 없음"));
    let end = start + text[start..].find('>').unwrap();
    &text[start..=end]
}

/// `<tag>` … `</tag>` 사이 글.
fn section<'a>(text: &'a str, tag: &str) -> &'a str {
    let start = text.find(&format!("<{tag}>")).unwrap_or_else(|| panic!("<{tag}> 없음"));
    let end = text.find(&format!("</{tag}>")).unwrap_or_else(|| panic!("</{tag}> 없음"));
    &text[start..end]
}

#[test]
fn backup_is_off() {
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    let app = open_tag(&manifest, "application");
    assert!(app.contains(r#"android:allowBackup="false""#), "{app}");
    assert!(app.contains(r#"android:fullBackupContent="false""#), "{app}");
    assert!(app.contains(r#"android:dataExtractionRules="@xml/data_extraction_rules""#), "{app}");
    let rules = read("gen/android/app/src/main/res/xml/data_extraction_rules.xml");
    assert!(rules.contains("<data-extraction-rules>"));
    for part in ["cloud-backup", "device-transfer"] {
        let s = section(&rules, part);
        for d in DOMAINS {
            assert!(s.contains(&format!(r#"<exclude domain="{d}" path="." />"#)), "{part}: {d}");
        }
        assert_eq!(s.matches("<exclude ").count(), 5, "{part}");
        assert!(!s.contains("<include"), "{part}");
    }
}

#[test]
fn every_inv_command_is_registered() {
    let lib = read("src/lib.rs");
    let at = lib.find("generate_handler![").expect("generate_handler![");
    let end = at + lib[at..].find(']').unwrap();
    let list: Vec<String> = lib[at + "generate_handler![".len()..end]
        .split(',')
        .map(|s| s.trim().rsplit("::").next().unwrap().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    for c in COMMANDS {
        assert!(list.iter().any(|x| x == c), "{c} 없음: {list:?}");
    }
}

#[test]
fn every_inv_command_is_async_and_off_the_ui_thread() {
    let inv = read("src/inv.rs");
    let pieces: Vec<&str> = inv.split("#[tauri::command]").skip(1).collect();
    assert_eq!(pieces.len(), COMMANDS.len());
    let mut names = Vec::new();
    for p in &pieces {
        let head = p.trim_start();
        assert!(head.starts_with("pub async fn inv_"), "명령 바로 다음이 pub async fn inv_가 아니에요: {}", &head[..head.len().min(80)]);
        let name: String = head["pub async fn ".len()..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        assert!(p.contains("spawn_blocking"), "{name}: spawn_blocking 없음");
        names.push(name);
    }
    let mut want: Vec<String> = COMMANDS.iter().map(|s| s.to_string()).collect();
    want.sort();
    names.sort();
    assert_eq!(names, want);
    // 명령 표시 없는 inv_ 함수가 없어요.
    let marked = inv.matches("#[tauri::command]").count();
    let fns = inv.matches("pub fn inv_").count() + inv.matches("pub async fn inv_").count();
    assert_eq!(fns, marked, "#[tauri::command] 없는 inv_ 함수가 있어요");
}
