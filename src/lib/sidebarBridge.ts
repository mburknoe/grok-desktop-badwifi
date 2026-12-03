// The sidebar tree registers while it is mounted. App calls these after expanding a collapsed sidebar.

export interface SidebarController {
  focusCurrent: () => void;
  command: (id: string) => void;
}

let current: SidebarController | null = null;
let pendingFocus = false;
let pendingCommand: string | null = null;

export function registerSidebar(controller: SidebarController): () => void {
  current = controller;
  if (pendingCommand) {
    const id = pendingCommand;
    pendingCommand = null;
    controller.command(id);
  }
  if (pendingFocus) {
    pendingFocus = false;
    controller.focusCurrent();
  }
  return () => {
    if (current === controller) current = null;
  };
}

export function focusSidebar(): void {
  if (current) current.focusCurrent();
  else pendingFocus = true;
}

export function sidebarCommand(id: string): void {
  if (current) current.command(id);
  else pendingCommand = id;
}
