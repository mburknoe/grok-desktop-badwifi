// Focus the lowest visible prompt on grok.com. Constant script; no page text is read back.
// keep=false takes focus. keep=true is a retry (F-073): a new page can draw its prompt
// late or replace it, so it leaves a text box that has focus, and does nothing once the
// person has clicked or typed in the page since the last keep=false.
(function (keep) {
  try { if (window.top !== window) return; } catch (e) { return; }
  var boxes = 'textarea,[contenteditable="true"],[role="textbox"]';
  if (!window.__gdFocusWatch) {
    window.__gdFocusWatch = true;
    var mark = function (event) { if (event.isTrusted) window.__gdTouched = true; };
    window.addEventListener("pointerdown", mark, true);
    window.addEventListener("keydown", mark, true);
  }
  if (!keep) window.__gdTouched = false;
  else {
    if (window.__gdTouched) return;
    var held = document.activeElement;
    if (held && held.matches("input," + boxes) && held.getClientRects().length) return;
  }
  var nodes = document.querySelectorAll(boxes);
  for (var i = nodes.length - 1; i >= 0; i--) {
    var el = nodes[i];
    if (el.disabled) continue;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    var s = window.getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none") continue;
    try { el.focus(); } catch (err) {}
    return;
  }
})
