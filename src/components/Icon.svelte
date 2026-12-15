<script lang="ts" module>
  // Paths from docs/design/target, on its 18px grid.
  const PATHS = {
    sidebar: '<rect x="2" y="3" width="14" height="12" rx="2"/><path d="M7 3v12"/>',
    search: '<circle cx="8" cy="8" r="5"/><path d="m12 12 3.5 3.5"/>',
    plus: '<path d="M9 3.5v11M3.5 9h11"/>',
    imagine: '<rect x="2.5" y="3.5" width="13" height="11" rx="2.5"/><circle cx="6.5" cy="7.5" r="1.2"/><path d="m3 13 4-4 3 3 2-2 3 3"/>',
    library: '<rect x="3" y="3" width="5.2" height="5.2" rx="1.2"/><rect x="9.8" y="3" width="5.2" height="5.2" rx="1.2"/><rect x="3" y="9.8" width="5.2" height="5.2" rx="1.2"/><rect x="9.8" y="9.8" width="5.2" height="5.2" rx="1.2"/>',
    pin: '<path d="M9.6 2.8 15 8.2l-1.6.6-2.3 2.6.2 2.4-.9.9L7 11.4 3.2 15.2M6.4 7.2l-.2 0-.9-.9 3.5-2.9"/>',
    folder: '<path d="M2.5 5.2c0-.9.7-1.7 1.7-1.7h2.9l1.5 1.7h4.2c.9 0 1.7.7 1.7 1.7v5.6c0 .9-.7 1.7-1.7 1.7H4.2c-.9 0-1.7-.7-1.7-1.7z"/>',
    chevron: '<path d="m5 7 4 4 4-4"/>',
    // F-077: chat and folder menu.
    rename: '<path d="M11.2 3.8a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L6.6 14.4 3 15l.6-3.6Z"/><path d="m10 5 3 3"/>',
    trash: '<path d="M3.5 5h11M7 5V3.5h4V5M5 5l.7 9.5h6.6L13 5M7.5 8v4M10.5 8v4"/>',
    check: '<path d="m4.5 9.5 3 3L13.5 6"/>',
    slash: '<path d="M4.5 13.5l9-9"/>',
    // Settings pages (F-037), from docs/design/target/settings-pages.
    back: '<path d="M10.5 4.5 6 9l4.5 4.5"/>',
    palette: '<path d="M9 2.5a6.5 6.5 0 1 0 0 13c.9 0 1.3-.6 1.3-1.2 0-.9-.7-1.1-.7-1.9 0-.6.5-1 1.1-1h1.6a3.2 3.2 0 0 0 3.2-3.2C15.5 5.2 12.6 2.5 9 2.5Z"/><circle cx="5.8" cy="8" r=".8"/><circle cx="8" cy="5.4" r=".8"/><circle cx="11.4" cy="5.8" r=".8"/>',
    chat: '<path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3A1.5 1.5 0 0 1 3 10.5Z"/>',
    // F-055: section icon for Bots.
    bot: '<rect x="3" y="5.5" width="12" height="9" rx="2.5"/><path d="M9 2.5v3M6.5 10h.01M11.5 10h.01"/>',
    term: '<path d="m3.5 5.5 4 3.5-4 3.5M9 14h5.5"/>',
    clock: '<circle cx="9" cy="9" r="6.5"/><path d="M9 5.5V9l2.3 1.5"/>',
    keys: '<rect x="2" y="4.5" width="14" height="9" rx="1.5"/><path d="M5 7.5h.01M8 7.5h.01M11 7.5h.01M13.5 7.5h.01M6 10.5h6"/>',
    puzzle: '<path d="M7.5 3.5a1.5 1.5 0 0 1 3 0V5H13a1 1 0 0 1 1 1v2.5h-1.5a1.5 1.5 0 0 0 0 3H14V14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3.5Z"/>',
    download: '<path d="M9 3v8.5M5.5 8 9 11.5 12.5 8M3.5 15h11"/>',
    info: '<circle cx="9" cy="9" r="6.5"/><path d="M9 8.2v4M9 5.8h.01"/>',
    link: '<path d="M7.5 10.5l3-3M8 5.5 9.4 4a3 3 0 0 1 4.3 4.3L12.3 9.7M10 12.5 8.6 14a3 3 0 0 1-4.3-4.3l1.4-1.4"/>',
    bell: '<path d="M5 12.5V8a4 4 0 0 1 8 0v4.5M3.5 12.5h11M7.5 15h3"/>',
    bellOff: '<path d="M5 12.5V8a4 4 0 0 1 8 0v4.5M3.5 12.5h11M7.5 15h3M3 3l12 12"/>',
    close: '<path d="m5 5 8 8M13 5l-8 8"/>',
    // F-060: a changed file.
    page: '<path d="M10.5 2.5H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6Zm0 0V6H14"/>',
    // Cog after Lucide "settings" (ISC), drawn on a 24px grid and scaled to ours.
    gear: '<g transform="scale(0.75)" stroke-width="2"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></g>',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 18 }: { name: IconName; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {@html PATHS[name]}
</svg>

<style>
  svg { display: block; flex: none; }
</style>
