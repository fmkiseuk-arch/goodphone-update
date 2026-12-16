//! 바깥 HTTP 틀(제로노트 부르기·그림 받기)과 주소 만들기(약속 0-2·0-3·0-5·1-5).
//! 오류 글에는 주소를 넣지 않아요(제로노트 주소는 로그·기록·오류 글에 나가지 않아요).

use crate::{ids, limits};
use std::fmt;
use std::time::Duration;
use ureq::Agent;

/// 바깥 부르기 실패 종류.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WebErr {
    /// 200이 아닌 답(넘겨주기 3xx 포함).
    Status(u16),
    Timeout,
    /// 연결·TLS·이름 풀기 따위.
    Net,
    /// 답이 정한 크기를 넘었어요.
    TooBig,
    /// `https://`가 아닌 주소.
    NotHttps,
}

impl fmt::Display for WebErr {
    /// 종류 낱말만(주소 없음).
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WebErr::Status(code) => write!(f, "status_{code}"),
            WebErr::Timeout => f.write_str("timeout"),
            WebErr::Net => f.write_str("net"),
            WebErr::TooBig => f.write_str("too_big"),
            WebErr::NotHttps => f.write_str("not_https"),
        }
    }
}

/// 바깥 GET 하나(막는 함수: `spawn_blocking` 안에서 불러요).
pub trait SalesWeb: Send + Sync {
    /// 200 답의 본문을 `limit` 바이트까지 돌려줘요.
    fn get(&self, url: &str, limit: u64) -> Result<Vec<u8>, WebErr>;

    /// 실패한 부름을 다시 하기 전에 쉬어요(약속 0-3: `n`번째 다시 하기 앞에 1초 → 2초 → 4초).
    /// 시험용 가짜는 쉬지 않아요.
    fn pause(&self, n: u32) {
        std::thread::sleep(std::time::Duration::from_secs(1 << n.min(4)));
    }
}

/// 진짜 바깥 HTTP: `https`만, 넘겨주기 따라가지 않음, 쿠키 없음, 부름 하나 20초.
pub struct HttpWeb {
    agent: Agent,
}

impl HttpWeb {
    /// `version`은 서버 판(`User-Agent: goodphone-inventory/<판>`).
    pub fn new(version: &str) -> HttpWeb {
        let agent: Agent = Agent::config_builder()
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_millis(limits::SALES_CALL_TIMEOUT_MS)))
            .user_agent(format!("goodphone-inventory/{version}"))
            .build()
            .into();
        HttpWeb { agent }
    }
}

impl SalesWeb for HttpWeb {
    fn get(&self, url: &str, limit: u64) -> Result<Vec<u8>, WebErr> {
        if !url.starts_with("https://") {
            return Err(WebErr::NotHttps);
        }
        let mut reply = self.agent.get(url).call().map_err(web_err)?;
        let status = reply.status().as_u16();
        if status != 200 {
            return Err(WebErr::Status(status));
        }
        reply
            .body_mut()
            .with_config()
            .limit(limit)
            .read_to_vec()
            .map_err(web_err)
    }
}

fn web_err(e: ureq::Error) -> WebErr {
    match e {
        ureq::Error::Timeout(_) => WebErr::Timeout,
        ureq::Error::BodyExceedsLimit(_) => WebErr::TooBig,
        _ => WebErr::Net,
    }
}

/// 제로노트 부르는 주소: `<base>/api/data/<name>.php?<k=v&…>`. 값은 사본 `encodeURIComponent`처럼
/// 퍼센트 부호화해요. 빈 값도 `k=`로 넣어요(사본 주소와 같은 꼴).
pub fn zn_url(base: &str, name: &str, query: &[(&str, &str)]) -> String {
    let mut url = format!("{}/api/data/{name}.php", base.trim_end_matches('/'));
    for (i, (k, v)) in query.iter().enumerate() {
        url.push(if i == 0 { '?' } else { '&' });
        encode_into(&mut url, k);
        url.push('=');
        encode_into(&mut url, v);
    }
    url
}

