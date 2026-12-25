// One find step that only stops on a match the reader can see. Shared by
// Settings/Terminal find (chatTools.ts) and the grok.com pane (chat_tools.rs
// includes this file in its script, without the `export`).

/** Step window.find until the match is visible. False, with no selection, when none is. */
export function gdFindStep(q, back, frames) {
  // True when some of the match is on screen and not clipped away.
  function shown(range) {
    if (range.collapsed) return false; // a match inside a form field, such as the find box
    var node = range.startContainer;
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })) return false;
    // WebKit gives text in a closed <details> a box, though it is not painted.
    for (var d = el.closest("details:not([open])"); d; d = d.parentElement && d.parentElement.closest("details:not([open])")) {
      var summary = d.querySelector(":scope > summary");
      if (!summary || !summary.contains(el)) return false;
    }
    var width = document.documentElement.clientWidth || window.innerWidth;
    var height = document.documentElement.clientHeight || window.innerHeight;
    var box = range.getBoundingClientRect();
    if (box.bottom <= 0 || box.right <= 0 || box.top >= height || box.left >= width) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
      box = range.getBoundingClientRect();
    }
    var left = Math.max(box.left, 0), top = Math.max(box.top, 0);
    var right = Math.min(box.right, width), bottom = Math.min(box.bottom, height);
    // Clip to overflow ancestors. Positioned boxes escape those that do not contain them.
    var escaped = "";
    for (var a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      var style = getComputedStyle(a);
      if (escaped === "absolute" && style.position === "static" && style.transform === "none") continue;
      if (escaped === "fixed" && style.transform === "none") continue;
      escaped = style.position === "absolute" || style.position === "fixed" ? style.position : "";
      if (style.display === "inline" || style.display === "contents") continue;
      var frame = a.getBoundingClientRect();
      if (style.overflowX !== "visible") {
        left = Math.max(left, frame.left);
        right = Math.min(right, frame.right);
      }
      if (style.overflowY !== "visible") {
        top = Math.max(top, frame.top);
        bottom = Math.min(bottom, frame.bottom);
      }
    }
    // Screen-reader-only text sits in a 1px box.
    return right - left >= 2 && bottom - top >= 2;
  }

  var sel = window.getSelection && window.getSelection();
  var first = null;
  var restarted = false;
  // The cap ends the walk when every match is in a form field.
  for (var i = 0; i < 500; i++) {
    if (!window.find(q, false, back, true, false, frames, false)) {
      // Stepping back from a match in a form field, WebKit neither moves on nor
      // wraps. Start once more from the end.
      if (restarted || !sel || !sel.rangeCount || !sel.getRangeAt(0).collapsed) break;
      sel.removeAllRanges();
      restarted = true;
      continue;
    }
    if (!sel || !sel.rangeCount) continue;
    var range = sel.getRangeAt(0);
    if (shown(range)) return true;
    if (range.collapsed) continue;
    // Back at the first hidden match: the whole page has been tried.
    if (first && first.node === range.startContainer && first.offset === range.startOffset) break;
    if (!first) first = { node: range.startContainer, offset: range.startOffset };
  }
  if (sel) sel.removeAllRanges();
  return false;
}

/** Paint the match, or with null remove the paint. */
export function gdFindPaint(range) {
  document.querySelectorAll("[data-gd-find]").forEach(function (el) {
    el.removeAttribute("data-gd-find");
  });
  var marks = window.CSS && CSS.highlights;
  if (marks) marks.delete("gd-find");
  if (!range) return;
  if (marks) marks.set("gd-find", new Highlight(range));
  // WebKitGTK paints no highlight on a button's own text, so mark the button.
  var el = range.startContainer.parentElement;
  if (el && el.tagName === "BUTTON") el.setAttribute("data-gd-find", "");
}
