// @ts-nocheck
export const PHONE_QUERY = "(max-width: 640px) and (max-aspect-ratio: 1)";

const SHELLS = "#muse-room, #desk, .window[data-fill], .window[data-fill] :is(.window-body, .rp-story, .rd-root)";
const SCROLLING_FORMS = ".window[data-fill] :is(.rp-start-body, .settings, .routine-window, .rd-sheet-body, .photo-album)";
const IOS_KEYBOARD_ACCESSORY_HEIGHT = 64;
let viewportDocument: Document | undefined;

export function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

function isTextEditor(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches(
    "textarea:not([readonly]), input:not([readonly]):is(:not([type]), [type=text], [type=search], [type=email], [type=tel], [type=url], [type=number], [type=password])",
  ));
}

function revealTextEditor(editor: HTMLElement, includeSubmit: boolean): void {
  const scroller = editor.closest(SCROLLING_FORMS);
  if (!scroller) return;
  const field = editor.getBoundingClientRect();
  const area = scroller.getBoundingClientRect();
  const submit = includeSubmit ? editor.closest("form")?.querySelector('button[type="submit"]:not([hidden])') : null;
  const button = submit && scroller.contains(submit) ? submit.getBoundingClientRect() : null;
  const top = button ? Math.min(field.top, button.top) : field.top;
  const bottom = button ? Math.max(field.bottom, button.bottom) : field.bottom;
  const fits = bottom - top + 8 <= area.height;
  const above = (fits ? top : field.top) - area.top - 4;
  const below = (fits ? bottom : field.bottom) - area.bottom + 4;
  if (above < 0) scroller.scrollTop += above;
  else if (below > 0) scroller.scrollTop += below;
}

function followVisualViewport(isPhone: () => boolean): void {
  const viewport = window.visualViewport;
  const root = document.documentElement;
  const style = root.style;
  const { userAgent } = window.navigator;
  const iosWebKit = /\b(?:iPhone|iPad|iPod)\b/.test(userAgent) && /\bAppleWebKit\//.test(userAgent);
  let width = window.innerWidth;
  let restingHeight = window.innerHeight;
  let keyboard = false;
  let viewportEvents = 0;
  let useLayout = false;
  let settling = false;

  function update(): void {
    const layoutHeight = document.documentElement.clientHeight || window.innerHeight;
    const focused = document.activeElement;
    const editing = isTextEditor(focused);
    if (width !== window.innerWidth || (!editing && !keyboard)) {
      width = window.innerWidth;
      restingHeight = layoutHeight;
    }
    const height = Math.min(layoutHeight, !useLayout && viewport && viewport.height > 0 ? viewport.height : layoutHeight);
    const top = !useLayout && viewport ? Math.max(0, Math.min(viewport.offsetTop, layoutHeight - height)) : 0;
    keyboard = isPhone() && (viewport?.scale ?? 1) === 1 && (editing || keyboard) &&
      Math.max(layoutHeight, restingHeight) - height > 80;
    const keyboardAccessory = iosWebKit && keyboard && editing;
    const usableHeight = keyboardAccessory ? Math.max(0, height - IOS_KEYBOARD_ACCESSORY_HEIGHT) : height;
    style.setProperty("--view-top", `${top}px`);
    style.setProperty("--view-height", `${usableHeight}px`);
    root.toggleAttribute("data-keyboard-open", keyboard);
    if (iosWebKit) root.toggleAttribute("data-keyboard-accessory", keyboardAccessory);
    if (keyboard) {
      style.setProperty("--view-safe-bottom", "0px");
      if (editing) {
        const reader = focused.closest(".rd-root");
        if (reader) style.setProperty("--view-reader-background", window.getComputedStyle(reader).backgroundColor);
        else style.removeProperty("--view-reader-background");
        revealTextEditor(focused, keyboardAccessory);
      }
    } else {
      style.removeProperty("--view-safe-bottom");
      style.removeProperty("--view-reader-background");
    }
  }

  function resetShell(target: EventTarget | null): void {
    if (!isPhone() || (viewport?.scale ?? 1) !== 1) return;
    if (target === document) {
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    } else if (target instanceof HTMLElement && target.matches(SHELLS)) {
      if (target.scrollTop) target.scrollTop = 0;
      if (target.scrollLeft) target.scrollLeft = 0;
    }
  }

  const viewportChanged = () => {
    viewportEvents += 1;
    useLayout = false;
    update();
  };
  function settleAfterEditing(): void {
    if (!isPhone() || settling) return;
    settling = true;
    const lastViewportEvent = viewportEvents;
    window.requestAnimationFrame(() => {
      settling = false;
      if (isTextEditor(document.activeElement)) return;
      if (keyboard && lastViewportEvent === viewportEvents) useLayout = true;
      update();
      resetShell(document);
      document.querySelectorAll(SHELLS).forEach(resetShell);
    });
  }

  viewport?.addEventListener("resize", viewportChanged);
  viewport?.addEventListener("scroll", viewportChanged);
  window.addEventListener("resize", viewportChanged);
  document.addEventListener("scroll", (event) => resetShell(event.target), true);
  document.addEventListener("focusin", () => update());
  document.addEventListener("focusout", (event) => {
    if (isTextEditor(event.target) && !isTextEditor(event.relatedTarget)) settleAfterEditing();
  });
  document.addEventListener("submit", (event) => {
    const editor = document.activeElement;
    if (isTextEditor(editor) && event.target instanceof HTMLFormElement && event.target.contains(editor)) settleAfterEditing();
  }, true);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && keyboard) settleAfterEditing();
  });
  update();
}

export function watchPhoneScreen(onChange: () => void): () => boolean {
  const query = window.matchMedia(PHONE_QUERY);
  let width = window.innerWidth;
  let phone = query.matches;
  window.addEventListener("resize", () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    if (query.matches === phone) return;
    phone = query.matches;
    onChange();
  });
  if (viewportDocument !== document) {
    viewportDocument = document;
    followVisualViewport(() => phone);
  }
  return () => phone;
}
