use super::*;
use std::io::{BufRead, BufReader, Write};

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("gd-f040-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Scratch(dir)
    }
    fn write(&self, rel: &str, body: &str) -> PathBuf {
        // Part by part, so Windows gets one kind of separator.
        let file = rel.split('/').fold(self.0.clone(), |p, part| p.join(part));
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, body).unwrap();
        file
    }
    fn program(&self, rel: &str, body: &str) -> PathBuf {
        let file = self.write(rel, body);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        }
        file
    }
    fn path(&self) -> &OsStr {
        self.0.as_os_str()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn builtin(id: &str) -> AgentDef {
    builtins().into_iter().find(|d| d.id == id).unwrap()
}

const MANIFEST: &str = r#"{"schema":1,"id":"auggie","name":"Auggie","command":"auggie","args":["--acp"],
  "env":{"AUGGIE_MODE":"acp"},"envPassthrough":["AUGMENT_TOKEN_NAME"],"install":"npm i -g auggie","docs":"https://example.com/a"}"#;

const LAUNCHES: [(&str, &str); 10] = [
    ("grok", "grok agent --no-leader stdio"),
    ("claude", "claude-agent-acp"),
    ("codex", "codex-acp"),
    ("gemini", "gemini --acp"),
    ("copilot", "copilot --acp"),
    ("cursor", "cursor-agent acp"),
    ("opencode", "opencode acp"),
    ("goose", "goose acp"),
    ("qwen", "qwen --acp"),
    ("kimi", "kimi acp"),
];

#[test]
fn builtins_launch_exactly_as_documented_and_never_auto_approve() {
    let defs = builtins();
    let lines: Vec<(&str, String)> =
        defs.iter().map(|d| (d.id.as_str(), [vec![d.command.clone()], d.args.clone()].concat().join(" "))).collect();
    assert_eq!(lines, LAUNCHES.map(|(id, line)| (id, line.to_string())));
    for def in &defs {
        assert!(!def.name.is_empty() && !def.install.is_empty() && !def.sign_in.is_empty(), "{}", def.id);
        assert!(def.docs.starts_with("https://"), "{}", def.id);
        let argv = def.args.join(" ");
        assert!(!argv.contains("approve") && !argv.contains("yolo") && !argv.contains("npx"), "{}", def.id);
    }
}

#[test]
fn detection_reports_found_or_missing_and_keeps_argv_fixed() {
    let dir = Scratch::new("detect");
    for def in builtins() {
        assert_eq!(resolve(&def, "", dir.path(), false), Err(Unresolved::Missing));
        let file = dir.program(&def.command, "#!/bin/sh\n");
        let launch = resolve(&def, "", dir.path(), false).unwrap();
        assert_eq!((launch.program, launch.found), (file.clone(), file));
        assert_eq!(launch.args, def.args);
    }
}

#[cfg(unix)]
#[test]
fn detection_skips_files_that_cannot_run_and_relative_path_entries() {
    let dir = Scratch::new("noexec");
    dir.write("codex-acp", "#!/bin/sh\n");
    assert_eq!(resolve(&builtin("codex"), "", dir.path(), false), Err(Unresolved::Missing));
    // "." would be a different folder for the app and for the agent.
    assert_eq!(resolve(&builtin("codex"), "", OsStr::new(".:relative"), false), Err(Unresolved::Missing));
}

#[test]
fn an_override_is_used_or_reported_but_never_replaced_by_path() {
    let dir = Scratch::new("override");
    dir.program("on-path/gemini", "#!/bin/sh\n");
    let other = dir.program("else/gemini-nightly", if cfg!(windows) { "" } else { "#!/bin/sh\n" });
    let path = dir.0.join("on-path").into_os_string();
    if !cfg!(windows) {
        let launch = resolve(&builtin("gemini"), &other.to_string_lossy(), &path, false).unwrap();
        assert_eq!(launch.program, other);
        assert_eq!(launch.args, ["--acp"]);
    }
    for bad in ["gemini", "/nope/gemini", "line\nbreak"] {
        let result = resolve(&builtin("gemini"), bad, &path, false);
        assert!(matches!(result, Err(Unresolved::Unusable(_))), "{bad}");
    }
}

