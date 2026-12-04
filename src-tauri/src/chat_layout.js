/* Chat-pane layout. Injected at document start on the main frame only.
   CSS variables first, then a structural sidebar mark. If nothing matches, the
   rules do nothing and grok.com stays stock. No IPC, no network, no Tauri.
   The hidden sidebar stays a full-size box with visibility hidden.
   A zero-size box never mounts grok.com's history rows. */
(function () {
  "use strict";
  try {
    try {
      if (window.top !== window) return;
    } catch (e) {
      return;
    }

    var STYLE_ID = "gd-chat-layout";
    var STORE_KEY = "gd-chat-layout";
    var MIN_PX = 480;
    var MAX_PX = 4000;
    var EMBEDDED = __GD_INITIAL__;

    var CSS = [
      'html[data-gd-full-width="1"],',
      'html[data-gd-full-width="1"] * {',
      "  --content-max-width: var(--gd-chat-max, 100%) !important;",
      "  --grok-page-max-width: var(--gd-chat-max, 100%) !important;",
      "  --grok-table-max-width: var(--gd-chat-max, 100%) !important;",
      "}",
      'html[data-gd-full-width="1"] [class*="content-max-width"],',
      'html[data-gd-full-width="1"] [style*="content-max-width"],',
      'html[data-gd-full-width="1"] [style*="page-max-width"] {',
      "  max-width: var(--gd-chat-max, 100%) !important;",
      "}",
      'html[data-gd-hide-sidebar="1"] [data-gd-grok-sidebar],',
      'html[data-gd-hide-sidebar="1"] [style*="--x-width"]:has([data-sidebar-item-label]),',
      'html[data-gd-hide-sidebar="1"] [style*="--collapsible-panel-width"]:has([data-sidebar-item-label]) {',
      "  position: fixed !important;",
      "  left: 0 !important;",
      "  top: 0 !important;",
      "  width: 280px !important;",
      "  min-width: 280px !important;",
      "  max-width: 320px !important;",
      "  height: 100vh !important;",
      "  min-height: 100vh !important;",
      "  transform: none !important;",
      "  visibility: hidden !important;",
      "  pointer-events: none !important;",
      "  overflow: auto !important;",
      "  z-index: 0 !important;",
      "  margin: 0 !important;",
      "}"
    ].join("\n");

    var LABEL = "[data-sidebar-item-label], [data-sidebar='menu-item'], [data-sidebar-row]";

    function fallback() {
      return { fullWidth: true, hideSidebar: true, maxWidth: null };
    }

    function clean(value, base) {
      var out = {
        fullWidth: base.fullWidth,
        hideSidebar: base.hideSidebar,
        maxWidth: base.maxWidth
      };
      if (!value || typeof value !== "object") return out;
      if (typeof value.fullWidth === "boolean") out.fullWidth = value.fullWidth;
      if (typeof value.hideSidebar === "boolean") out.hideSidebar = value.hideSidebar;
      if (typeof value.maxWidth === "number" && isFinite(value.maxWidth)) {
        var n = Math.round(value.maxWidth);
        out.maxWidth = n >= MIN_PX && n <= MAX_PX ? n : null;
      } else if (value.maxWidth === null) {
        out.maxWidth = null;
      }
      return out;
    }

    function readSaved() {
      try {
        var raw = sessionStorage.getItem(STORE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
      } catch (e) {
        return null;
      }
    }

    function remember(state) {
      try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
      } catch (e) {}
    }

    var embedded = clean(EMBEDDED, fallback());
    var state = clean(readSaved(), embedded);

    function maxCss(s) {
      if (!s.fullWidth) return "";
      if (typeof s.maxWidth === "number") return s.maxWidth + "px";
      return "100%";
    }

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      var el = document.createElement("style");
      el.id = STYLE_ID;
      el.textContent = CSS;
      (document.head || document.documentElement).appendChild(el);
    }

    function setFlag(name, on) {
      var root = document.documentElement;
      if (!root) return;
      if (on) {
        if (root.getAttribute(name) !== "1") root.setAttribute(name, "1");
      } else if (root.hasAttribute(name)) {
        root.removeAttribute(name);
      }
    }

    function inlineWidth(el) {
      var style = el.getAttribute("style") || "";
      return style.indexOf("--x-width") !== -1 || style.indexOf("--collapsible-panel-width") !== -1;
    }

    function columnish(el) {
      var rect;
      try {
        rect = el.getBoundingClientRect();
      } catch (e) {
        return false;
      }
      if (rect.width < 48 || rect.width > 520) return false;
      if (rect.left > 32) return false;
      var minH = Math.min(window.innerHeight * 0.45, 280);
      return rect.height >= minH;
    }

    function findSidebar() {
      var label = document.querySelector(LABEL);
      if (!label) return null;
      var el = label.parentElement;
      var structural = null;
      while (el && el !== document.body && el !== document.documentElement) {
        if (inlineWidth(el)) return el;
        if (!structural && columnish(el)) structural = el;
        el = el.parentElement;
      }
      return structural;
    }

    function markSidebar(hide) {
      var marked = document.querySelectorAll("[data-gd-grok-sidebar]");
      if (!hide) {
        for (var i = 0; i < marked.length; i++) marked[i].removeAttribute("data-gd-grok-sidebar");
        return;
      }
      var existing = marked.length === 1 ? marked[0] : null;
      if (existing && existing.isConnected && existing.querySelector(LABEL)) return;
      var next = findSidebar();
      if (!next) return;
      for (var j = 0; j < marked.length; j++) {
        if (marked[j] !== next) marked[j].removeAttribute("data-gd-grok-sidebar");
      }
      if (!next.hasAttribute("data-gd-grok-sidebar")) next.setAttribute("data-gd-grok-sidebar", "");
    }

    function apply() {
      var root = document.documentElement;
      if (!root) return;
      ensureStyle();
      setFlag("data-gd-full-width", state.fullWidth);
      setFlag("data-gd-hide-sidebar", state.hideSidebar);
      var want = maxCss(state);
      var have = root.style.getPropertyValue("--gd-chat-max");
      if (state.fullWidth) {
        if (have !== want) root.style.setProperty("--gd-chat-max", want);
      } else if (have) {
        root.style.removeProperty("--gd-chat-max");
      }
      markSidebar(state.hideSidebar);
      remember(state);
    }

    window.__gdSetChatLayout = function (next) {
      state = clean(next, state);
      apply();
    };

    var scheduled = 0;
    function schedule() {
      if (scheduled) return;
      scheduled = window.setTimeout(function () {
        scheduled = 0;
        apply();
      }, 80);
    }

    apply();
    var obs = new MutationObserver(schedule);
    if (document.documentElement) {
      obs.observe(document.documentElement, { childList: true, subtree: true });
    }
    document.addEventListener("DOMContentLoaded", schedule);
    window.addEventListener("load", schedule);
    window.setTimeout(schedule, 400);
  } catch (e) {}
})();
