//! F-060: file and git work for the review pane. Every path is held to the
//! session's folder, and a write happens only if the file still holds what the
//! pane showed.

use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use tauri::State;

use crate::hub::Hub;
use crate::terminal;

/// Larger files are not read into the pane.
const MAX_BYTES: usize = 2_000_000;
const OUTSIDE: &str = "That file is outside the session folder.";
const CHANGED: &str = "The file changed in the meantime. Nothing was done.";

#[derive(Serialize, Debug, PartialEq)]
pub struct FileState {
    /// The file on disk; null when there is none.
    pub content: Option<String>,
    /// What git would restore (the index); null outside a repository or when untracked.
    pub git: Option<String>,
    pub tracked: bool,
}

struct Target {
    root: PathBuf,
    full: PathBuf,
    /// Under `root`, with forward slashes, as git wants it.
    rel: String,
}

/// `path` (absolute, or relative to `cwd`) as a file inside `cwd`. Refused: `..`,
/// anything that resolves elsewhere through a link, links themselves, and `.git`.
fn resolve(cwd: &str, path: &str) -> Result<Target, String> {
    if path.is_empty() || path.contains(['\0', '\n', '\r']) {
        return Err(OUTSIDE.into());
    }
    let root = terminal::validate_cwd(cwd)?.canonicalize().map_err(|_| "working directory is not a folder".to_string())?;
    let given = Path::new(path);
    if given.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(OUTSIDE.into());
    }
    let joined = root.join(given);
    let name = joined.file_name().ok_or(OUTSIDE)?.to_owned();
    // The folder may be gone along with the file: resolve what still exists.
    let mut base = joined.parent().ok_or(OUTSIDE)?;
    let mut missing = Vec::new();
    while fs::symlink_metadata(base).is_err() {
        missing.push(base.file_name().ok_or(OUTSIDE)?.to_owned());
        base = base.parent().ok_or(OUTSIDE)?;
    }
    let mut full = base.canonicalize().map_err(|_| OUTSIDE.to_string())?;
    full.extend(missing.iter().rev());
    full.push(name);
    let inner = full.strip_prefix(&root).map_err(|_| OUTSIDE.to_string())?;
    let parts: Vec<&str> = inner.components().map(|c| c.as_os_str().to_str().ok_or(OUTSIDE)).collect::<Result<_, _>>()?;
    // Windows also opens `.git` as `.git.`, `.git ` or by its short name.
    let is_git = |part: &&str| {
        let part = part.trim_end_matches(['.', ' ']);
        part.eq_ignore_ascii_case(".git") || part.eq_ignore_ascii_case("git~1")
    };
    if parts.is_empty() || parts.iter().any(is_git) || (cfg!(windows) && parts.iter().any(|p| p.contains(':'))) {
        return Err(OUTSIDE.into());
    }
    match fs::symlink_metadata(&full) {
        Ok(meta) if meta.file_type().is_symlink() => return Err("That path is a link. Nothing was done.".into()),
        Ok(meta) if !meta.is_file() => return Err("That path is not a file.".into()),
        _ => {}
    }
    let rel = parts.join("/");
    Ok(Target { root, full, rel })
}

fn text(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() > MAX_BYTES {
        return Err("The file is too large to review here.".into());
    }
    String::from_utf8(bytes).ok().filter(|t| !t.contains('\0')).ok_or_else(|| "The file is not text.".into())
}

fn current(full: &Path) -> Result<Option<String>, String> {
    match fs::metadata(full) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Couldn't read the file: {e}")),
        Ok(meta) if meta.len() > MAX_BYTES as u64 => Err("The file is too large to review here.".into()),
        Ok(_) => fs::read(full).map_err(|e| format!("Couldn't read the file: {e}")).and_then(text).map(Some),
    }
}

/// Git with the repository's hooks and file watcher switched off.
fn git(root: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "--literal-pathspecs"])
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn tracked(target: &Target) -> bool {
    git(&target.root)
        .args(["ls-files", "--error-unmatch", "--", &target.rel])
        .output()
        .is_ok_and(|out| out.status.success())
}

pub fn read(cwd: &str, path: &str) -> Result<FileState, String> {
    let target = resolve(cwd, path)?;
    let content = current(&target.full)?;
    let tracked = tracked(&target);
    let git = tracked
        .then(|| git(&target.root).args(["cat-file", "blob", &format!(":./{}", target.rel)]).output().ok())
        .flatten()
        .filter(|out| out.status.success())
        .and_then(|out| text(out.stdout).ok());
    Ok(FileState { content, git, tracked })
}

/// Write `content` (null deletes), if the file still holds `expected`.
pub fn write(cwd: &str, path: &str, expected: Option<&str>, content: Option<&str>) -> Result<(), String> {
    let target = resolve(cwd, path)?;
    if current(&target.full)?.as_deref() != expected {
        return Err(CHANGED.into());
    }
    match content {
        Some(content) => {
            if let Some(dir) = target.full.parent() {
                fs::create_dir_all(dir).map_err(|e| format!("Couldn't restore the folder: {e}"))?;
            }
            fs::write(&target.full, content).map_err(|e| format!("Couldn't write the file: {e}"))
        }
        None if expected.is_none() => Ok(()),
        None => fs::remove_file(&target.full).map_err(|e| format!("Couldn't delete the file: {e}")),
    }
}

/// `git checkout -- <path>`, if the file still holds `expected`.
pub fn git_restore(cwd: &str, path: &str, expected: Option<&str>) -> Result<(), String> {
    let target = resolve(cwd, path)?;
    if current(&target.full)?.as_deref() != expected {
        return Err(CHANGED.into());
    }
    if !tracked(&target) {
        return Err("Git does not track that file.".into());
    }
    let out = git(&target.root)
        .args(["checkout", "--", &target.rel])
        .output()
        .map_err(|e| format!("Couldn't run git: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err("Git could not restore the file.".into())
    }
}

/// The folder comes from the hub, not from the caller.
async fn in_session<T: Send + 'static>(
    hub: State<'_, Arc<Hub>>,
    session: String,
    work: impl FnOnce(&str) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let hub = hub.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cwd = hub.cwd_of(&session).ok_or("That session is gone.")?;
        work(&cwd)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn review_read(hub: State<'_, Arc<Hub>>, session: String, path: String) -> Result<FileState, String> {
    in_session(hub, session, move |cwd| read(cwd, &path)).await
}

#[tauri::command]
pub async fn review_write(
    hub: State<'_, Arc<Hub>>,
    session: String,
    path: String,
    expected: Option<String>,
    content: Option<String>,
) -> Result<(), String> {
    in_session(hub, session, move |cwd| write(cwd, &path, expected.as_deref(), content.as_deref())).await
}

#[tauri::command]
pub async fn review_git_restore(
    hub: State<'_, Arc<Hub>>,
    session: String,
    path: String,
    expected: Option<String>,
) -> Result<(), String> {
    in_session(hub, session, move |cwd| git_restore(cwd, &path, expected.as_deref())).await
}

#[cfg(test)]
mod tests;
