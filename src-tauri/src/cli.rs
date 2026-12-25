//! `--version` / `--help` (#182): answered on stdout before anything else starts.

#[derive(Debug, PartialEq, Eq)]
pub enum Flag {
    Version,
    Help,
}

/// Only the first argument counts, as with `--mcp-shim`. Anything else is a normal launch.
pub fn flag<S: AsRef<std::ffi::OsStr>>(first: Option<S>) -> Option<Flag> {
    match first?.as_ref().to_str()? {
        "--version" | "-V" => Some(Flag::Version),
        "--help" | "-h" => Some(Flag::Help),
        _ => None,
    }
}

pub fn text(flag: Flag, version: &str) -> String {
    match flag {
        Flag::Version => format!("Grok Desktop {version}"),
        Flag::Help => "Usage: grok-desktop [OPTION]\n\
                       \n\
                       Without an option, opens Grok Desktop.\n\
                       \n\
                       Options:\n  \
                         -h, --help     Print this help and exit\n  \
                         -V, --version  Print the version and exit"
            .to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_and_help_flags() {
        assert_eq!(flag(Some("--version")), Some(Flag::Version));
        assert_eq!(flag(Some("-V")), Some(Flag::Version));
        assert_eq!(flag(Some("--help")), Some(Flag::Help));
        assert_eq!(flag(Some("-h")), Some(Flag::Help));
    }

    #[test]
    fn everything_else_launches_as_before() {
        assert_eq!(flag(None::<&str>), None);
        for arg in ["--mcp-shim", "-v", "--Version", "--version=1", "version", "file.txt", ""] {
            assert_eq!(flag(Some(arg)), None, "{arg:?}");
        }
    }

    #[test]
    fn text_carries_the_given_version() {
        assert_eq!(text(Flag::Version, "1.0.0-alpha.8-dev.336"), "Grok Desktop 1.0.0-alpha.8-dev.336");
        let help = text(Flag::Help, "unused");
        assert!(help.starts_with("Usage: grok-desktop"));
        assert!(help.contains("--version") && help.contains("--help"));
    }
}
