//! F-062: the files under a session folder, for the composer's "@" picker.
//! Names only; no file is opened except the ignore files themselves.

use ignore::WalkBuilder;
use serde::Serialize;
use std::path::Path;
use std::time::{Duration, Instant};

const MAX_FILES: usize = 20_000;
/// A huge or slow folder gives what was found by then.
const MAX_TIME: Duration = Duration::from_secs(5);

#[derive(Serialize, Default)]
pub struct FileIndex {
    /// Relative to the folder, with `/`, shallowest first.
    pub files: Vec<String>,
    pub truncated: bool,
}

/// `.gitignore` applies with or without a repository. `.git` and
/// `node_modules` are always left out, and links are not followed.
pub fn index(root: &Path, cap: usize) -> FileIndex {
    let started = Instant::now();
    let walk = WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|entry| {
            entry.depth() == 0 || (entry.file_name() != ".git" && entry.file_name() != "node_modules")
        })
        .build();
    let mut found = FileIndex::default();
    for entry in walk.flatten() {
        if started.elapsed() > MAX_TIME {
            found.truncated = true;
            break;
        }
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Ok(relative) = entry.path().strip_prefix(root) else { continue };
        let Some(name) = relative.to_str() else { continue };
        if name.chars().any(char::is_control) {
            continue;
        }
        if found.files.len() >= cap {
            found.truncated = true;
            break;
        }
        found.files.push(if cfg!(windows) { name.replace('\\', "/") } else { name.to_string() });
    }
    found.files.sort_by_cached_key(|file| (file.matches('/').count(), file.to_lowercase()));
    found
}

#[tauri::command]
pub async fn file_index(cwd: String) -> Result<FileIndex, String> {
    let root = crate::terminal::validate_cwd(&cwd)?;
    tauri::async_runtime::spawn_blocking(move || index(&root, MAX_FILES)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::index;
    use std::fs;

    #[test]
    fn lists_files_and_leaves_out_ignored_ones() {
        let root = std::env::temp_dir().join(format!("gd-index-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for dir in ["src/api", "node_modules/left-pad", "dist", ".git", ".github", "src/gen"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "README.md",
            "src/api/errors.ts",
            "src/gen/out.ts",
            "src/gen/keep.ts",
            "node_modules/left-pad/index.js",
            "dist/app.js",
            "debug.log",
            ".git/HEAD",
            ".github/ci.yml",
        ] {
            fs::write(root.join(file), "x").unwrap();
        }
        // No repository is needed, and nested ignore files count.
        fs::write(root.join(".gitignore"), "dist/\n*.log\n").unwrap();
        fs::write(root.join("src/gen/.gitignore"), "out.ts\n").unwrap();

        let all = index(&root, 100);
        assert_eq!(
            all.files,
            [".gitignore", "README.md", ".github/ci.yml", "src/api/errors.ts", "src/gen/.gitignore", "src/gen/keep.ts"]
        );
        assert!(!all.truncated);

        let capped = index(&root, 2);
        assert_eq!(capped.files.len(), 2);
        assert!(capped.truncated);
        let _ = fs::remove_dir_all(&root);
    }
}
