// Arrow-key movement for a group of role="radio" cards (WAI-ARIA radio group).
// Returns the index to select, or null when the key is not a move key.
export function nextRadioIndex(key: string, index: number, count: number, columns = 1): number | null {
  if (count <= 0) return null;
  const cols = Math.max(1, Math.min(columns, count));
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "ArrowDown":
      return cols === 1 ? (index + 1) % count : Math.min(index + cols, count - 1);
    case "ArrowUp":
      return cols === 1 ? (index - 1 + count) % count : Math.max(index - cols, 0);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** Keydown handler for a radiogroup element whose radios are its [role=radio] descendants. */
export function radioGroupKeydown(event: KeyboardEvent, columns: number, select: (index: number) => void): void {
  const group = event.currentTarget as HTMLElement | null;
  if (!group) return;
  const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const next = nextRadioIndex(event.key, index, radios.length, columns);
  if (next === null) return;
  event.preventDefault();
  select(next);
  radios[next]?.focus();
}
