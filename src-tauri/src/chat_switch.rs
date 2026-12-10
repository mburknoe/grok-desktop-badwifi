//! Instant chat switching (F-053). Opening a grok.com page from our sidebar used
//! to call `webview.navigate`, a full document load: HTML, ~250 scripts and
//! styles, React boot and sign-in checks on every switch (about 2 s on a normal
//! line, 9 to 15 s on a slow one, measured on gpu1). The old page stayed up with
//! no sign of change until the new document committed.
//!
//! When the pane is already on grok.com we route inside grok.com's own app
//! instead (`window.next.router.push`, the same thing its sidebar links do in
//! Chrome), so only the new conversation's data is fetched. A veil in the page
//! hides the old conversation at once and shows a quiet loading bar if the new
//! one takes longer than [`LOADER_DELAY_MS`]. It removes itself when the new
//! page has rendered, and after a hard cap, so it can never strand the pane.
//!
//! Anything else (pane not on grok.com, no router, script error) falls back to
//! the old full load. `GD_SWITCH_HARD=1` forces the old path (A/B and kill switch).
//! The script carries no IPC and reads nothing from the page.

use tauri::{Runtime, Url, Webview};

/// Show the loading bar only when the switch takes longer than this.
pub const LOADER_DELAY_MS: u32 = 150;
/// The veil never outlives this, whatever the page does.
const VEIL_CAP_MS: u32 = 15_000;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Mode {
    Soft,
    Hard,
}

/// grok.com app page we can route inside: https, grok.com or www, no userinfo or port.
pub fn on_grok_app(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(url.host_str().map(|h| h.to_ascii_lowercase()).as_deref(), Some("grok.com" | "www.grok.com"))
}

/// The in-app path for `target`, or None when it must not be routed softly.
/// Only plain paths: no query, no fragment, a short charset, no dot segments.
pub fn soft_path(target: &Url) -> Option<String> {
    if !on_grok_app(target) || target.query().is_some() || target.fragment().is_some() {
        return None;
    }
    let path = target.path();
    let ok_chars = path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_'));
    if !path.starts_with('/') || path.len() > 200 || !ok_chars || path.contains("//") {
        return None;
    }
    Some(path.to_string())
}

/// Script that routes the page to `path`, or does a full load of `full` if it can't.
pub fn soft_script(path: &str, full: &str) -> String {
    let p = serde_json::to_string(path).unwrap_or_else(|_| "\"/\"".into());
    let u = serde_json::to_string(full).unwrap_or_else(|_| "\"https://grok.com/\"".into());
    SOFT_SCRIPT
        .replace("__GD_PATH__", &p)
        .replace("__GD_FULL__", &u)
        .replace("__GD_DELAY__", &LOADER_DELAY_MS.to_string())
        .replace("__GD_CAP__", &VEIL_CAP_MS.to_string())
}

fn hard_forced() -> bool {
    std::env::var_os("GD_SWITCH_HARD").is_some_and(|v| v != "0")
}

/// Open `target` in the chat pane, routing in-app when possible.
pub fn open<R: Runtime>(webview: &Webview<R>, target: &Url) -> Result<Mode, String> {
    let current = webview.url().ok();
    let soft = (!hard_forced())
        .then(|| soft_path(target))
        .flatten()
        .filter(|_| current.as_ref().is_some_and(on_grok_app));
    if let Some(path) = soft {
        if webview.eval(soft_script(&path, target.as_str())).is_ok() {
            debug(|| format!("soft {path}"));
            return Ok(Mode::Soft);
        }
    }
    debug(|| format!("hard {}", target.path()));
    webview.navigate(target.clone()).map_err(|e| e.to_string())?;
    Ok(Mode::Hard)
}

fn debug(line: impl FnOnce() -> String) {
    if std::env::var_os("GD_DEBUG_SWITCH").is_some() {
        eprintln!("[switch] {}", line());
    }
}