/// `encodeURIComponent`: `A-Za-z0-9-_.!~*'()` 말고는 UTF-8 바이트마다 `%XX`(대문자).
fn encode_into(out: &mut String, s: &str) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[usize::from(b >> 4)] as char);
            out.push(HEX[usize::from(b & 15)] as char);
        }
    }
}

/// 제로노트 답의 그림 글을 받을 주소로(약속 1-5). 앞뒤 빈칸을 뺀 뒤 `/`로 시작하면 `base` 뒤에 붙이고,
/// `https://`로 시작하면 그대로예요. 그 밖은 `None`. 호스트는 이름만 받아요(아래 `name_host`).
pub fn img_url(base: &str, raw: &str) -> Option<String> {
    let raw = raw.trim();
    let url = if raw.starts_with('/') {
        format!("{}{raw}", base.trim_end_matches('/'))
    } else if raw.starts_with("https://") {
        raw.to_string()
    } else {
        return None;
    };
    let rest = url.strip_prefix("https://")?;
    let host = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    name_host(host).then_some(url)
}

/// 이름 호스트인가요: 사용자 정보·포트·`[…]` 없음, 글자는 `A-Za-z0-9-.`만, 점 하나 이상, 빈 조각 없음
/// (끝 점 포함), 마지막 조각은 글자만이거나 `xn--`(숫자·`0x…` IP 꼴 막기), `localhost`·`.local`·
/// `.internal`·`.lan` 아님(대소문자 무관).
fn name_host(host: &str) -> bool {
    if !host
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
    {
        return false;
    }
    let lower = host.to_ascii_lowercase();
    let labels: Vec<&str> = lower.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty()) {
        return false;
    }
    let last = labels[labels.len() - 1];
    let tld_ok = last.starts_with("xn--") || last.bytes().all(|b| b.is_ascii_alphabetic());
    let inside = lower == "localhost"
        || [".local", ".internal", ".lan", ".localhost"]
            .iter()
            .any(|s| lower.ends_with(s));
    tld_ok && !inside
}

