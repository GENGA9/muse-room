// @ts-nocheck
export const REVEAL_TIMEOUT_MS = 4000;
const CHECK_MS = 50;

export function revealRoom(root: HTMLElement): () => void {
  const started = Date.now();
  const timer = setInterval(() => {
    const picture = root.querySelector<HTMLImageElement>("#still");
    const drawn = Boolean(picture?.complete && picture.naturalWidth > 0);
    if (!drawn && Date.now() - started < REVEAL_TIMEOUT_MS) return;
    clearInterval(timer);
    root.setAttribute("data-room-ready", "");
  }, CHECK_MS);
  return () => {
    clearInterval(timer);
    root.removeAttribute("data-room-ready");
  };
}
