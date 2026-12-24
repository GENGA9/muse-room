import { AppError } from "../home-apps.js";

function normalize(value) {
  return value.replace(/%[0-9a-f]{2}|[^\x00-\x7f]/giu, (part) => {
    if (!part.startsWith("%")) return encodeURIComponent(part);
    const char = String.fromCharCode(Number.parseInt(part.slice(1), 16));
    return /[a-zA-Z0-9._~-]/.test(char) ? char : part.toUpperCase();
  });
}

function matches(path, rule) {
  const { parts, anchored } = rule;
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || path === parts[0];
  let offset = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const start = path.indexOf(part, offset);
    if (start === -1) return false;
    offset = start + part.length;
  }
  const last = parts.at(-1);
  return anchored ? path.endsWith(last) && path.length - last.length >= offset : path.includes(last, offset);
}

export function robotsPolicy(source, agent) {
  let names = [];
  let rules = [];
  const groups = [];
  let count = 0;

  for (const line of source.split(/\r\n?|\n/)) {
    const field = line.split("#", 1)[0];
    const colon = field.indexOf(":");
    if (colon < 0) continue;
    const key = field.slice(0, colon).trim().toLowerCase();
    const value = field.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (rules.length) {
        groups.push({ names, rules });
        names = [];
        rules = [];
      }
      names.push(value.toLowerCase());
    } else if (names.length && (key === "allow" || key === "disallow")) {
      if (++count > 5000 || value.length > 2048) {
        throw new AppError(422, "robots.txt 규칙이 너무 많거나 깁니다.");
      }
      if (!value.startsWith("/")) {
        rules.push(null);
        continue;
      }
      const anchored = value.endsWith("$");
      const path = normalize(anchored ? value.slice(0, -1) : value);
      rules.push({ parts: path.split("*"), size: path.length, anchored, allow: key === "allow" });
    }
  }
  if (names.length) groups.push({ names, rules });
  const selected = groups.filter((group) => group.names.includes(agent.toLowerCase()));
  const candidates = (selected.length ? selected : groups.filter((group) => group.names.includes("*")))
    .flatMap((group) => group.rules.filter(Boolean));
  return (value) => {
    const path = normalize(value);
    let best;
    for (const rule of candidates) {
      if ((!best || rule.size > best.size || (rule.size === best.size && rule.allow)) && matches(path, rule)) best = rule;
    }
    return best?.allow ?? true;
  };
}