#[test]
fn manifest_validation() {
    let def = parse_manifest(MANIFEST.as_bytes()).unwrap();
    assert_eq!((def.id.as_str(), def.command.as_str(), def.args.len(), def.builtin), ("auggie", "auggie", 1, false));
    assert_eq!(def.hash.len(), 64);
    let with = |from: &str, to: &str| parse_manifest(MANIFEST.replace(from, to).as_bytes()).map(|_| ()).unwrap_err();
    assert_eq!(parse_manifest(b"{").unwrap_err(), "not json");
    assert_eq!(parse_manifest(b"[]").unwrap_err(), "not json");
    assert_eq!(with("\"schema\":1", "\"schema\":2"), "bad schema");
    assert_eq!(with("\"id\":\"auggie\"", "\"id\":\"Aug gie\""), "bad id");
    assert_eq!(with("\"id\":\"auggie\"", "\"id\":\"claude\""), "built-in id");
    assert_eq!(with("\"name\":\"Auggie\"", "\"name\":\"<b>\""), "bad name");
    // A relative command would run a file from the project folder.
    for command in ["./auggie", "bin/auggie", "..", "-c", "auggie --acp", ""] {
        assert_eq!(with("\"command\":\"auggie\"", &format!("\"command\":\"{command}\"")), "bad command", "{command}");
    }
    assert_eq!(with("[\"--acp\"]", "[\"a\\nb\"]"), "bad args");
    assert_eq!(with("[\"--acp\"]", "[\"safe\\u202etxt\"]"), "bad args");
    assert_eq!(with("[\"--acp\"]", "\"--acp\""), "bad args");
    assert_eq!(with("\"AUGGIE_MODE\"", "\"A=B\""), "bad env");
    assert_eq!(with("\"AUGMENT_TOKEN_NAME\"", "\"1BAD\""), "bad env");
    assert_eq!(with("https://example.com/a", "file:///etc/passwd"), "bad link");
    assert_eq!(with("\"schema\":1", "\"schema\":1,\"shell\":true"), "unknown field");
}

#[test]
fn a_bad_manifest_becomes_a_note() {
    let dir = Scratch::new("notes");
    dir.write("a-good.json", MANIFEST);
    dir.write("b-again.json", MANIFEST);
    dir.write("c-bad.json", "{");
    dir.write("d-huge.json", &" ".repeat(MAX_MANIFEST + 1));
    dir.write("readme.txt", "ignored");
    let (agents, notes) = manifests_from_dir(&dir.0);
    assert_eq!(agents.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["auggie"]);
    let said: Vec<String> = notes.iter().map(|n| format!("{} {}", n.file, n.reason)).collect();
    assert_eq!(said, ["b-again.json duplicate id", "c-bad.json not json", "d-huge.json too large"]);
}

#[test]
fn an_unapproved_manifest_never_spawns_and_an_edit_asks_again() {
    let config = Scratch::new("approve");
    let bin = Scratch::new("approve-bin");
    bin.program(if cfg!(windows) { "auggie.exe" } else { "auggie" }, "#!/bin/sh\n");
    config.write("agents/auggie.json", MANIFEST);
    let prepare = || prepare_from(&config.0, "auggie", None, bin.path(), cfg!(windows));
    assert!(prepare().err().unwrap().contains("waiting for your approval"));

    let def = load(&config.0).defs.pop().unwrap();
    let mut settings = Settings::default();
    assert!(approve(&def, &mut settings, "0000").is_err(), "the dialog showed something else");
    approve(&def, &mut settings, &def.hash).unwrap();
    write_settings(&config.0, &settings).unwrap();
    let ready = prepare().unwrap();
    assert_eq!(ready.launch.args, ["--acp"]);
    assert_eq!(ready.env.get("AUGGIE_MODE").map(String::as_str), Some("acp"));

    config.write("agents/auggie.json", &MANIFEST.replace("[\"--acp\"]", "[\"--acp\",\"--yolo\"]"));
    assert!(prepare().err().unwrap().contains("waiting for your approval"));
    assert!(prepare_from(&config.0, "nobody", None, bin.path(), false).is_err());
}

