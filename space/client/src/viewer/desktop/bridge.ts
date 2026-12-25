// @ts-nocheck
import type { FramingMode } from "../framing";

export type ChatSide = "left" | "right";

export type ChatResizeStep = { phase: "start" } | { phase: "move" | "end"; dx: number; dy: number };

export interface ChatPlacement {
  side: ChatSide;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DesktopViewState {
  mode: FramingMode;
  size: "small" | "normal" | "large";
  alwaysOnTop: boolean;
  bubbleSpace: number;
  characterWidth: number;
  chat: ChatPlacement;
}

export interface MenuContext {
  chatOpen: boolean;
  panelOpen: boolean;
}

export type DesktopCommand = "chat" | "panel";

export type DesktopChoice =
  | { type: "mode"; value: FramingMode }
  | { type: "size"; value: DesktopViewState["size"] }
  | { type: "alwaysOnTop"; value: boolean }
  | { type: "quit" };

export interface DesktopBridge {
  getState(): Promise<DesktopViewState>;
  onState(listener: (state: DesktopViewState) => void): void;
  onChatPlacement(listener: (chat: ChatPlacement) => void): void;
  onCommand(listener: (command: DesktopCommand) => void): void;
  showMenu(context: MenuContext): void;
  choose(choice: DesktopChoice): void;
  setClickThrough(ignore: boolean): void;
  drag(phase: "start" | "move" | "end"): void;
  resizeChat(step: ChatResizeStep): void;
}

declare global {
  interface Window {
    museDesktop?: DesktopBridge;
  }
}
