//! F-062: the "@path" mentions in a person's prompt, as ACP `resource_link`s.
//!
//! The text goes to the agent exactly as typed; a link is added for each
//! mention that names a real file inside the session folder.

use std::path::{Component, Path};

use serde_json::{json, Value};

const MAX_LINKS: usize = 20;

/// The paths written as `@path` or `@"path with spaces"`.
fn mentioned(text: &str) -> Vec<&str> {
    let mut found = Vec::new();
    for (at, _) in text.match_indices('@') {
        // Not the middle of a word, such as an email address.
        if text[..at].chars().next_back().is_some_and(|c| !c.is_whitespace() && c != '(') {
            continue;
        }
        let rest = &text[at + 1..];
        let path = match rest.strip_prefix('"') {
            Some(quoted) => quoted.split_once('"').map_or("", |(path, _)| path),
            None => rest.split(char::is_whitespace).next().unwrap_or(""),
        };
        if !path.is_empty() {
            found.push(path);
        }
    }
    found
}

/// The file's URI, if `path` is a relative name of a file inside `root`.
fn uri_of(root: &Path, path: &str) -> Option<String> {
    let relative = Path::new(path);
    if !relative.components().all(|part| matches!(part, Component::Normal(_) | Component::CurDir)) {
        return None;
    }
    let full = root.join(relative);
    // A link that leads out of the folder is left as text.
    if !full.is_file() || !full.canonicalize().ok()?.starts_with(root.canonicalize().ok()?) {
        return None;
    }
    tauri::Url::from_file_path(&full).ok().map(String::from)
}

/// The `prompt` of `session/prompt`: the text, then the files it mentions.
pub(super) fn prompt_blocks(text: &str, cwd: &str, links: bool) -> Vec<Value> {
    let mut blocks = vec![json!({ "type": "text", "text": text })];
    let root = Path::new(cwd);
    if !links || !root.is_absolute() {
        return blocks;
    }
    let mut seen = Vec::new();
    for path in mentioned(text) {
        // The whole word first; then without the sentence's punctuation.
        let trimmed = path.trim_end_matches(['.', ',', ':', ';', '!', '?', ')', ']', '}', '\'', '"']);
        let Some((name, uri)) = [path, trimmed].into_iter().find_map(|p| Some((p, uri_of(root, p)?))) else {
            continue;
        };
        if seen.contains(&name) || seen.len() >= MAX_LINKS {
            continue;
        }
        seen.push(name);
        blocks.push(json!({ "type": "resource_link", "uri": uri, "name": name }));
    }
    blocks
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_mentions_but_not_email_addresses() {
        let text = "@a.ts and (@b/c.rs), me@example.com @\"d e.md\" @ @\"open";
        assert_eq!(mentioned(text), ["a.ts", "b/c.rs),", "d e.md"]);
    }

    #[test]
    fn links_only_files_inside_the_folder() {
        let base = std::env::temp_dir().join(format!("gd-mention-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("repo");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/a b.ts"), "x").unwrap();
        fs::write(root.join("src/errors.ts"), "x").unwrap();
        fs::write(base.join("secret"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(base.join("secret"), root.join("out")).unwrap();
        let cwd = root.to_str().unwrap();

        let text = "See @src/errors.ts, @\"src/a b.ts\" @src @../secret @/etc/passwd @out @missing @src/errors.ts";
        let blocks = prompt_blocks(text, cwd, true);
        assert_eq!(blocks[0], json!({ "type": "text", "text": text }));
        let names: Vec<_> = blocks[1..].iter().map(|b| b["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["src/errors.ts", "src/a b.ts"]);
        let uri = blocks[2]["uri"].as_str().unwrap();
        assert!(uri.starts_with("file://") && uri.ends_with("/src/a%20b.ts"), "{uri}");

        // An agent that did not say it can take context gets the text alone.
        assert_eq!(prompt_blocks(text, cwd, false).len(), 1);
        let _ = fs::remove_dir_all(&base);
    }
}