#[test]
fn the_default_falls_back_when_it_cannot_be_used() {
    let mut defs = builtins();
    defs.push(parse_manifest(MANIFEST.as_bytes()).unwrap());
    let mut settings = Settings::default();
    assert_eq!(effective_default(&defs, &settings), "grok");
    settings.default = "claude".into();
    assert_eq!(effective_default(&defs, &settings), "claude");
    settings.off.insert("claude".into());
    assert_eq!(effective_default(&defs, &settings), "grok");
    // Not approved yet.
    settings.default = "auggie".into();
    assert_eq!(effective_default(&defs, &settings), "grok");
    settings.off.insert("grok".into());
    assert_eq!(effective_default(&defs, &settings), "codex");
}

#[test]
fn settings_round_trip_and_a_broken_file_is_ignored() {
    let dir = Scratch::new("settings");
    let mut settings = Settings { default: "qwen".into(), ..Default::default() };
    settings.paths.insert("qwen".into(), "/opt/qwen".into());
    write_settings(&dir.0, &settings).unwrap();
    let back = read_settings(&dir.0);
    assert_eq!((back.default.as_str(), back.paths.len()), ("qwen", 1));
    dir.write(SETTINGS_FILE, "{nope");
    assert!(read_settings(&dir.0).default.is_empty());
}

/// What `npm install -g` writes on Windows: the output of npm's own cmd-shim,
/// copied verbatim (LF turned into CRLF).
fn npm_shim(flags: &str, script: &str) -> String {
    r#"@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\node.exe" (
  SET "_prog=%dp0%\node.exe"
) ELSE (
  SET "_prog=node"
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & set PATHEXT=%PATHEXT:;.JS;=;% & "%_prog%" FLAGS "%dp0%\SCRIPT" %*
"#
    .replace("FLAGS", flags)
    .replace("SCRIPT", script)
    .replace('\n', "\r\n")
}

/// npm 9 and 10 set PATHEXT inside the ELSE branch instead.
fn npm10_shim(script: &str) -> String {
    npm_shim("", script)
        .replace("set PATHEXT=%PATHEXT:;.JS;=;% & ", "")
        .replace("SET \"_prog=node\"\r\n", "SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n")
}

/// The layout older npm releases wrote.
fn old_shim(script: &str) -> String {
    format!(
        "@IF EXIST \"%~dp0\\node.exe\" (\r\n  \"%~dp0\\node.exe\"  \"%~dp0\\{script}\" %*\r\n) ELSE (\r\n  @SETLOCAL\r\n  \
         @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  \"%~dp0\\{script}\" %*\r\n)\r\n"
    )
}

/// Copied from the claude-agent-acp.cmd that `npm install -g` wrote
/// with npm 11.17 (cmd-shim 8) on Windows, with CRLF turned into LF. prime-agent.cmd on the same PC has the
/// same layout.
const REAL_NPM11_SHIM: &str = r#"@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\node.exe" (
  SET "_prog=%dp0%\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\node_modules\@agentclientprotocol\claude-agent-acp\dist\index.js" %*
"#;

#[test]
fn the_shim_real_npm_11_writes_on_windows_resolves() {
    let dir = Scratch::new("realshim");
    let script = script_in(&dir).to_string_lossy().into_owned();
    let node = dir.write("node.exe", "");
    let real = REAL_NPM11_SHIM.replace('\n', "\r\n");
    // cmd-shim 9.0.2 and later move the PATHEXT line onto the start line.
    let v9 = real
        .replace("  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n", "")
        .replace("& \"%_prog%\"", "& set PATHEXT=%PATHEXT:;.JS;=;% & \"%_prog%\"");
    assert!(!v9.contains("  SET PATHEXT") && v9.contains("& set PATHEXT=%PATHEXT:;.JS;=;% & "));
    // CRLF as npm writes it, and LF.
    let lf = |s: &str| s.replace("\r\n", "\n");
    for body in [real.clone(), v9.clone(), lf(&real), lf(&v9)] {
        dir.write("claude-agent-acp.cmd", &body);
        let launch = resolve(&builtin("claude"), "", dir.path(), true).unwrap();
        assert_eq!((launch.program, launch.args), (node.clone(), vec![script.clone()]));
    }
    // The same layout with another target (prime-agent.cmd on the same PC).
    let prime = "node_modules\\prime-agent\\dist\\bundle\\cli.js";
    dir.write(&prime.replace('\\', "/"), "// stub");
    dir.write("prime-agent.cmd", &real.replace(SCRIPT, prime));
    let launch = resolve_shim(&dir.0.join("prime-agent.cmd"), dir.path(), true).unwrap();
    assert_eq!(launch.args, [["node_modules", "prime-agent", "dist", "bundle", "cli.js"].iter().fold(dir.0.clone(), |p, part| p.join(part)).to_string_lossy().into_owned()]);
    // Changing the PATHEXT line into something else is still refused.
    dir.write("claude-agent-acp.cmd", &real.replace("SET PATHEXT=", "SET NODE_OPTIONS=--require=x & SET PATHEXT="));
    assert!(resolve(&builtin("claude"), "", dir.path(), true).is_err());
}

