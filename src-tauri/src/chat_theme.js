/* Chat-pane theme (F-017). Injected at document start on the main frame only.
   App theme colors are mapped onto grok.com's own --grok-* variables. If the
   page does not define those variables, nothing is applied and grok.com stays
   stock. No IPC, no network, no Tauri. */
(function () {
  "use strict";
  try {
    try {
      if (window.top !== window) return;
    } catch (e) {
      return;
    }

    var STYLE_ID = "gd-chat-theme";
    var STORE_KEY = "gd-chat-theme";
    var FLAG = "data-gd-theme";
    /* Fail-safe: all of PROBE must exist, and grok.com must still define most
       of the --grok-* variables we map (COVERAGE). Otherwise a rename on
       grok.com's side would leave a half-themed, possibly unreadable page, so
       we stay stock instead. */
    var PROBE = [
      "--grok-canvas", "--grok-pane", "--grok-base", "--grok-bg-canvas", "--grok-text-primary",
      "--grok-text-secondary", "--grok-bg-primary", "--grok-border-primary"
    ];
    var COVERAGE = 0.5;
    var COLORS = [
      "canvas", "pane", "elevated", "ink", "ink-secondary", "ink-tertiary",
      "border", "border-strong", "accent", "danger", "success", "warn"
    ];
    /* grok.com variable and its value in our colors. --grok-* is the current set;
       the rest is the older set that menus, messages and banners still read. */
    var MAP = [
      ["--grok-canvas", "var(--gd-t-canvas)"],
      ["--grok-bg-canvas", "var(--gd-t-canvas)"],
      ["--grok-bg-chat", "var(--gd-t-canvas)"],
      ["--grok-bg-sidebar", "var(--gd-t-canvas)"],
      ["--grok-on-primary", "var(--gd-t-canvas)"],
      ["--grok-text-on-primary", "var(--gd-t-canvas)"],
      ["--grok-text-inverted", "var(--gd-t-canvas)"],
      ["--grok-pane", "var(--gd-t-pane)"],
      ["--grok-bg-pane", "var(--gd-t-pane)"],
      ["--grok-elevated", "var(--gd-t-elevated)"],
      ["--grok-bg-elevated", "var(--gd-t-elevated)"],
      ["--grok-base", "var(--gd-t-ink)"],
      ["--grok-base-wash", "var(--gd-t-ink)"],
      ["--grok-bg-primary", "var(--gd-t-ink)"],
      ["--grok-text-primary", "var(--gd-t-ink)"],
      ["--grok-icon-primary", "var(--gd-t-ink)"],
      ["--grok-text-secondary", "var(--gd-t-ink-secondary)"],
      ["--grok-text-toolbar", "var(--gd-t-ink-secondary)"],
      ["--grok-icon-secondary", "var(--gd-t-ink-secondary)"],
      ["--grok-text-tertiary", "var(--gd-t-ink-tertiary)"],
      ["--grok-icon-tertiary", "var(--gd-t-ink-tertiary)"],
      ["--grok-text-quaternary", "color-mix(in srgb, var(--gd-t-ink) 35%, transparent)"],
      ["--grok-icon-quaternary", "color-mix(in srgb, var(--gd-t-ink) 35%, transparent)"],
      ["--grok-bg-primary-hover", "color-mix(in srgb, var(--gd-t-ink) 88%, var(--gd-t-canvas))"],
      ["--grok-bg-primary-active", "color-mix(in srgb, var(--gd-t-ink) 76%, var(--gd-t-canvas))"],
      ["--grok-bg-primary-disabled", "color-mix(in srgb, var(--gd-t-ink) 24%, transparent)"],
      ["--grok-bg-quaternary", "color-mix(in srgb, var(--gd-t-ink) 3%, transparent)"],
      ["--grok-bg-secondary-disabled", "color-mix(in srgb, var(--gd-t-ink) 4%, transparent)"],
      ["--grok-bg-hover", "color-mix(in srgb, var(--gd-t-ink) 6%, transparent)"],
      ["--grok-bg-tertiary", "color-mix(in srgb, var(--gd-t-ink) 6%, transparent)"],
      ["--grok-bg-secondary", "color-mix(in srgb, var(--gd-t-ink) 8%, transparent)"],
      ["--grok-bg-active", "color-mix(in srgb, var(--gd-t-ink) 9%, transparent)"],
      ["--grok-bg-secondary-hover", "color-mix(in srgb, var(--gd-t-ink) 12%, transparent)"],
      ["--grok-bg-secondary-active", "color-mix(in srgb, var(--gd-t-ink) 16%, transparent)"],
      ["--grok-accent", "var(--gd-t-accent)"],
      ["--grok-bg-accent-primary", "var(--gd-t-accent)"],
      ["--grok-bg-accent-primary-disabled", "var(--gd-t-accent)"],
      ["--grok-text-accent-primary", "var(--gd-t-accent)"],
      ["--grok-border-accent-primary", "var(--gd-t-accent)"],
      ["--grok-bg-accent-primary-hover", "color-mix(in srgb, var(--gd-t-accent) 85%, var(--gd-t-ink))"],
      ["--grok-bg-accent-primary-active", "color-mix(in srgb, var(--gd-t-accent) 85%, var(--gd-t-canvas))"],
      ["--grok-danger", "var(--gd-t-danger)"],
      ["--grok-removed", "var(--gd-t-danger)"],
      ["--grok-success", "var(--gd-t-success)"],
      ["--grok-added", "var(--gd-t-success)"],
      ["--grok-warn", "var(--gd-t-warn)"],
      ["--grok-modified", "var(--gd-t-warn)"],
      ["--grok-border-secondary", "var(--gd-t-border)"],
      ["--grok-border-tertiary", "var(--gd-t-border)"],
      ["--grok-border-secondary-translucent", "var(--gd-t-border)"],
      ["--grok-border-tertiary-translucent", "var(--gd-t-border)"],
      ["--grok-border-primary", "var(--gd-t-border-strong)"],
      ["--grok-border-primary-translucent", "var(--gd-t-border-strong)"],
      ["--grok-glass-fill", "color-mix(in srgb, var(--gd-t-pane) 72%, transparent)"],
      ["--grok-glass-fill-hover", "color-mix(in srgb, var(--gd-t-pane) 82%, transparent)"],
      ["--grok-glass-fill-active", "color-mix(in srgb, var(--gd-t-pane) 82%, transparent)"],
      ["--fg-primary", "var(--gd-t-ink)"],
      ["--button-filled", "var(--gd-t-ink)"],
      ["--sidebar-accent-foreground", "var(--gd-t-ink)"],
      ["--sidebar-foreground", "var(--gd-t-ink)"],
      ["--accent-foreground", "var(--gd-t-ink)"],
      ["--fg-secondary", "var(--gd-t-ink-secondary)"],
      ["--muted-foreground", "var(--gd-t-ink-secondary)"],
      ["--fg-tertiary", "var(--gd-t-ink-tertiary)"],
      ["--fg-quaternary", "color-mix(in srgb, var(--gd-t-ink) 35%, transparent)"],
      ["--fg-invert", "var(--gd-t-canvas)"],
      ["--primary-foreground", "var(--gd-t-canvas)"],
      ["--fg-accent", "var(--gd-t-accent)"],
      ["--fg-danger", "var(--gd-t-danger)"],
      ["--destructive", "var(--gd-t-danger)"],
      ["--fg-success", "var(--gd-t-success)"],
      ["--fg-warning", "var(--gd-t-warn)"],
      ["--surface-base", "var(--gd-t-canvas)"],
      ["--surface-inset", "var(--gd-t-canvas)"],
      ["--background-color", "var(--gd-t-canvas)"],
      ["--surface-l1", "var(--gd-t-pane)"],
      ["--surface-l2", "var(--gd-t-pane)"],
      ["--input", "var(--gd-t-pane)"],
      ["--surface-l3", "color-mix(in srgb, var(--gd-t-ink) 8%, var(--gd-t-pane))"],
      ["--surface-l4", "color-mix(in srgb, var(--gd-t-ink) 12%, var(--gd-t-pane))"],
      ["--surface-l4-hover", "color-mix(in srgb, var(--gd-t-ink) 16%, var(--gd-t-pane))"],
      ["--surface-elevated", "var(--gd-t-elevated)"],
      ["--popover", "var(--gd-t-elevated)"],
      ["--border-l1", "var(--gd-t-border)"],
      ["--border-l2", "var(--gd-t-border)"],
      ["--sidebar-border", "var(--gd-t-border)"],
      ["--input-border", "var(--gd-t-border)"],
      ["--border-l3", "var(--gd-t-border-strong)"],
      ["--ring", "var(--gd-t-border-strong)"],
      ["--button-filled-hover", "color-mix(in srgb, var(--gd-t-ink) 85%, var(--gd-t-canvas))"],
      ["--button-ghost-hover", "color-mix(in srgb, var(--gd-t-ink) 7%, transparent)"],
      ["--accent", "color-mix(in srgb, var(--gd-t-ink) 7%, transparent)"],
      ["--sidebar-accent", "color-mix(in srgb, var(--gd-t-ink) 7%, transparent)"]
    ];

    /* body, .dark and the grok- classes redeclare the variables for their own
       theme. They inherit the values set on <html> instead. An element that
       sets one of our color variables in its own style attribute (a bot's
       tint, for example) keeps it. F-033: only those names count. grok.com's
       theme wrapper now carries layout variables (--grok-space-*, fonts) in
       its style attribute, and the old "any --" test let it keep stock colors. */
    var ROOT = "html[data-gd-theme]";
    var OWN_COLOR = MAP.map(function (m) { return ':not([style*="' + m[0] + ':"])'; }).join("");
    var SCOPED = ["body", ".dark", '[class*="grok-"]' + OWN_COLOR];

    function inside(root) {
      return SCOPED.map(function (s) { return root + " " + s; }).join(", ");
    }

    var GROK_NAMES = MAP.map(function (m) { return m[0]; }).filter(function (n) { return n.indexOf("--grok-") === 0; });

    function rule(selector, lines) {
      return selector + " {\n" + lines.join("\n") + "\n}";
    }

    function scheme(mode, other) {
      var flag = 'html[data-gd-theme="' + mode + '"]';
      return rule(flag + ", " + inside(flag), [
        "  color-scheme: " + mode + " !important;",
        "  --lightningcss-" + mode + ": initial !important;",
        "  --lightningcss-" + other + ":  !important;"
      ]);
    }

    var CSS = [
      rule(ROOT, MAP.map(function (m) { return "  " + m[0] + ": " + m[1] + " !important;"; })),
      rule(inside(ROOT), MAP.map(function (m) { return "  " + m[0] + ": inherit !important;"; })),
      scheme("light", "dark"),
      scheme("dark", "light"),
      rule(ROOT + ", " + ROOT + " body", [
        "  background-color: var(--gd-t-canvas) !important;",
        "  color: var(--gd-t-ink) !important;"
      ])
    ].join("\n");

    /* Null means "leave grok.com stock". */
    function clean(value) {
      if (!value || typeof value !== "object" || !value.colors) return null;
      if (value.scheme !== "dark" && value.scheme !== "light") return null;
      var colors = {};
      for (var i = 0; i < COLORS.length; i++) {
        var c = value.colors[COLORS[i]];
        if (typeof c !== "string" || !/^[#a-zA-Z0-9(),. %]{1,80}$/.test(c)) return null;
        colors[COLORS[i]] = c;
      }
      return { scheme: value.scheme, colors: colors };
    }

    function readSaved() {
      try {
        return clean(JSON.parse(sessionStorage.getItem(STORE_KEY)));
      } catch (e) {
        return null;
      }
    }

    /* F-022: the Settings switch can turn the page theme off. */
    var OFF = __GD_THEME_OFF__ === true;
    var state = OFF ? null : readSaved() || clean(__GD_THEME__);
    var matched = false;

    /* Checked before our style goes in (it defines these names itself), so
       the first pass decides and the result is kept. */
    function known(root) {
      if (matched) return true;
      var styles = [window.getComputedStyle(root)];
      if (document.body) styles.push(window.getComputedStyle(document.body));
      function has(name) {
        for (var j = 0; j < styles.length; j++) {
          if (String(styles[j].getPropertyValue(name)).trim()) return true;
        }
        return false;
      }
      for (var i = 0; i < PROBE.length; i++) {
        if (!has(PROBE[i])) return false;
      }
      var found = 0;
      for (var k = 0; k < GROK_NAMES.length; k++) {
        if (has(GROK_NAMES[k])) found++;
      }
      if (found < Math.ceil(GROK_NAMES.length * COVERAGE)) {
        /* Visible in devtools for QA; not watched, so no loop. */
        root.setAttribute("data-gd-theme-skip", found + "/" + GROK_NAMES.length);
        return false;
      }
      root.removeAttribute("data-gd-theme-skip");
      matched = true;
      return true;
    }

    function apply() {
      var root = document.documentElement;
      if (!root || !state || !known(root)) return;
      if (!document.getElementById(STYLE_ID)) {
        var el = document.createElement("style");
        el.id = STYLE_ID;
        el.textContent = CSS;
        (document.head || root).appendChild(el);
      }
      for (var i = 0; i < COLORS.length; i++) {
        var name = "--gd-t-" + COLORS[i];
        var want = state.colors[COLORS[i]];
        if (root.style.getPropertyValue(name) !== want) root.style.setProperty(name, want);
      }
      if (root.getAttribute(FLAG) !== state.scheme) root.setAttribute(FLAG, state.scheme);
    }

    /* Back to stock grok.com: our style, flag and colors go; the probe result stays. */
    function remove() {
      var root = document.documentElement;
      if (!root) return;
      var el = document.getElementById(STYLE_ID);
      if (el && el.parentNode) el.parentNode.removeChild(el);
      root.removeAttribute(FLAG);
      for (var i = 0; i < COLORS.length; i++) root.style.removeProperty("--gd-t-" + COLORS[i]);
    }

    window.__gdSetChatTheme = function (next) {
      if (next === "off") {
        state = null;
        try {
          sessionStorage.removeItem(STORE_KEY);
        } catch (e) {}
        remove();
        return;
      }
      var checked = clean(next);
      if (!checked) return;
      state = checked;
      try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
      } catch (e) {}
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
    /* SPA updates can drop the style, the flag, or the inline colors. */
    var obs = new MutationObserver(schedule);
    if (document.documentElement) {
      obs.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", FLAG]
      });
    }
    document.addEventListener("DOMContentLoaded", schedule);
    window.addEventListener("load", schedule);
    window.setTimeout(schedule, 400);
  } catch (e) {}
})();
