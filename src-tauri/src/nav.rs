//! Navigation policy for the grok.com webview.
//! Allow grok.com, x.ai, x.com and sign-in hosts inside the app; everything else
//! opens in the system browser.

use tauri::Url;

/// Exact hosts or registrable domains (matches the domain and any subdomain).
const ALLOWED_DOMAINS: &[&str] = &[
    "grok.com",
    "x.ai",
    "x.com",
    "twitter.com",              // legacy X sign-in redirects
    "accounts.google.com",      // Google sign-in
    "appleid.apple.com",        // Apple sign-in
    "challenges.cloudflare.com",// bot check
    // Third-party frames grok.com embeds (payments, captcha). Allowed so sub-frames load;
    // WebKitGTK gives on_navigation no way to tell frames from top-level loads.
    "stripe.com",
    "stripe.network",
    "www.google.com",           // reCAPTCHA
    "gstatic.com",
];

pub fn host_allowed(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    ALLOWED_DOMAINS
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Load inside the app.
    Allow,
    /// Hand to the system browser.
    External,
    /// Drop silently (non-web schemes).
    Block,
}

pub fn decide(url: &Url) -> Decision {
    match url.scheme() {
        // about:blank is used by popups/sign-in flows before they navigate.
        "about" if url.as_str() == "about:blank" => Decision::Allow,
        "https" => match url.host_str() {
            Some(h) if host_allowed(h) => Decision::Allow,
            Some(_) => Decision::External,
            None => Decision::Block,
        },
        "http" | "mailto" => Decision::External,
        _ => Decision::Block,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> Decision {
        decide(&Url::parse(s).unwrap())
    }

    #[test]
    fn allows_core_and_auth_hosts() {
        assert_eq!(d("https://grok.com/"), Decision::Allow);
        assert_eq!(d("https://accounts.x.ai/sign-in"), Decision::Allow);
        assert_eq!(d("https://x.com/i/oauth2/authorize"), Decision::Allow);
        assert_eq!(d("https://accounts.google.com/o/oauth2"), Decision::Allow);
        assert_eq!(d("https://appleid.apple.com/auth"), Decision::Allow);
    }

    #[test]
    fn sends_others_to_system_browser() {
        assert_eq!(d("https://example.com/"), Decision::External);
        assert_eq!(d("http://grok.com/"), Decision::External);
        assert_eq!(d("https://evilgrok.com/"), Decision::External);
        assert_eq!(d("https://grok.com.evil.io/"), Decision::External);
    }

    #[test]
    fn blocks_odd_schemes() {
        assert_eq!(d("file:///etc/passwd"), Decision::Block);
        assert_eq!(d("javascript:alert(1)"), Decision::Block);
        assert_eq!(d("tauri://localhost/"), Decision::Block);
    }
}
