export const METHODS = new Set(["GET", "HEAD", "POST"]);
export const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
export const PROBLEM_HEADER = "x-muse-bridge";
export const ROOM_DOWN = "room-down";
export const ROOM_REFUSED = "room-auth";

export const REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "cache-control",
  "content-length",
  "content-type",
  "if-none-match",
  "if-range",
  "last-event-id",
  "range",
];

export const RESPONSE_HEADERS = [
  "accept-ranges",
  "allow",
  "cache-control",
  "content-disposition",
  "content-length",
  "content-range",
  "content-security-policy",
  "content-type",
  "etag",
  "last-modified",
  "retry-after",
  "x-app-revision",
  "x-cue-age-ms",
];

export function pickHeaders(headers, names) {
  return Object.fromEntries(names.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]]));
}

export function requestPath(url) {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return null;
  const raw = url.split(/[?#]/)[0];
  const parsed = new URL(url, "http://bridge.invalid");
  return parsed.pathname === raw ? raw : null;
}
