// @ts-nocheck
import type { RoleplayArt } from "../art";
import type { PlayerEdit, SessionPanels, SessionView, Turn } from "../contract";

export interface ShellSheet {
  title: string;
  body: HTMLElement;
}

export interface PlayerTools {
  fillInput(words: string): void;
  edit?: ((change: PlayerEdit) => Promise<string | null>) | undefined;
}

export interface ShellTools {
  art: RoleplayArt;
  player?: PlayerTools;
  openSheet(sheet: ShellSheet): void;
  openDrawer(tabId?: string): void;
}

export interface ShellScene {
  session: SessionView;
  panels: SessionPanels;
  busy?: boolean;
}

export interface ShellTab {
  id: string;
  label: string;
  body: HTMLElement;
}

export interface ShellView {
  drawer: { title: string; openLabel: string };
  strip?: HTMLElement;
  masthead?: HTMLElement;
  sideTop?: HTMLElement;
  footer?: HTMLElement;
  update(scene: ShellScene): readonly ShellTab[];
  turnExtras?(turn: Turn, scene: ShellScene): HTMLElement[];
  tone?(scene: ShellScene): string | null;
}

export type ShellFactory = (tools: ShellTools) => ShellView;
