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
    gear: '<circle cx="9" cy="9" r="2.25"/><path d="M9 2.5v1.5M9 14v1.5M2.5 9h1.5M14 9h1.5M4.4 4.4l1.06 1.06M12.54 12.54l1.06 1.06M4.4 13.6l1.06-1.06M12.54 5.46l1.06-1.06"/>',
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
