import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { AppError } from "../home-apps.js";
import { robotsPolicy } from "./robots.js";

export const MAX_BYTES = 2 * 1024 * 1024;
export const TIME_LIMIT = 15_000;
const SITE_GAP = 10_000;
const ROBOTS_TTL = 60 * 60_000;
const ROBOTS_CACHE_SIZE = 64;
const ROBOTS_BYTES = 512 * 1024;
const AGENT = "WebMonitor";
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const DECODERS = new Map([["gzip", createGunzip], ["deflate", createInflate], ["br", createBrotliDecompress]]);

function subnets(entries, family) {
  const list = new BlockList();
  for (const entry of entries.split(" ")) {
    const [address, prefix] = entry.split("/");
    list.addSubnet(address, Number(prefix), family);
  }
  return list;
}

const reserved4 = subnets(
  "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3",
  "ipv4",
);
const allocated6 = subnets(
  "2001:200::/23 2001:400::/23 2001:600::/23 2001:800::/22 2001:c00::/23 2001:e00::/23 2001:1200::/23 2001:1400::/22 2001:1800::/23 2001:1a00::/23 2001:1c00::/22 2001:2000::/19 2001:4000::/20 2001:5000::/20 2001:8000::/19 2001:a000::/20 2001:b000::/20 2003::/18 2400::/12 2410::/12 2600::/12 2610::/23 2620::/23 2630::/12 2800::/12 2a00::/12 2a10::/12 2c00::/12",
  "ipv6",
);
const reserved6 = subnets("2001:db8::/32 2001:4e00::/23", "ipv6");

export function publicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !reserved4.check(address);
  return family === 6 && !address.includes("%") &&
    allocated6.check(address, "ipv6") && !reserved6.check(address, "ipv6");
}

function blocked() {
  return new AppError(400, "공개 웹 주소만 확인할 수 있습니다. 내부 주소나 예약 주소는 사용할 수 없습니다.");
}

function hostOf(url) {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

export function webUrl(value) {
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\//i.test(value.trim()) ||
      /[\u0000-\u0020\\\u007f]/.test(value.trim()) || !URL.canParse(value)) {
    throw new AppError(400, "http:// 또는 https://로 시작하는 웹 주소를 입력해 주세요.");
  }
  const url = new URL(value);
  const authority = value.trim().split("/")[2];
  if (authority.includes("@") || url.username || url.password || !["", "80", "443"].includes(url.port)) {
    throw new AppError(400, "로그인 정보가 없는 80번 또는 443번 포트의 주소만 사용할 수 있습니다.");
  }
  const host = hostOf(url);
  if (isIP(host) ? !publicAddress(host) : !host.includes(".") || /(?:^|\.)(?:localhost(?:\.localdomain)?|ts\.net)$/.test(host)) {
    throw blocked();
  }
  if (!isIP(host)) url.hostname = host;
  url.hash = "";
  if (url.href.length > 2048) throw new AppError(400, "웹 주소가 너무 깁니다.");
  return url;
}

function abortable(task, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

export function requestOptions(url, pinned, signal) {
  return {
    agent: false,
    autoSelectFamily: false,
    family: pinned.family,
    signal,
    headers: { "User-Agent": AGENT, Accept: "*/*", "Accept-Encoding": "gzip, deflate, br" },
    lookup: (_host, options, done) => {
      if (options.all) done(null, [pinned]);
      else done(null, pinned.address, pinned.family);
    },
  };
}

function openStream(url, options) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    client.get(url, options, resolve).once("error", reject);
  });
}

function tooLarge() {
  return new AppError(413, "응답은 압축을 풀기 전과 후 모두 2 MiB까지 읽을 수 있습니다.");
}

