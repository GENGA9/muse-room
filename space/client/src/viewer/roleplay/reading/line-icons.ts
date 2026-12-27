// @ts-nocheck
const SVG_NS = "http://www.w3.org/2000/svg";

const LINES = {
  stories: "M4 6h16M4 12h16M4 18h10",
  scene: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5",
  sound: "M4 10v4h4l5 4V6l-5 4zM16.5 9.5a4 4 0 0 1 0 5M19 7a8 8 0 0 1 0 10",
  rewind: "M9 6 4 11l5 5M4 11h10a5 5 0 0 1 0 10h-3",
  fullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  play: "M8 6l10 6-10 6z",
  stop: "M7 7h10v10H7z",
  rewrite: "M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6",
  panel: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  pin: "M12 21s7-6.5 7-11.2A7 7 0 0 0 5 9.8C5 14.5 12 21 12 21zM12 12.3a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  enlarge: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
} as const;

export type LineIconName = keyof typeof LINES;

export function createLineIcon(name: LineIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "rd-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", LINES[name]);
  svg.append(path);
  return svg;
}
