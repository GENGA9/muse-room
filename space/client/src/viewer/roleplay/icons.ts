// @ts-nocheck
const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  back: ["M15.4 4 17 5.6 10.6 12 17 18.4 15.4 20l-8-8z"],
  upload: ["M11 16V7.8l-2.6 2.6L7 9l5-5 5 5-1.4 1.4L13 7.8V16h-2zm-7 2h16v2H4v-2z"],
  trash: ["M6 7h12l-1 13H7L6 7zm3-3h6l1 2H8l1-2z"],
  more: ["M6 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"],
  rewind: ["M12 5V2L7 6.5 12 11V8a5 5 0 1 1-4.6 7H5.2A7 7 0 1 0 12 5z"],
  voice: ["M4 9.5v5h3.5L12 19V5L7.5 9.5H4zm10.5-1v7a4 4 0 0 0 0-7z"],
  chevronDown: ["M5.4 8 12 14.6 18.6 8 20 9.4l-8 8-8-8z"],
  chevronUp: ["M5.4 16 12 9.4 18.6 16 20 14.6l-8-8-8 8z"],
  close: ["M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"],
  book: ["M5 4h11a3 3 0 0 1 3 3v13H7a2 2 0 0 1-2-2V4zm2 2v12h10V7a1 1 0 0 0-1-1H7z"],
  spark: ["M12 3l2.2 6.2L20.5 12l-6.3 2.8L12 21l-2.2-6.2L3.5 12l6.3-2.8L12 3z"],
  retry: ["M17.6 6.4A7 7 0 1 0 19 13h-2a5 5 0 1 1-1.5-3.5L13 12h7V5l-2.4 1.4z"],
} as const;

export type RoleplayIconName = keyof typeof ICON_PATHS;

export function createIcon(name: RoleplayIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