const SCRIPT: &str = "node_modules\\@agentclientprotocol\\claude-agent-acp\\dist\\index.js";

fn script_in(dir: &Scratch) -> PathBuf {
    dir.write("node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js", "// stub")
}

#[test]
fn npm_shims_resolve_to_node_and_a_fixed_argv() {
    let dir = Scratch::new("shim");
    let script = script_in(&dir).to_string_lossy().into_owned();
    let node = dir.write("node.exe", "");
    for body in [npm_shim("", SCRIPT), npm10_shim(SCRIPT), old_shim(SCRIPT)] {
        let shim = dir.write("claude-agent-acp.cmd", &body);
        let launch = resolve(&builtin("claude"), "", dir.path(), true).unwrap();
        assert_eq!(launch.program, node);
        assert_eq!(launch.args, std::slice::from_ref(&script));
        assert_eq!(launch.found, shim);
    }
    // Shebang flags stay in front of the script; the agent's own arguments follow it.
    dir.write("gemini.cmd", &npm_shim("--no-warnings=DEP0040", SCRIPT));
    let launch = resolve(&builtin("gemini"), "", dir.path(), true).unwrap();
    assert_eq!(launch.args, ["--no-warnings=DEP0040", script.as_str(), "--acp"]);
    // A saved path to the shim goes through the same resolution.
    let saved = dir.0.join("gemini.cmd");
    assert_eq!(resolve(&builtin("gemini"), &saved.to_string_lossy(), OsStr::new(""), true).unwrap().program, node);
}

#[test]
fn shims_that_are_not_plain_npm_are_refused() {
    let dir = Scratch::new("badshim");
    script_in(&dir);
    dir.write("node.exe", "");
    let good = npm_shim("", SCRIPT);
    let bad = [
        "@echo off\r\ncalc.exe\r\n".to_string(),
        format!("{good}del /q *\r\n"),
        good.replace("%*", "%* & calc.exe"),
        good.replace("SETLOCAL\r\n", "SETLOCAL\r\n@SET NODE_PATH=C:\\x\r\n"),
        npm_shim("", "..\\outside.js"),
        npm_shim("", "node_modules\\%EVIL%.js"),
        npm_shim("-e \"process.exit()\"", SCRIPT),
        npm_shim("", "node_modules\\missing.js"),
        format!("{}{}", old_shim(SCRIPT), "node  \"%~dp0\\node.exe\" %*\r\n"),
        "@echo off\r\n".to_string(),
        "x".repeat(MAX_SHIM + 1),
    ];
    for body in bad {
        dir.write("claude-agent-acp.cmd", &body);
        let result = resolve(&builtin("claude"), "", dir.path(), true);
        assert!(matches!(&result, Err(Unresolved::Unusable(why)) if why.contains("claude-agent-acp.cmd")), "{body:?} {result:?}");
    }
}