/// In-page veil + router push. Placeholders are JSON literals or integers.
const SOFT_SCRIPT: &str = r##"(function(){
var P=__GD_PATH__,U=__GD_FULL__,DELAY=__GD_DELAY__,CAP=__GD_CAP__,SETTLE=600;
try{if(window.top!==window)return;}catch(e){return;}
var d=document,ID="gd-switch-veil";
function drop(){var v=d.getElementById(ID);if(v&&v.parentNode)v.parentNode.removeChild(v);var s=window.__gdSwitch;if(s){clearTimeout(s.t1);clearTimeout(s.t2);clearInterval(s.iv);window.__gdSwitch=null;}}
function veil(){
  drop();
  var host=d.querySelector("main")||d.body;if(!host||!d.body)return null;
  var r=host.getBoundingClientRect(),cs=getComputedStyle(d.body),bg=cs.backgroundColor;
  if(!bg||bg==="rgba(0, 0, 0, 0)"||bg==="transparent")bg=getComputedStyle(d.documentElement).backgroundColor||"#0a0a0a";
  var v=d.createElement("div");v.id=ID;v.setAttribute("aria-hidden","true");
  v.style.cssText="position:fixed;z-index:2147483646;pointer-events:none;margin:0;padding:0;border:0;"+
    "left:"+Math.max(0,r.left)+"px;top:"+Math.max(0,r.top)+"px;width:"+Math.max(0,Math.min(r.width,innerWidth))+"px;height:"+Math.max(0,Math.min(r.height,innerHeight))+"px;background:"+bg+";";
  var bar=d.createElement("div");
  bar.style.cssText="position:absolute;left:0;top:0;height:2px;width:30%;opacity:0;background:"+cs.color+";transition:opacity 180ms ease;";
  v.appendChild(bar);
  if(bar.animate)try{bar.animate([{transform:"translateX(-100%)"},{transform:"translateX(340%)"}],{duration:1100,iterations:Infinity,easing:"ease-in-out"});}catch(e){}
  d.body.appendChild(v);
  var s={t1:0,t2:0,iv:0};window.__gdSwitch=s;
  s.t1=setTimeout(function(){bar.style.opacity="0.35";},DELAY);
  s.t2=setTimeout(drop,CAP);
  return s;
}
function settle(s){
  var since=0,len=-1,still=0;
  s.iv=setInterval(function(){
    if(location.pathname!==P){if(Date.now()-s.start>CAP)drop();return;}
    if(!since)since=Date.now();
    // A conversation is ready when its first message is in. Other pages, or a
    // changed grok.com DOM: when the text has held still for a moment.
    if(d.querySelector('[id^="response-"],.user-message,.assistant-message')){drop();return;}
    var n=d.body?(d.body.innerText||"").length:0;
    if(n>0&&n===len)still+=40;else still=0;len=n;
    if(still>=SETTLE||Date.now()-since>4000)drop();
  },40);
}
function hard(){drop();try{location.assign(U);}catch(e){}}
try{
  if(location.pathname===P&&!location.search){drop();return;}
  var r=window.next&&window.next.router;
  if(!r||typeof r.push!=="function"){hard();return;}
  var s=veil();if(s){s.start=Date.now();settle(s);}
  r.push(P);
}catch(e){hard();}
})();"##;

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn soft_only_for_plain_grok_paths() {
        assert_eq!(soft_path(&u("https://grok.com/c/abc-123_x")).as_deref(), Some("/c/abc-123_x"));
        assert_eq!(soft_path(&u("https://www.grok.com/imagine")).as_deref(), Some("/imagine"));
        assert_eq!(soft_path(&u("https://grok.com/")).as_deref(), Some("/"));
        assert!(soft_path(&u("https://grok.com/?_s=usage")).is_none());
        assert!(soft_path(&u("https://grok.com/c/a#x")).is_none());
        assert!(soft_path(&u("https://accounts.x.ai/sign-in")).is_none());
        assert!(soft_path(&u("https://evilgrok.com/c/a")).is_none());
        assert!(soft_path(&u("http://grok.com/c/a")).is_none());
        assert!(soft_path(&u("https://grok.com:8443/c/a")).is_none());
        assert!(soft_path(&u("https://user@grok.com/c/a")).is_none());
        assert!(soft_path(&u("https://grok.com/c/%22quote")).is_none());
    }

    #[test]
    fn pane_must_be_on_grok() {
        assert!(on_grok_app(&u("https://grok.com/c/x")));
        assert!(on_grok_app(&u("https://WWW.grok.com/")));
        assert!(!on_grok_app(&u("https://accounts.x.ai/sign-in")));
        assert!(!on_grok_app(&u("about:blank")));
        assert!(!on_grok_app(&u("https://grok.com.evil.io/")));
    }

    #[test]
    fn script_embeds_json_literals_only() {
        let s = soft_script("/c/abc", "https://grok.com/c/abc");
        assert!(s.contains(r#"var P="/c/abc",U="https://grok.com/c/abc",DELAY=150,CAP=15000,SETTLE=600;"#));
        assert!(!s.contains("__GD_"));
        assert!(!s.contains("__TAURI"));
        // A quote or backslash can never break out of the literal.
        let odd = soft_script("/c/\"x\\", "https://grok.com/");
        assert!(odd.contains(r#"var P="/c/\"x\\","#));
    }

    #[test]
    fn script_always_has_a_way_out() {
        let s = soft_script("/c/a", "https://grok.com/c/a");
        // Hard cap, settle cap, and full-load fallback are all present.
        assert!(s.contains("s.t2=setTimeout(drop,CAP)"));
        assert!(s.contains("since>4000"));
        assert!(s.contains("location.assign(U)"));
        assert!(s.contains("pointer-events:none"));
    }
}