async function readStream(response, signal) {
  const encoding = String(response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  const decoder = DECODERS.get(encoding);
  if (Number(response.headers["content-length"]) > MAX_BYTES) throw tooLarge();
  if (encoding !== "identity" && !decoder) throw new AppError(422, "지원하지 않는 응답 압축 방식입니다.");
  let compressed = 0;
  let size = 0;
  const chunks = [];
  const limit = new Transform({
    transform(chunk, _encoding, callback) {
      compressed += chunk.length;
      if (compressed > MAX_BYTES) callback(tooLarge());
      else callback(null, chunk);
    },
  });
  const collect = new Writable({
    write(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_BYTES) return callback(tooLarge());
      chunks.push(chunk);
      callback();
    },
  });
  await pipeline([response, limit, ...(decoder ? [decoder()] : []), collect], { signal });
  return Buffer.concat(chunks, size);
}

export function retryTime(header, now) {
  if (typeof header !== "string" || !header.trim()) return 0;
  const value = header.trim();
  const until = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isNaN(until) ? 0 : Math.max(now, Math.min(until, 8.64e15));
}

function statusError(status) {
  if ([401, 403, 429, 503].includes(status)) {
    return new AppError(422, "사이트가 확인을 거절했거나 잠시 응답할 수 없습니다 (HTTP " + status + ").");
  }
  return new AppError(422, "페이지를 읽을 수 없습니다 (HTTP " + status + ").");
}

function decode(bytes, contentType) {
  const prefix = bytes.subarray(0, 2048).toString("latin1");
  const charset = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType)?.[1] ??
    /(?:charset|encoding)\s*=\s*["']?([a-z0-9_-]+)/i.exec(prefix)?.[1] ?? "utf-8";
  try {
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
    return new TextDecoder(charset).decode(bytes);
  } catch {
    throw new AppError(422, "페이지의 문자 인코딩을 읽을 수 없습니다.");
  }
}

export const systemClock = { now: Date.now, setTimeout, clearTimeout };

