// @ts-nocheck
export const PHONE_QUERY = "(max-width: 640px) and (max-aspect-ratio: 1)";

export function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

function followVisualViewport(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement.style;
  const update = () => {
    root.setProperty("--view-top", `${viewport.offsetTop}px`);
    root.setProperty("--view-height", `${viewport.height}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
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
  followVisualViewport();
  return () => phone;
}
