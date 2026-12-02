//! Navigation policy for the grok.com webview.
//! Allow grok.com, x.ai, x.com and sign-in hosts inside the app; everything else
//! opens in the system browser.
//!
//! `on_navigation` and `on_new_window` do not share one list. WebKitGTK reports
//! sub-frame loads to `on_navigation` with no frame bit, so embedded Stripe and
//! captcha hosts are allowed there. `on_new_window` (window.open / target=_blank)
//! is narrower: only grok.com and the sign-in hosts. A Stripe or captcha host
//! must not replace the chat pane.

use tauri::Url;

/// Hosts a sub-frame or a top-level navigation may load inside the chat webview.
const NAV_DOMAINS: &[&str] = &[
    "grok.com",
    "x.ai",
    "x.com",
    "twitter.com",               // legacy X sign-in redirects
    "accounts.google.com",       // Google sign-in
    "accounts.youtube.com",      // occasional Google account redirect
    "appleid.apple.com",         // Apple sign-in
    "idmsa.apple.com",           // Apple ID service
    "gsa.apple.com",
    "challenges.cloudflare.com", // bot check during sign-in
    // Cookie chain after a successful login: accounts.x.ai/cookie-chain redirects
    // (top-level) through these auth hosts to set the session cookie on each, then
    // back to accounts.x.ai and grok.com. Blocking any hop leaves the Log in button
    // spinning forever. Exact hosts, not their parent domains.
    "auth.grokusercontent.com",
    "auth.cursor.com",
    // Third-party frames grok.com embeds. Not allowed as popups (see POPUP_DOMAINS).
    "stripe.com",
    "stripe.network",
    "www.google.com", // reCAPTCHA
    "gstatic.com",
    "recaptcha.net",
    "hcaptcha.com", // grok.com CSP frame-src; checkbox is an iframe, not a popup
];

/// Hosts `window.open` / target=_blank may load in the chat pane. Everything else
/// is handed to the system browser. Kept narrow on purpose.
const POPUP_DOMAINS: &[&str] = &[
    "grok.com",
    "x.ai",
    "x.com",
    "twitter.com",
    "accounts.google.com",
    "accounts.youtube.com",
    "appleid.apple.com",
    "idmsa.apple.com",
    "gsa.apple.com",
    "challenges.cloudflare.com",
];

fn host_in(host: &str, domains: &[&str]) -> bool {
    let host = host.to_ascii_lowercase();
    domains.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

pub fn host_allowed(host: &str) -> bool {
    host_in(host, NAV_DOMAINS)
}

pub fn popup_host_allowed(host: &str) -> bool {
    host_in(host, POPUP_DOMAINS)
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

fn decide_with(url: &Url, https_ok: impl Fn(&str) -> bool) -> Decision {
    match url.scheme() {
        // about:blank is used by popups/sign-in flows before they navigate.
        // on_new_window must not navigate the chat pane to it (see layout.rs).
        // about:srcdoc is the frame Cloudflare Turnstile builds inside its challenge
        // iframe. WebKitGTK reports it to on_navigation; blocking it leaves the
        // widget on "Verifying..." forever. It carries inline content from its
        // parent frame only, so it cannot load a remote page.
        "about" if matches!(url.as_str(), "about:blank" | "about:srcdoc") => Decision::Allow,
        "https" => match url.host_str() {
            Some(h) if https_ok(h) => Decision::Allow,
            Some(_) => Decision::External,
            None => Decision::Block,
        },
        "http" | "mailto" => Decision::External,
        _ => Decision::Block,
    }
}

pub fn decide(url: &Url) -> Decision {
    decide_with(url, host_allowed)
}

/// Narrower than [`decide`]. Used only for `on_new_window`.
pub fn decide_popup(url: &Url) -> Decision {
    decide_with(url, popup_host_allowed)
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
    fn allows_login_cookie_chain_hops() {
        assert_eq!(d("https://accounts.x.ai/cookie-chain?q=x"), Decision::Allow);
        assert_eq!(d("https://auth.grokusercontent.com/set-cookie?q=x"), Decision::Allow);
        assert_eq!(d("https://auth.grok.com/set-cookie?q=x"), Decision::Allow);
        assert_eq!(d("https://auth.cursor.com/set-cookie?q=x"), Decision::Allow);
        // Only the auth hosts, not the whole parent domains.
        assert_eq!(d("https://www.cursor.com/"), Decision::External);
        assert_eq!(d("https://grokusercontent.com/"), Decision::External);
    }

    #[test]
    fn sends_others_to_system_browser() {
        assert_eq!(d("https://example.com/"), Decision::External);
        assert_eq!(d("http://grok.com/"), Decision::External);
        assert_eq!(d("https://evilgrok.com/"), Decision::External);
        assert_eq!(d("https://grok.com.evil.io/"), Decision::External);
    }

    #[test]
    fn allows_about_frames_turnstile_needs() {
        assert_eq!(d("about:blank"), Decision::Allow);
        assert_eq!(d("about:srcdoc"), Decision::Allow);
        assert_eq!(d("about:config"), Decision::Block);
    }

    #[test]
    fn blocks_odd_schemes() {
        assert_eq!(d("file:///etc/passwd"), Decision::Block);
        assert_eq!(d("javascript:alert(1)"), Decision::Block);
        assert_eq!(d("tauri://localhost/"), Decision::Block);
    }

    #[test]
    fn popup_list_is_narrower_than_navigation() {
        let p = |s: &str| decide_popup(&Url::parse(s).unwrap());
        // Frames grok.com embeds may load, but must not take over the pane via window.open.
        assert_eq!(d("https://js.stripe.com/v3"), Decision::Allow);
        assert_eq!(p("https://js.stripe.com/v3"), Decision::External);
        assert_eq!(d("https://www.google.com/recaptcha/api2"), Decision::Allow);
        assert_eq!(p("https://www.google.com/recaptcha/api2"), Decision::External);
        assert_eq!(d("https://www.gstatic.com/recaptcha/releases/x"), Decision::Allow);
        assert_eq!(p("https://www.gstatic.com/recaptcha/releases/x"), Decision::External);
        assert_eq!(d("https://newassets.hcaptcha.com/captcha/v1"), Decision::Allow);
        assert_eq!(p("https://newassets.hcaptcha.com/captcha/v1"), Decision::External);
        // Sign-in hosts stay inside for both navigations and popups.
        assert_eq!(p("https://accounts.google.com/o/oauth2/v2/auth"), Decision::Allow);
        assert_eq!(p("https://idmsa.apple.com/appleauth"), Decision::Allow);
        assert_eq!(p("https://challenges.cloudflare.com/cdn-cgi/challenge"), Decision::Allow);
        assert_eq!(p("https://example.com/"), Decision::External);
        assert_eq!(p("javascript:alert(1)"), Decision::Block);
    }
}
