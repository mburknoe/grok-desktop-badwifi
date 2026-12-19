# ACP Factory: Architecture & Stack Decisions

Docs only. No development has started; Mike is still reviewing the mockups.

## Decision: stack and grok.com surface (Mike, Dec 18, 2026, 11:35 PM CT)

| Item | Decision |
|---|---|
| UI stack | Stay on **Tauri 2 + Svelte/TypeScript**. |
| grok.com WebView | The permanent grok.com WebView is **removed by default**. |
| Grok Bot / grok.com surface | An **explicit opt-in** feature, **disabled by default**. When enabled, it can open an **isolated WebView or the system browser**, but it must **not be resident in the main app window**. |
| Deferred alternatives | Pure Rust UI (egui / iced / GPUI) or C++/Qt is deferred. Revisit only if the residual system WebView cost is still a problem **after measurement**. |

### Rationale

- Keeps the existing design system, themes and UI work from Grok Desktop.
- Addresses the dominant memory/CPU cost: the WebKit process for the embedded grok.com page.

### Constraints

- The main app window hosts only the app's own UI. No grok.com or Grok Bot web content stays loaded there, including hidden or background webviews.
- The opt-in surface loads only when the user turns it on and opens it. Closing it releases its process; it is not kept warm.
- An isolated WebView, if used, runs in its own window, separate from the main window, with the same isolation Grok Desktop already applies to remote content (no app IPC for remote pages).
- Grok Bot coordination over the Agent Hub (webhook plus token-protected local API) is separate from any web surface and does not need the grok.com page.
- Before reconsidering the UI stack, measure memory and CPU of the app with the opt-in surface off, on an idle window and with active ACP sessions.
- Features that depended on the embedded grok.com pane (web chat handoff, grok.com sidebar parity, chat theme injection) do not carry over as-is. Whether any return through the opt-in surface is undecided.

## Related

- Design: [`DESIGN-acp-factory.md`](DESIGN-acp-factory.md)
- Grok Desktop architecture: root `ARCHITECTURE.md` (unchanged)
