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
    close: '<path d="m5 5 8 8M13 5l-8 8"/>',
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
