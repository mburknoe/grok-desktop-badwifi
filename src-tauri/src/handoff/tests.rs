use super::*;

#[test]
fn the_text_goes_into_the_fill_script_only_as_a_json_literal() {
    let nasty = "q\" ' ` \\ </script> ${x}\n\u{2028}é 😀 \"); document.forms[0].submit(); (\"";
    let script = fill_script(nasty);
    let literal = serde_json::to_string(nasty).unwrap();
    assert_eq!(script, format!("{FILL}({literal})"));
    assert_eq!(serde_json::from_str::<String>(&literal).unwrap(), nasty);
    // Nothing of the text is in the script outside that one literal.
    assert_eq!(script.matches("document.forms").count(), 1);
}

#[test]
fn neither_script_can_press_anything() {
    for script in [FILL, READ] {
        let code: String = script.lines().filter(|l| !l.trim_start().starts_with("//")).collect();
        for banned in [
            ".click(", ".submit(", "requestSubmit", "KeyboardEvent", "MouseEvent", "PointerEvent", "keydown",
            "keypress", "keyup", "execCommand", "insertParagraph", "innerHTML", "fetch(", "XMLHttpRequest",
            "postMessage", "__TAURI", "cookie", "localStorage", "setInterval", "setTimeout", "addEventListener",
        ] {
            assert!(!code.contains(banned), "{banned}");
        }
    }
    // Existing text is kept: ours is appended after a blank line.
    assert!(FILL.contains("(before.trim() ? before : \"\") + gap + text"));
}

#[test]
fn only_grok_com_over_https_is_allowed() {
    let ok = |s: &str| on_chat_host(&Url::parse(s).unwrap());
    assert!(ok("https://grok.com/c/abc"));
    assert!(ok("https://www.grok.com/"));
    for url in [
        "http://grok.com/",
        "https://accounts.x.ai/sign-in",
        "https://x.com/",
        "https://grok.com.evil.io/",
        "https://evilgrok.com/",
        "https://sub.grok.com/",
        "https://user@grok.com/",
        "about:blank",
    ] {
        assert!(!ok(url), "{url}");
    }
}

#[test]
fn text_from_the_page_is_stripped_and_capped() {
    assert_eq!(clean("a\u{0}\u{7}\u{1b}[31m\r\nb\rc\td\u{202e}e\u{9f}"), "a[31m\nb\nc\tde");
    let read = |raw: &str| parse_read(Source::Selection, raw);
    assert_eq!(read(r#"{"status":"ok","text":"  hi\u0000  "}"#).unwrap(), ChatText { text: "hi".into(), truncated: false });
    let long = serde_json::json!({ "status": "ok", "text": "é".repeat(MAX_MESSAGE) }).to_string();
    let cut = read(&long).unwrap();
    assert!(cut.truncated && cut.text.len() <= MAX_MESSAGE && cut.text.chars().all(|c| c == 'é'));
    assert_eq!(read(r#"{"status":"none","text":""}"#), Err("none"));
    assert_eq!(read(r#"{"status":"ok","text":"\u0001"}"#), Err("none"));
    assert_eq!(read(r#"{"status":"offhost"}"#), Err("offhost"));
    assert_eq!(read(r#"{"status":"anything"}"#), Err("failed"));
    assert_eq!(read(""), Err("failed"));
    // HTML stays the characters it is.
    assert_eq!(read(r#"{"status":"ok","text":"<img src=x>"}"#).unwrap().text, "<img src=x>");
}

#[test]
fn the_last_answer_uses_the_f035_reader() {
    assert_eq!(read_script(Source::Answer), chat_tools::copy_script(CopyKind::Answer));
    let parsed = parse_read(Source::Answer, r#"{"found":true,"text":"an\u0000swer"}"#).unwrap();
    assert_eq!(parsed.text, "answer");
    assert_eq!(parse_read(Source::Answer, r#"{"found":false,"text":""}"#), Err("none"));
    assert_eq!(parse_read(Source::Answer, ""), Err("failed"));
    assert_eq!(Source::parse("selection"), Some(Source::Selection));
    assert_eq!(Source::parse("cookies"), None);
}

#[test]
fn fill_results_and_outgoing_text() {
    assert_eq!(parse_fill(r#"{"status":"ok"}"#), Ok(()));
    assert_eq!(parse_fill(r#"{"status":"nocomposer"}"#), Err("nocomposer"));
    assert_eq!(parse_fill(""), Err("failed"));
    assert_eq!(outgoing("  a\u{0}b \n"), Ok("ab".into()));
    assert_eq!(outgoing(" \u{1} "), Err("empty"));
    assert_eq!(outgoing(&"x".repeat(MAX_MESSAGE + 1)), Err("toolong"));
}
