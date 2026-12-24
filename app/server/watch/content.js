import { createHash } from "node:crypto";
import { AppError } from "../home-apps.js";

const BLOCKS = new Set("address article aside blockquote br dd div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul".split(" "));
const HIDDEN = new Set(["script", "style", "head", "title", "template", "noscript"]);
const ENTITIES = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  comma: ",", period: ".", dollar: "$", euro: "€", pound: "£", yen: "¥", won: "₩", ndash: "–",
  mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", middot: "·", copy: "©",
}));
const FILTERS = { auto: "상품 구조화 가격", between: "앞·뒤 문구 사이", line: "문구가 들어간 줄", whole: "페이지 전체" };
const MAX_FEED_ITEMS = 500;

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function shorten(value, length = 220) {
  return value.length > length ? value.slice(0, length - 1) + "…" : value;
}

function entities(value) {
  return value.replace(/&(#(?:x[0-9a-f]{1,8}|\d{1,10})|[a-z]{2,16});/gi, (literal, name) => {
    if (!name.startsWith("#")) return ENTITIES.get(name) ?? literal;
    const hex = name[1].toLowerCase() === "x";
    const point = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "�";
  });
}

function spaces(value) {
  return value.replace(/\s+/g, " ").trim();
}

function attributes(value) {
  const result = new Map();
  for (const match of value.matchAll(/([^\s=/<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const key = match[1].toLowerCase();
    if (!result.has(key)) result.set(key, entities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return result;
}

function tagEnd(source, start) {
  let quote = "";
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">" || char === "<") return index;
  }
  return source.length;
}

function* tokens(source, html) {
  const rawEnd = /<\/(?:script|style)(?=[\s/>])/gi;
  let offset = 0;
  while (offset < source.length) {
    const start = source.indexOf("<", offset);
    if (start < 0) {
      yield { text: entities(source.slice(offset)) };
      break;
    }
    if (start > offset) yield { text: entities(source.slice(offset, start)) };
    if (source.startsWith("<!--", start) || source.startsWith("<![CDATA[", start)) {
      const cdata = source.startsWith("<![CDATA[", start);
      const body = start + (cdata ? 9 : 4);
      const end = source.indexOf(cdata ? "]]>" : "-->", body);
      if (end < 0) break;
      if (cdata && !html) yield { text: source.slice(body, end) };
      offset = end + 3;
      continue;
    }
    const end = tagEnd(source, start + 1);
    if (source[end] !== ">") {
      yield { text: entities(source.slice(start, end)) };
      offset = end;
      continue;
    }
    const raw = source.slice(start + 1, end);
    offset = end + 1;
    if (raw.startsWith("!") || raw.startsWith("?")) continue;
    const tag = /^(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)/.exec(raw);
    if (!tag) {
      yield { text: entities(source.slice(start, offset)) };
      continue;
    }
    const name = tag[2].toLowerCase();
    const close = Boolean(tag[1]);
    const self = raw.endsWith("/");
    const attrs = close ? new Map() : attributes(raw.slice(tag[0].length, self ? -1 : undefined));
    if (html && !close && (name === "script" || name === "style")) {
      rawEnd.lastIndex = offset;
      let ending = rawEnd.exec(source);
      while (ending && ending[0].slice(2).toLowerCase() !== name) ending = rawEnd.exec(source);
      yield { name, rawText: source.slice(offset, ending?.index ?? source.length), attrs };
      offset = ending ? ending.index : source.length;
    } else {
      yield { name, close, self, attrs };
    }
  }
}

const PRICE_PATTERN = /(?:(?:[A-Z]{3}|[$₩€£¥])[ \t\u00a0\u202f]{0,8})?[-−+]?\d+(?:[.,]\d+|['’ \u00a0\u202f]\d{3}(?!\d))*(?:[ \t\u00a0\u202f]{0,8}(?:[$₩€£¥]|[A-Z]{3}\b))?/;

export function parsePrice(input, currency = "") {
  if (typeof input === "number") {
    return Number.isFinite(input) && input >= 0 && input <= Number.MAX_SAFE_INTEGER
      ? { number: input, currency: currency.trim().slice(0, 8) } : null;
  }
  const match = PRICE_PATTERN.exec(String(input))?.[0]?.trim();
  if (!match || match.length > 64 || /[-−]/.test(match)) return null;
  const raw = /[\d][\d.,'’ \u00a0\u202f]*\d|\d/.exec(match)?.[0].replace(/['’\s]/g, "");
  if (!raw) return null;
  const last = Math.max(raw.lastIndexOf("."), raw.lastIndexOf(","));
  const separatorCount = raw.match(/[.,]/g)?.length ?? 0;
  const decimals = raw.length - last - 1;
  const mixed = raw.includes(".") && raw.includes(",");
  const decimal = last >= 0 && (mixed || (separatorCount === 1 && decimals !== 3));
  const whole = decimal ? raw.slice(0, last) : raw;
  if (/[.,]/.test(whole) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(whole)) return null;
  const number = Number(whole.replace(/[.,]/g, "") + (decimal ? "." + raw.slice(last + 1) : ""));
  if (!Number.isFinite(number) || number > Number.MAX_SAFE_INTEGER) return null;
  const unit = (currency || /[$₩€£¥]|[A-Z]{3}\b/.exec(match)?.[0] || "").trim().slice(0, 8);
  return { number, currency: unit };
}

function structuredPrice(root) {
  const pending = [root];
  for (let index = 0; index < pending.length && index < 20_000; index++) {
    const part = pending[index];
    if (!part || typeof part !== "object") continue;
    const types = [part["@type"]].flat().filter((type) => typeof type === "string")
      .map((type) => type.split(/[/#]/).at(-1));
    const currency = typeof part.priceCurrency === "string" ? part.priceCurrency : "";
    if (types.some((type) => type === "Offer" || type === "AggregateOffer")) {
      const amount = part.price ?? part.lowPrice ?? part.priceSpecification?.price;
      const parsed = (typeof amount === "string" || typeof amount === "number") && parsePrice(amount, currency);
      if (parsed) return parsed;
    }
    if (types.includes("Product") && part.offers) pending.push(part.offers);
    if (Array.isArray(part)) {
      for (const child of part) pending.push(child);
    } else if (part["@graph"]) {
      pending.push(part["@graph"]);
    }
  }
  return null;
}

function page(source, contentType) {
  if (/^text\/plain\b/i.test(contentType)) {
    return { lines: source.split(/\r\n?|\n/).map(spaces).filter(Boolean), structured: null };
  }
  let json = null;
  let meta = "";
  let currency = "";
  const lines = [];
  let pieces = [];
  let hidden = [];
  let heading = "";
  function flush() {
    const line = spaces(pieces.join(""));
    if (line) lines.push(line);
    pieces = [];
  }
  for (const token of tokens(source, true)) {
    const { name, attrs, rawText, close, self, text } = token;
    if (name === "script" && rawText !== undefined && !json &&
        attrs.get("type")?.split(";")[0].trim().toLowerCase() === "application/ld+json" && rawText.length <= 256_000) {
      try {
        json = structuredPrice(JSON.parse(rawText));
      } catch {
        json = null;
      }
    }
    if (name === "meta" && !close) {
      const property = (attrs.get("property") ?? attrs.get("itemprop") ?? attrs.get("name"))?.toLowerCase();
      if (["product:price:amount", "og:price:amount", "price"].includes(property)) meta ||= attrs.get("content") ?? "";
      if (["product:price:currency", "og:price:currency", "pricecurrency"].includes(property)) currency ||= attrs.get("content") ?? "";
    }
    if (name === "body" && !close) hidden = [];
    if (hidden.length === 1 && hidden[0] === "head" && ((!close && BLOCKS.has(name)) || text?.trim())) hidden = [];
    if (HIDDEN.has(name) && name !== "script" && name !== "style") {
      if (!close && !self && hidden.length < 64) hidden.push(name);
      else if (close && hidden.includes(name)) hidden.length = hidden.lastIndexOf(name);
      continue;
    }
    if (text !== undefined && hidden.at(-1) === "title" && heading.length < 200) heading += text.slice(0, 200);
    if (hidden.length || name === "script" || name === "style") continue;
    if (BLOCKS.has(name)) flush();
    if (text !== undefined) pieces.push(text);
  }
  flush();
  if (/^(?:just a moment|attention required|access denied|request blocked|verify (?:that )?you are human)\b/i.test(heading.trim())) {
    throw new AppError(422, "사이트가 접근 제한 또는 사람 확인 화면을 보냈습니다.");
  }
  return { lines, structured: json ? { ...json, method: "JSON-LD 상품 가격" } :
    meta && parsePrice(meta, currency) ? { ...parsePrice(meta, currency), method: "상품 가격 메타 태그" } : null };
}

function feed(source) {
  const stack = [];
  const entries = new Map();
  let root = "";
  let closed = false;
  let item;
  let itemDepth = 0;
  let field;
  let fieldDepth = 0;
  function invalid() {
    throw new AppError(422, "올바른 RSS 또는 Atom 피드를 읽지 못했습니다. 피드 주소를 확인해 주세요.");
  }
  for (const token of tokens(source, false)) {
    if (token.text !== undefined) {
      if (!stack.length && token.text.trim()) invalid();
      if (field) item[field] = (item[field] ?? "") + token.text;
      continue;
    }
    const name = token.name.split(":").at(-1);
    if (!token.close) {
      if (!stack.length) {
        if (closed || !["rss", "feed", "rdf"].includes(name)) invalid();
        root = name;
      }
      stack.push(token.name);
      if (stack.length > 128) invalid();
      const entry = name === "entry" && root === "feed" && stack.length === 2;
      const rssItem = name === "item" && ((root === "rdf" && stack.length === 2) ||
        (root === "rss" && stack.length === 3 && stack[1] === "channel"));
      if (entry || rssItem) {
        item = {};
        itemDepth = stack.length;
      } else if (item && stack.length === itemDepth + 1) {
        if (name === "link" && root === "feed") {
          const rel = token.attrs.get("rel") ?? "alternate";
          if (rel === "alternate") item.link ??= token.attrs.get("href");
        } else if (["title", "guid", "id", "link", "pubdate", "published", "updated", "date"].includes(name)) {
          field = name;
          fieldDepth = stack.length;
        }
      }
      if (!token.self) continue;
    }
    if (stack.at(-1) !== token.name) invalid();
    if (item && stack.length === fieldDepth) field = undefined;
    if (item && stack.length === itemDepth) {
      const title = spaces(item.title ?? "");
      const identity = [item.guid, item.id, item.link].map((value) => value?.trim()).find(Boolean) ||
        [title, (item.pubdate ?? item.published ?? item.updated ?? item.date)?.trim()].filter(Boolean).join("\n");
      if (!identity) invalid();
      const key = digest(identity);
      if (!entries.has(key)) entries.set(key, shorten(title || item.link || "제목 없는 글"));
      if (entries.size > MAX_FEED_ITEMS) throw new AppError(422, "피드는 한 번에 500개 항목까지 읽을 수 있습니다.");
      item = undefined;
    }
    stack.pop();
    if (!stack.length) closed = true;
  }
  if (!root || !closed || stack.length) invalid();
  return [...entries].map(([key, title]) => ({ key, title }));
}

function selectText(lines, config) {
  const text = lines.join("\n");
  if (config.mode === "whole") return { text, excerpt: shorten(text, 320) };
  if (config.mode === "line") {
    const line = lines.find((line) => line.includes(config.first));
    if (line !== undefined) {
      const start = Math.max(0, line.indexOf(config.first) - 60);
      return { text: line, excerpt: (start ? "…" : "") + shorten(line.slice(start), 319) };
    }
  }
  if (config.mode === "between") {
    const from = text.indexOf(config.first);
    const start = from + config.first.length;
    const end = from < 0 ? -1 : text.indexOf(config.last, start);
    if (end >= 0) {
      const selected = text.slice(start, end).trim();
      const before = text.slice(Math.max(0, start - 60), start);
      const after = text.slice(end, end + 60);
      return { text: selected, excerpt: before + shorten(selected, 200) + after };
    }
  }
  throw new AppError(422, "정한 문구를 페이지에서 찾지 못했습니다. 문구와 주소를 확인해 주세요.");
}

export function extract(config, { source, contentType = "" }) {
  if (config.kind === "feed") {
    const entries = feed(source);
    return { value: { display: entries[0]?.title ?? "아직 글이 없습니다.", entries }, method: "RSS / Atom 새 글",
      excerpt: entries.length ? shorten(entries.slice(0, 3).map(({ title }) => title).join("\n"), 320) : "아직 글이 없습니다." };
  }
  const { lines, structured } = page(source, contentType);
  if (config.kind === "price" && config.mode === "auto" && structured) {
    const { method, ...price } = structured;
    const display = formatPrice(price);
    return { value: { display, ...price }, method, excerpt: display };
  }
  if (config.kind === "price" && config.mode === "auto") {
    throw new AppError(422, "상품 구조화 가격이 없습니다. 문구 사이 또는 줄에서 가격을 찾아보세요.");
  }
  if (!lines.length) throw new AppError(422, "읽을 수 있는 글자가 없습니다. 스크립트로 그리는 페이지는 확인하기 어렵습니다.");
  if (config.kind === "stock") {
    const line = lines.find((line) => line.includes(config.first));
    const inStock = config.mode === "appears" ? line !== undefined : line === undefined;
    return { value: { display: inStock ? "구매 가능" : "품절", inStock },
      method: config.mode === "appears" ? "문구 나타남" : "문구 사라짐",
      excerpt: line === undefined ? "지정 문구가 없습니다." : selectText([line], { mode: "line", first: config.first }).excerpt };
  }
  const { text, excerpt } = selectText(lines, config);
  if (config.kind === "price") {
    const price = parsePrice(text);
    if (!price) throw new AppError(422, "정한 부분에서 가격 숫자를 읽지 못했습니다.");
    return { value: { display: formatPrice(price), ...price }, method: FILTERS[config.mode], excerpt,
      suggestion: structured?.method };
  }
  return { value: { display: shorten(text) || "빈 문구", key: digest(text) }, method: FILTERS[config.mode], excerpt };
}

function formatPrice({ number, currency }) {
  return [number.toLocaleString("en-US", { maximumFractionDigits: 12 }), currency].filter(Boolean).join(" ");
}
