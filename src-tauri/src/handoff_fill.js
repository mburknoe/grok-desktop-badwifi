// F-043 "Send to Chat". The one change this makes to grok.com is the content of
// the message box. It never clicks, submits, sends a key or presses Send: the
// person does that. `text` arrives as a JSON string literal appended by Rust.
(function (text) {
  function done(status) {
    return JSON.stringify({ status: status });
  }
  try {
    if (window.top !== window) return done("offhost");
    var host = String(location.hostname || "").toLowerCase();
    if (location.protocol !== "https:" || (host !== "grok.com" && host !== "www.grok.com")) return done("offhost");

    var usable = function (el) {
      if (el.disabled || el.readOnly) return false;
      if (el.closest('[role="dialog"],[aria-modal="true"],dialog,nav,aside,[role="search"],[aria-hidden="true"]')) return false;
      var rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      var style = window.getComputedStyle(el);
      return style.visibility !== "hidden" && style.display !== "none";
    };
    var nodes = document.querySelectorAll('textarea,[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]');
    var box = null;
    // The message box is the last one on the page.
    for (var i = nodes.length - 1; i >= 0 && !box; i--) if (usable(nodes[i])) box = nodes[i];
    if (!box) return done("nocomposer");
    var changed = function () {
      box.dispatchEvent(new window.Event("input", { bubbles: true }));
    };

    if (box.tagName === "TEXTAREA") {
      var before = box.value;
      // What the person typed stays; ours goes after a blank line.
      var gap = !before.trim() || /\n\n$/.test(before) ? "" : /\n$/.test(before) ? "\n" : "\n\n";
      var next = (before.trim() ? before : "") + gap + text;
      // The native setter, so the page's framework notices the new value.
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(box, next);
      changed();
      return done(box.value === next ? "ok" : "failed");
    }

    var lines = text.split("\n");
    // A TipTap editor: add paragraphs of plain text through its own model.
    var editor = box.editor;
    if (editor && editor.commands && editor.state && editor.state.doc) {
      var blocks = lines.map(function (line) {
        return line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" };
      });
      var size = editor.state.doc.content.size;
      var added = editor.isEmpty
        ? editor.commands.insertContentAt({ from: 0, to: size }, blocks)
        : editor.commands.insertContentAt(size, [{ type: "paragraph" }].concat(blocks));
      return done(added === false ? "failed" : "ok");
    }

    var had = String(box.innerText || box.textContent || "").trim() !== "";
    var full = (had ? "\n\n" : "") + text;
    // Another rich editor: put the caret at the end, then offer it a paste.
    box.focus();
    var selection = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(box);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new window.Event("selectionchange"));
    if (window.DataTransfer && window.ClipboardEvent) {
      var data = new window.DataTransfer();
      data.setData("text/plain", full);
      var paste = new window.ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      box.dispatchEvent(paste);
      if (paste.defaultPrevented) {
        var shown = String(box.textContent || "");
        var first = lines.filter(function (line) { return line.trim(); })[0] || "";
        return done(shown.indexOf(first.trim()) >= 0 ? "ok" : "failed");
      }
    }
    // An editor that keeps its own model cannot be edited from outside safely.
    if (box.matches(".ProseMirror,[data-lexical-editor],[data-slate-editor]")) return done("nocomposer");
    var fragment = document.createDocumentFragment();
    full.split("\n").forEach(function (line, index) {
      if (index) fragment.appendChild(document.createElement("br"));
      if (line) fragment.appendChild(document.createTextNode(line));
    });
    if (!had) box.textContent = "";
    box.appendChild(fragment);
    changed();
    return done("ok");
  } catch (e) {
    return done("failed");
  }
})
