// @ts-nocheck
export interface CloseFocusContext {
  byKeyboard: boolean;
  focusInBody: boolean;
  tucked: boolean;
  editingText: boolean;
}

export type CloseFocusTarget = "open" | "reply" | null;

export function chooseFocusAfterClose({
  byKeyboard,
  focusInBody,
  tucked,
  editingText,
}: CloseFocusContext): CloseFocusTarget {
  if (!byKeyboard || !focusInBody || editingText) return null;
  return tucked ? "open" : "reply";
}

export function isTextInput(element: Element | null): boolean {
  if (!element) return false;
  const tag = element.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return "isContentEditable" in element && Boolean((element as HTMLElement).isContentEditable);
}