#[test]
fn a_shim_without_node_says_so_and_exe_files_win_where_they_should() {
    let dir = Scratch::new("nonode");
    script_in(&dir);
    dir.write("claude-agent-acp.cmd", &npm_shim("", SCRIPT));
    let result = resolve(&builtin("claude"), "", dir.path(), true);
    assert!(matches!(result, Err(Unresolved::Unusable(why)) if why.contains("Node.js")));

    // F-029: grok.exe anywhere on PATH beats a shim found earlier.
    dir.write("a/grok.cmd", &npm_shim("", SCRIPT));
    let exe = dir.write("b/grok.exe", "");
    let path = std::env::join_paths([dir.0.join("a"), dir.0.join("b")]).unwrap();
    assert_eq!(resolve(&builtin("grok"), "", &path, true).unwrap().program, exe);
    // Other agents follow PATH order, but skip a shim that cannot be used.
    dir.write("a/codex-acp.bat", "@echo off\r\ncalc\r\n");
    let exe = dir.write("b/codex-acp.exe", "");
    assert_eq!(resolve(&builtin("codex"), "", &path, true).unwrap().program, exe);
}

/// A stand-in agent: answers the handshake and reports how it was started.
const STUB: &str = r#"#!/usr/bin/env node
const readline = require("node:readline");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  const result = method === "initialize"
    ? { protocolVersion: 1, agentCapabilities: { loadSession: false }, argv: process.argv.slice(2), mode: process.env.AUGGIE_MODE ?? null }
    : { sessionId: "stub-1" };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
});
"#;

/// Start through the real supervisor command and do `initialize` + `session/new`.
fn handshake(prepared: &Prepared, cwd: &Path) -> (Value, Value) {
    let mut child = crate::terminal::spawn(crate::terminal::command_for(prepared, cwd)).expect("stub starts");
    let mut stdin = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut ask = |id: u32, method: &str| -> Value {
        writeln!(stdin, "{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"{method}\"}}").unwrap();
        let line = lines.next().expect("a reply").unwrap();
        serde_json::from_str::<Value>(&line).unwrap()["result"].clone()
    };
    let init = ask(1, "initialize");
    let session = ask(2, "session/new");
    let _ = child.kill();
    let _ = child.wait();
    (init, session)
}

fn node_dir() -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    path_dirs(&current_path()).find(|d| d.join(name).is_file())
}

/// Every built-in, installed as a stub the way npm would install it here
/// (a `.cmd` shim on Windows, an executable script elsewhere), starts and talks.
#[test]
fn every_builtin_launches_a_stub_and_completes_the_handshake() {
    let Some(node) = node_dir() else {
        eprintln!("skipped: node is not on PATH");
        return;
    };
    let config = Scratch::new("stub-config");
    let bin = Scratch::new("stub-bin");
    for def in builtins() {
        if cfg!(windows) {
            let script = format!("node_modules\\{}\\cli.js", def.id);
            bin.write(&format!("node_modules/{}/cli.js", def.id), STUB);
            bin.write(&format!("{}.cmd", def.command), &npm_shim("", &script));
        } else {
            bin.program(&def.command, STUB);
        }
    }
    let path = std::env::join_paths([bin.0.clone(), node]).unwrap();
    for def in builtins() {
        // Only the stub directory is searched for the agent: a real CLI on this
        // machine is never started.
        let prepared = prepare_from(&config.0, &def.id, None, &path, cfg!(windows)).unwrap();
        assert!(prepared.launch.found.starts_with(&bin.0), "{}", def.id);
        let (init, session) = handshake(&prepared, &config.0);
        assert_eq!(init["argv"], serde_json::json!(def.args), "{}", def.id);
        assert_eq!(session["sessionId"], "stub-1", "{}", def.id);
    }

    // An approved manifest gets its literal env.
    config.write("agents/auggie.json", MANIFEST);
    if cfg!(windows) {
        bin.write("node_modules/auggie/cli.js", STUB);
        bin.write("auggie.cmd", &npm_shim("", "node_modules\\auggie\\cli.js"));
    } else {
        bin.program("auggie", STUB);
    }
    let def = load(&config.0).defs.pop().unwrap();
    let mut settings = Settings::default();
    approve(&def, &mut settings, &def.hash).unwrap();
    write_settings(&config.0, &settings).unwrap();
    let prepared = prepare_from(&config.0, "auggie", None, &path, cfg!(windows)).unwrap();
    let (init, _) = handshake(&prepared, &config.0);
    assert_eq!((&init["argv"], &init["mode"]), (&serde_json::json!(["--acp"]), &serde_json::json!("acp")));
}

