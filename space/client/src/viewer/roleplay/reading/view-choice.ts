// @ts-nocheck
export type StoryViewName = "reading" | "scene";

const VIEW_LOCAL_KEY = "muse.roleplay.view";

let remembered: StoryViewName | null = null;

function parseView(raw: string | null): StoryViewName {
  return raw === "scene" ? "scene" : "reading";
}

export function getStoryView(): StoryViewName {
  try {
    return parseView(localStorage.getItem(VIEW_LOCAL_KEY) ?? remembered);
  } catch {
    return parseView(remembered);
  }
}

export function rememberStoryView(view: StoryViewName): void {
  remembered = view;
  try {
    localStorage.setItem(VIEW_LOCAL_KEY, view);
  } catch {
  }
}