export function createWebReader({ resolve = lookup, connect = openStream, clock = systemClock } = {}) {
  const sites = new Map();
  const robots = new Map();
  const requests = new Set();
  let stopped = false;

  function site(url) {
    return hostOf(url).replace(/^www\./, "");
  }

  function available(url) {
    const state = sites.get(site(url));
    return !state?.active && (state?.until ?? 0) <= clock.now();
  }

  async function read(address) {
    if (stopped) throw new AppError(503, "지켜보기 서버가 종료 중입니다.");
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = clock.setTimeout(() => controller.abort(new AppError(504, "15초 안에 페이지를 읽지 못했습니다.")), TIME_LIMIT);
    requests.add(controller);
    const held = new Map();
    let hops = 0;

    function hold(url) {
      signal.throwIfAborted();
      const key = site(url);
      let state = held.get(key);
      if (!state) {
        const now = clock.now();
        for (const [name, state] of sites) {
          if (!state.active && state.until <= now) sites.delete(name);
        }
        if (!available(url) || sites.size >= 1024) {
          throw new AppError(429, "같은 사이트가 확인 중이거나 쉬는 중입니다. 잠시 뒤 다시 시도해 주세요.",
            { retryAt: sites.get(key)?.until ?? now + SITE_GAP });
        }
        state = { active: true, until: now + SITE_GAP };
        sites.set(key, state);
        held.set(key, state);
      }
      return state;
    }

    async function request(url) {
      hold(url);
      const hostname = hostOf(url);
      const literal = isIP(hostname);
      let addresses;
      try {
        addresses = literal ? [{ address: hostname, family: literal }]
          : await abortable(resolve(hostname, { all: true, verbatim: true }), signal);
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        throw new AppError(422, "웹 주소의 DNS를 찾지 못했습니다.");
      }
      if (!addresses.length) throw new AppError(422, "웹 주소의 DNS를 찾지 못했습니다.");
      if (addresses.some(({ address, family }) => isIP(address) !== family || !publicAddress(address))) throw blocked();
      signal.throwIfAborted();
      const pinned = addresses.find(({ family }) => family === 4) ?? addresses[0];
      const response = await connect(url, requestOptions(url, pinned, signal));
      try {
        const status = response.statusCode;
        const { headers } = response;
        if (status === 429 || status === 503) {
          const until = Math.max(clock.now() + SITE_GAP, retryTime(headers["retry-after"], clock.now()));
          for (const heldSite of held.values()) heldSite.until = Math.max(heldSite.until, until);
          throw new AppError(429, statusError(status).message, { retryAt: until });
        }
        if (status !== 200) return { status, location: headers.location };
        if (headers["cf-mitigated"] === "challenge") {
          throw new AppError(422, "사이트가 접근 제한 또는 사람 확인 화면을 보냈습니다.");
        }
        const contentType = String(headers["content-type"] ?? "");
        if (contentType && !/^(?:text\/|application\/(?:[a-z0-9.+-]*\+xml|xml|rss|atom)(?:[;\s]|$))/i.test(contentType)) {
          throw new AppError(422, "HTML, 텍스트 또는 RSS/Atom 응답만 읽을 수 있습니다.");
        }
        const bytes = await readStream(response, signal);
        return { status, source: decode(bytes, contentType), contentType, size: bytes.length };
      } finally {
        response.destroy();
      }
    }

    function redirect(url, location) {
      if (typeof location !== "string" || /[\u0000-\u0020\\\u007f]/.test(location) || !URL.canParse(location, url)) {
        throw new AppError(422, "페이지가 올바르지 않은 주소로 이동합니다.");
      }
      if (++hops > 5) throw new AppError(422, "페이지가 다섯 번 넘게 이동합니다.");
      if (/^https?:\/\//i.test(location)) return webUrl(location);
      if (location.startsWith("//")) return webUrl(url.protocol + location);
      return webUrl(new URL(location, url).href);
    }

    async function checkRobots(url) {
      const origin = url.origin;
      let cached = robots.get(origin);
      if (!cached || cached.until <= clock.now()) {
        let target = new URL("/robots.txt", origin);
        let result = await request(target);
        while (REDIRECTS.has(result.status)) {
          target = redirect(target, result.location);
          if (target.pathname !== "/robots.txt" || target.search) {
            throw new AppError(422, "robots.txt가 다른 경로로 이동해 확인을 멈췄습니다.");
          }
          result = await request(target);
        }
        if (![200, 404, 410].includes(result.status)) {
          throw new AppError(422, "robots.txt를 확인할 수 없습니다 (HTTP " + result.status + ").");
        }
        if (result.size > ROBOTS_BYTES) throw new AppError(422, "robots.txt 규칙이 너무 커서 확인을 멈췄습니다.");
        if (robots.size >= ROBOTS_CACHE_SIZE) robots.delete(robots.keys().next().value);
        cached = { until: clock.now() + ROBOTS_TTL, allows: robotsPolicy(result.source ?? "", AGENT) };
        robots.set(origin, cached);
      }
      if (!cached.allows(url.pathname + url.search)) {
        throw new AppError(422, "robots.txt가 이 경로의 자동 확인을 허용하지 않습니다.");
      }
    }

    try {
      let url = webUrl(address);
      for (;;) {
        hold(url);
        await checkRobots(url);
        const result = await request(url);
        if (result.status === 200) return { ...result, url: url.href };
        if (!REDIRECTS.has(result.status)) throw statusError(result.status);
        url = redirect(url, result.location);
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof AppError) throw error;
      throw new AppError(422, "사이트 연결 또는 응답을 읽는 중 오류가 발생했습니다.");
    } finally {
      for (const state of held.values()) {
        state.active = false;
        state.until = Math.max(state.until, clock.now() + SITE_GAP);
      }
      clock.clearTimeout(timeout);
      requests.delete(controller);
    }
  }

  return {
    read,
    available,
    stop() {
      stopped = true;
      for (const request of requests) request.abort(new AppError(503, "지켜보기 서버가 종료 중입니다."));
    },
  };
}
