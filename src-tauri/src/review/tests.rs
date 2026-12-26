use super::{git_restore, read, write};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("gd-review-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("work/src")).unwrap();
    dir
}

fn git(dir: &str, args: &[&str]) {
    let ok = Command::new("git").args(args).current_dir(dir).output().is_ok_and(|o| o.status.success());
    assert!(ok, "git {args:?}");
}

#[test]
fn reverts_in_a_plain_folder() {
    let dir = scratch("plain");
    let cwd = dir.join("work").to_string_lossy().into_owned();
    let file = dir.join("work/src/a.txt");
    fs::write(&file, "new\n").unwrap();

    let state = read(&cwd, "src/a.txt").unwrap();
    assert_eq!((state.content.as_deref(), state.git, state.tracked), (Some("new\n"), None, false));
    assert!(write(&cwd, "src/a.txt", Some("stale"), Some("old\n")).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "new\n");
    write(&cwd, "src/a.txt", Some("new\n"), Some("old\n")).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "old\n");
    // A file the agent created is deleted; an absolute path works too.
    write(&cwd, &file.to_string_lossy(), Some("old\n"), None).unwrap();
    assert!(!file.exists());
    // One it deleted comes back, with its folder.
    write(&cwd, "gone/deep/b.txt", None, Some("back")).unwrap();
    assert_eq!(fs::read_to_string(dir.join("work/gone/deep/b.txt")).unwrap(), "back");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn reverts_with_git_and_runs_no_hook() {
    let dir = scratch("repo");
    let cwd = dir.join("work").to_string_lossy().into_owned();
    git(&cwd, &["init", "-q"]);
    fs::write(dir.join("work/src/a.txt"), "committed\n").unwrap();
    git(&cwd, &["add", "src/a.txt"]);
    fs::write(dir.join("work/src/a.txt"), "agent\n").unwrap();
    fs::write(dir.join("work/src/new.txt"), "untracked\n").unwrap();

    // The session folder may be below the repository's top.
    let sub = dir.join("work/src").to_string_lossy().into_owned();
    let state = read(&sub, "a.txt").unwrap();
    assert_eq!((state.git.as_deref(), state.tracked), (Some("committed\n"), true));
    assert!(git_restore(&cwd, "src/a.txt", Some("stale")).is_err());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let hook = dir.join("work/.git/hooks/post-checkout");
        fs::write(&hook, "#!/bin/sh\ntouch hook-ran\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    git_restore(&cwd, "src/a.txt", Some("agent\n")).unwrap();
    assert_eq!(fs::read_to_string(dir.join("work/src/a.txt")).unwrap().replace("\r\n", "\n"), "committed\n");
    assert!(!dir.join("work/hook-ran").exists());
    assert!(!read(&cwd, "src/new.txt").unwrap().tracked);
    assert!(git_restore(&cwd, "src/new.txt", Some("untracked\n")).is_err());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn refuses_paths_outside_the_folder() {
    let dir = scratch("guard");
    let cwd = dir.join("work").to_string_lossy().into_owned();
    let secret = dir.join("secret.txt");
    fs::write(&secret, "keep").unwrap();
    fs::create_dir_all(dir.join("work/.git")).unwrap();
    fs::write(dir.join("work/.git/config"), "keep").unwrap();

    let outside = secret.to_string_lossy().into_owned();
    // mut is only used by the unix symlink cases below.
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut paths = vec!["../secret.txt", "src/../../secret.txt", outside.as_str(), ".git/config", ".GIT/config", ".git./config", "", "."];
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&dir, dir.join("work/up")).unwrap();
        std::os::unix::fs::symlink(&secret, dir.join("work/link.txt")).unwrap();
        std::os::unix::fs::symlink(dir.join("nowhere"), dir.join("work/dangling")).unwrap();
        paths.extend(["up/secret.txt", "up/new/file", "link.txt", "dangling", "dangling/file"]);
    }
    for path in paths {
        assert!(read(&cwd, path).is_err(), "read {path}");
        assert!(write(&cwd, path, Some("keep"), Some("lost")).is_err(), "write {path}");
        assert!(git_restore(&cwd, path, Some("keep")).is_err(), "restore {path}");
    }
    assert_eq!(fs::read_to_string(&secret).unwrap(), "keep");
    assert!(!dir.join("new").exists());
    assert!(read("relative", "a").is_err());
    let _ = fs::remove_dir_all(&dir);
}
