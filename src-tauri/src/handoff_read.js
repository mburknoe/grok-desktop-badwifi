// F-043 "Send to session". Reads the selected text, or the whole message around
// it, once, when the person asks. Changes nothing on the page.
(function (kind, cap) {
  function done(status, text) {
    return JSON.stringify({ status: status, text: text || "" });
  }
  try {
    if (window.top !== window) return done("offhost");
    var host = String(location.hostname || "").toLowerCase();
    if (location.protocol !== "https:" || (host !== "grok.com" && host !== "www.grok.com")) return done("offhost");
    var selection = window.getSelection();
    var picked = selection ? String(selection.toString()) : "";
    if (!picked.trim()) return done("none");
    if (kind === "message") {
      var node = selection.anchorNode;
      var el = node && (node.nodeType === 1 ? node : node.parentElement);
      var found =
        el &&
        (el.closest(".message-bubble,[data-testid='assistant-message'],[data-testid='user-message'],[data-message-author-role]") ||
          el.closest("[id^='response-']"));
      if (!found) return done("none");
      picked = String(found.innerText || found.textContent || "");
      if (!picked.trim()) return done("none");
    }
    return done("ok", picked.slice(0, cap));
  } catch (e) {
    return done("failed");
  }
})