/// 그림 번호: 주소의 SHA-256(16진 64자).
pub fn img_id(url: &str) -> String {
    ids::sha256_hex(url.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sales::fake::FakeWeb;

    const ZN: &str = "https://zn.example.com";

    #[test]
    fn zn_url_shape() {
        assert_eq!(
            zn_url(
                ZN,
                "get_card_list",
                &[
                    ("telecom_id", "SKT"),
                    ("card_type", "LIGHT"),
                    ("sort_type", ""),
                    ("category", "PRE"),
                ]
            ),
            "https://zn.example.com/api/data/get_card_list.php?telecom_id=SKT&card_type=LIGHT&sort_type=&category=PRE"
        );
        assert_eq!(
            zn_url(ZN, "get_plan", &[("plan_key", "A B/한")]),
            "https://zn.example.com/api/data/get_plan.php?plan_key=A%20B%2F%ED%95%9C"
        );
        // 사본 `encodeURIComponent`의 안전 글자는 그대로예요.
        assert_eq!(
            zn_url(ZN, "x", &[("k", "a-_.!~*'()Z9")]),
            "https://zn.example.com/api/data/x.php?k=a-_.!~*'()Z9"
        );
        assert_eq!(
            zn_url(ZN, "x", &[("k", "a&b=c?#%+")]),
            "https://zn.example.com/api/data/x.php?k=a%26b%3Dc%3F%23%25%2B"
        );
    }

    #[test]
    fn img_url_rules() {
        let ok =
            |raw: &str, want: &str| assert_eq!(img_url(ZN, raw).as_deref(), Some(want), "{raw}");
        ok("/upload/a.png", "https://zn.example.com/upload/a.png");
        ok("  /upload/a.png\n", "https://zn.example.com/upload/a.png");
        ok(
            "https://cdn.example.com/x.jpg",
            "https://cdn.example.com/x.jpg",
        );
        ok("https://example.com/x.png", "https://example.com/x.png");
        ok("https://CDN.Example.COM?x=1", "https://CDN.Example.COM?x=1");
        for raw in [
            "https://cdn.example.com./x",
            "https://192.168.0.7/x",
            "http://cdn.example.com/x.jpg",
            "https://u:p@cdn.example.com/x",
            "https://u@cdn.example.com/x",
            "https://cdn.example.com:8443/x",
            "https://cdn.example.com:443/x",
            "https://10.0.0.5/x",
            "https://[::1]/x",
            "https://localhost/x",
            "https://LOCALHOST/x",
            "https://nas.local/x",
            "https://NAS.Local/x",
            "https://box.internal/x",
            "https://pc.lan/x",
            "https://intranet/x",
            "https:///x",
            "https://",
            "https://0x7f.0.0.0x1/x",
            "https://a..example.com/x",
            "https://bad host.example.com/x",
            "upload/a.png",
            "",
            "  ",
            "\n",
        ] {
            assert_eq!(img_url(ZN, raw), None, "{raw:?}");
        }
    }

    #[test]
    fn img_id_is_sha256_of_url() {
        let id = img_id("https://cdn.example.com/x.jpg");
        assert_eq!(id, crate::ids::sha256_hex(b"https://cdn.example.com/x.jpg"));
        assert!(crate::ids::is_sha256_hex(&id));
    }

    #[test]
    fn fake_counts_and_fails() {
        let fake = FakeWeb::new();
        let u = "https://zn.example.com/api/data/a.php?x=1";
        fake.answer(u, "{\"ok\":1}");
        fake.fail_times(u, 2);
        assert!(fake.get(u, 1000).is_err());
        assert!(fake.get(u, 1000).is_err());
        assert_eq!(fake.get(u, 1000).unwrap(), b"{\"ok\":1}".to_vec());
        assert_eq!(fake.calls(u), 3);

        let v = "https://zn.example.com/api/data/b.php";
        fake.fail(v, WebErr::Timeout);
        for _ in 0..3 {
            assert_eq!(fake.get(v, 1000), Err(WebErr::Timeout));
        }
        assert_eq!(
            fake.get("https://zn.example.com/none", 1000),
            Err(WebErr::Status(404))
        );
        fake.answer_bytes("https://cdn.example.com/a.png", vec![1, 2, 3]);
        assert_eq!(
            fake.get("https://cdn.example.com/a.png", 2),
            Err(WebErr::TooBig)
        );
        assert_eq!(fake.calls(v), 3);
        assert_eq!(fake.total(), 3 + 3 + 1 + 1);
        fake.clear();
        assert_eq!(fake.total(), 0);
        assert_eq!(fake.calls(u), 0);
        assert_eq!(fake.get(u, 1000), Err(WebErr::Status(404)));
    }

    #[test]
    fn http_web_refuses_plain_http() {
        let web = HttpWeb::new("0.0.0-test");
        assert_eq!(web.get("http://127.0.0.1:1/x", 1000), Err(WebErr::NotHttps));
        assert_eq!(web.get("ftp://example.com/x", 1000), Err(WebErr::NotHttps));
    }

    #[test]
    fn web_err_display_has_no_address() {
        for e in [
            WebErr::Status(503),
            WebErr::Timeout,
            WebErr::Net,
            WebErr::TooBig,
            WebErr::NotHttps,
        ] {
            let s = e.to_string();
            assert!(
                !s.contains("://") && !s.contains('/') && !s.contains('.'),
                "{s}"
            );
        }
        assert_eq!(WebErr::Status(503).to_string(), "status_503");
        assert_eq!(WebErr::Timeout.to_string(), "timeout");
    }
}
