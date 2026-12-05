//! 정해진 JSON(RFC 8785 방식) 쓰기. 내용 해시와 영수증 서명이 이 글을 써요(약속 4-4, 4-5).

use serde_json::Value;

/// 값을 정해진 JSON 글로 써요. 객체의 키는 UTF-16 코드 단위 순이고 빈칸이 없어요.
/// 글은 `serde_json`이 쓰는 그대로(한글은 그대로, `"`·`\`·제어 글자만 이스케이프), 정수도 그대로예요.
/// 소수는 우리 값에 없어요(오면 `serde_json`이 쓰는 대로 써요).
pub fn to_jcs(v: &Value) -> String {
    let mut out = String::new();
    write_value(&mut out, v);
    out
}

fn write_value(out: &mut String, v: &Value) {
    match v {
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_value(out, item);
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, (key, value)) in entries.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String(key.clone()).to_string());
                out.push(':');
                write_value(out, value);
            }
            out.push('}');
        }
        // null·참거짓·숫자·글은 serde_json이 빈칸 없이 쓰는 그대로예요.
        scalar => out.push_str(&scalar.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sorts_keys_and_keeps_korean() {
        let v: serde_json::Value =
            serde_json::from_str(r#"{"b":1,"a":"가\n\"x\"","c":[true,null,{"z":0,"y":-5}]}"#)
                .unwrap();
        let s = to_jcs(&v);
        assert_eq!(
            s,
            r#"{"a":"가\n\"x\"","b":1,"c":[true,null,{"y":-5,"z":0}]}"#
        );
        assert_eq!(
            crate::ids::sha256_hex(s.as_bytes()),
            "7aaf984655f7ac0f6e3fe5f6f5e86a9938a99c103c7e5d71592b72c60592990d"
        );
    }

    #[test]
    fn empty_containers() {
        assert_eq!(to_jcs(&json!({})), "{}");
        assert_eq!(to_jcs(&json!([])), "[]");
    }

    #[test]
    fn big_integer_stays_integer() {
        assert_eq!(to_jcs(&json!(1_796_360_698_800_i64)), "1796360698800");
        assert_eq!(
            to_jcs(&json!({"registered_at": 1_796_360_698_800_i64})),
            r#"{"registered_at":1796360698800}"#
        );
    }

    #[test]
    fn keys_sort_by_utf16_code_units() {
        // U+FF61은 UTF-16으로 0xFF61, U+1F600은 0xD83D 0xDE00이라 UTF-16 순서로는 U+1F600이 앞이에요
        // (코드 포인트 순서나 UTF-8 바이트 순서로는 뒤예요).
        let v = json!({"\u{ff61}": 1, "\u{1f600}": 2, "a": 3});
        assert_eq!(to_jcs(&v), "{\"a\":3,\"\u{1f600}\":2,\"\u{ff61}\":1}");
    }

    #[test]
    fn strings_escape_like_json_stringify() {
        // `"`·`\`·제어 글자만 이스케이프하고(짧은 꼴이 있으면 짧은 꼴, 아니면 소문자 \u00xx) 나머지는 그대로예요.
        let v = json!("\u{1}\u{8}\t/\u{7f}\\\"가");
        assert_eq!(to_jcs(&v), "\"\\u0001\\b\\t/\u{7f}\\\\\\\"가\"");
    }
}
