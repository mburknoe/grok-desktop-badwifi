//! F-064: the branch of a folder, for the handoff note. Reads `.git/HEAD`; runs nothing.

use std::fs;
use std::io::Read;
use std::path::Path;

/// A small file's start. Anything that is not a plain file is left alone.
fn head_of(path: &Path) -> Option<String> {
    if !fs::metadata(path).ok()?.is_file() {
        return None;
    }
    let mut text = String::new();
    fs::File::open(path).ok()?.take(4096).read_to_string(&mut text).ok()?;
    Some(text)
}

/// Empty when `cwd` is not in a repository, or HEAD is detached.
pub fn branch_of(cwd: &Path) -> String {
    if !cwd.is_absolute() {
        return String::new();
    }
    for dir in cwd.ancestors() {
        let dot = dir.join(".git");
        if !dot.exists() {
            continue;
        }
        // A worktree or submodule has a file that points at its git directory.
        let git = match head_of(&dot) {
            Some(text) => match text.strip_prefix("gitdir:") {
                Some(target) => dir.join(target.trim()),
                None => return String::new(),
            },
            None => dot,
        };
        let head = head_of(&git.join("HEAD")).unwrap_or_default();
        let name = head.trim().strip_prefix("ref: refs/heads/").unwrap_or("");
        return name.chars().filter(|c| !c.is_control()).take(200).collect();
    }
    String::new()
}

#[tauri::command]
pub async fn git_branch(cwd: String) -> String {
    tauri::async_runtime::spawn_blocking(move || branch_of(Path::new(&cwd))).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::branch_of;
    use std::fs;

    #[test]
    fn reads_a_branch_from_a_repository_and_a_worktree() {
        let root = std::env::temp_dir().join(format!("gd-branch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let main = root.join("main");
        let tree = root.join("tree");
        fs::create_dir_all(main.join(".git/worktrees/tree")).unwrap();
        fs::create_dir_all(main.join("src")).unwrap();
        fs::create_dir_all(&tree).unwrap();
        fs::write(main.join(".git/HEAD"), "ref: refs/heads/feat/token-auth\n").unwrap();
        fs::write(main.join(".git/worktrees/tree/HEAD"), "ref: refs/heads/f064\n").unwrap();
        fs::write(tree.join(".git"), "gitdir: ../main/.git/worktrees/tree\n").unwrap();

        assert_eq!(branch_of(&main.join("src")), "feat/token-auth");
        assert_eq!(branch_of(&tree), "f064");
        fs::write(main.join(".git/HEAD"), "0123456789abcdef\n").unwrap();
        assert_eq!(branch_of(&main), "");
        assert_eq!(branch_of(std::path::Path::new("relative")), "");
        let _ = fs::remove_dir_all(&root);
    }
}
