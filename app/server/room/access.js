import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "muse_room";
export const MAX_FAILURES = 10;
export const FAILURE_WINDOW_MS = 10 * 60_000;
const SESSION_MS = 30 * 24 * 60 * 60_000;
const MAX_LOGIN_BYTES = 4096;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const LOOPBACK_ADDRESS = /^(127\.|::1$|::ffff:127\.)/;
const PROXY_HEADER = /^(x-forwarded-.+|x-real-ip|forwarded|via|cf-connecting-ip|true-client-ip)$/;

export const isProxied = ({ headers }) => Object.keys(headers).some((name) => PROXY_HEADER.test(name));

export function isDirectLoopback(request) {
  return (
    LOOPBACK_ADDRESS.test(request.socket.remoteAddress ?? "") &&
    !isProxied(request) &&
    LOOPBACK_HOST.test(request.headers.host ?? "")
  );
}

function looksLikeBrowser({ headers }) {
  return (
    headers.origin !== undefined ||
    headers.cookie !== undefined ||
    headers["sec-fetch-site"] !== undefined ||
    /^Mozilla/i.test(headers["user-agent"] ?? "")
  );
}

const digest = (text) => createHash("sha256").update(text).digest();
const sameText = (left, right) => timingSafeEqual(digest(left), digest(right));

function headerPassword({ headers }) {
  const [, scheme, value] = /^(Bearer|Basic) +(.+)$/i.exec(headers.authorization ?? "") ?? [];
  if (!scheme) return null;
  if (scheme.toLowerCase() === "bearer") return value;
  const pair = Buffer.from(value, "base64").toString("utf8");
  return pair.slice(pair.indexOf(":") + 1);
}

function cookieValue({ headers }, name) {
  for (const part of (headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

function createFailureLimit(now) {
  const records = new Map();
  const current = (key) => {
    const record = records.get(key);
    if (record && record.until > now()) return record;
    records.delete(key);
    return null;
  };
  return {
    retryAfter(key) {
      const record = current(key);
      return record && record.count >= MAX_FAILURES ? Math.ceil((record.until - now()) / 1000) : 0;
    },
    fail(key) {
      const record = current(key) ?? { count: 0, until: now() + FAILURE_WINDOW_MS };
      record.count++;
      records.set(key, record);
    },
  };
}

const ROOM_LOGIN = { title: "뮤즈 룸 로그인", heading: "뮤즈 룸", prompt: "접근 암호를 입력해 주세요.", label: "접근 암호", action: "login" };

function loginPage(message, { title, heading, prompt, label, action }) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(160deg,#eef4ff,#f8f6fb);font:16px/1.6 system-ui,sans-serif;color:#2b3245}
form{box-sizing:border-box;width:min(22rem,92vw);padding:2rem;border-radius:1.25rem;background:#ffffffd9;box-shadow:0 1rem 3rem #5a6b9a26;display:grid;gap:.85rem}
h1{margin:0;font-size:1.35rem}
p{margin:0;font-size:.9rem;color:#5b6478}
p.error{color:#b3261e}
input,button{font:inherit;padding:.7rem .9rem;border-radius:.7rem;border:1px solid #c9d1e4}
button{border:0;background:#4a67c8;color:#fff;cursor:pointer}
</style>
</head>
<body>
<form method="post" action="${action}">
<h1>${heading}</h1>
<p>${prompt}</p>
${message ? `<p class="error" role="alert">${message}</p>` : ""}
<input type="password" name="password" autocomplete="current-password" aria-label="${label}" required autofocus>
<button type="submit">들어가기</button>
</form>
</body>
</html>
`;
}

function sendPage(response, status, message, page) {
  response.statusCode = status;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(loginPage(message, page));
}

function sendJson(response, status, message) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ error: message }));
}

export function createAccess({
  password,
  secret,
  publicOrigin,
  trustLoopback,
  allowHeaderAuth = true,
  now = Date.now,
  report = console.warn,
  acceptsOrigin,
  cookieName = SESSION_COOKIE,
  sessionMs = SESSION_MS,
  page = ROOM_LOGIN,
}) {
  const failures = createFailureLimit(now);
  const sessionKey = password === null ? null : createHmac("sha256", secret).update(password).digest();
  const sign = (expires) => createHmac("sha256", sessionKey).update(String(expires)).digest("base64url");

  function hasSession(request) {
    const [expires, signature] = (cookieValue(request, cookieName) ?? "").split(".");
    return Boolean(signature) && Number(expires) > now() && sameText(signature, sign(expires));
  }

  function isOwnOrigin(request) {
    if (acceptsOrigin) return acceptsOrigin(request);
    const { origin, host } = request.headers;
    if (origin === publicOrigin) return true;
    return isDirectLoopback(request) && origin === `http://${host}`;
  }

  const attemptKey = (request, channel) =>
    channel === "header"
      ? `header|${isDirectLoopback(request) ? "local" : "remote"}|${request.socket.remoteAddress}`
      : `login|${request.socket.remoteAddress}`;

  function authenticate(request) {
    if (password === null) {
      return isDirectLoopback(request)
        ? { via: "local" }
        : { status: 403, message: "접근 암호가 설정되지 않아 외부 접속을 받지 않습니다." };
    }
    const offered = allowHeaderAuth ? headerPassword(request) : null;
    const key = attemptKey(request, "header");
    const retryAfter = offered === null ? 0 : failures.retryAfter(key);
    if (offered !== null && !retryAfter && sameText(offered, password)) return { via: "header" };
    if (hasSession(request)) return { via: "session" };
    if (retryAfter) return { status: 429, message: "시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.", retryAfter };
    if (offered !== null) {
      failures.fail(key);
      return { status: 401, message: "접근 암호가 맞지 않습니다." };
    }
    if (trustLoopback && isDirectLoopback(request) && !looksLikeBrowser(request)) return { via: "local" };
    return { status: 401, message: "로그인이 필요합니다." };
  }

  function check(request, { isStaticRead }) {
    const verdict = authenticate(request);
    if (verdict.status) return verdict;
    if (isStaticRead) return verdict;
    const { origin } = request.headers;
    if (origin !== undefined && !isOwnOrigin(request)) {
      report(`다른 출처의 요청을 거절했습니다: ${JSON.stringify(origin)}`);
      return { status: 403, message: "이 뮤즈 룸의 화면에서 보낸 요청만 받습니다." };
    }
    if (origin === undefined && verdict.via === "session" && !SAFE_METHODS.has(request.method)) {
      return { status: 403, message: "출처(Origin)가 없는 쓰기 요청은 받지 않습니다." };
    }
    return verdict;
  }

  function sessionCookie(request) {
    const expires = now() + sessionMs;
    const secure =
      request.headers["x-forwarded-proto"] === "https" ||
      (publicOrigin?.startsWith("https:") && !LOOPBACK_HOST.test(request.headers.host ?? ""));
    return `${cookieName}=${expires}.${sign(expires)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionMs / 1000}${secure ? "; Secure" : ""}`;
  }

  function receiveLogin(request, response, body) {
    const key = attemptKey(request, "login");
    const retryAfter = failures.retryAfter(key);
    if (retryAfter) {
      response.setHeader("Retry-After", String(retryAfter));
      return sendPage(response, 429, "시도가 너무 많습니다. 10분 뒤에 다시 시도하세요.", page);
    }
    if (!sameText(new URLSearchParams(body).get("password") ?? "", password)) {
      failures.fail(key);
      return sendPage(response, 401, "암호가 맞지 않습니다.", page);
    }
    response.statusCode = 303;
    response.setHeader("Set-Cookie", sessionCookie(request));
    response.setHeader("Location", "./");
    response.end();
  }

  function handleLogin(request, response) {
    if (password === null) {
      response.statusCode = 303;
      response.setHeader("Location", "./");
      return response.end();
    }
    if (request.method === "GET" || request.method === "HEAD") return sendPage(response, 200, "", page);
    if (request.method !== "POST") return sendJson(response, 405, "method not allowed");
    if (!isOwnOrigin(request)) {
      report(`로그인 요청의 출처가 다릅니다. 받은 주소: ${JSON.stringify(request.headers.origin ?? null)}, 설정한 publicUrl: ${publicOrigin ?? "없음"}`);
      return sendPage(response, 403, "이 주소는 뮤즈 룸에 등록된 공개 주소가 아닙니다. 설정의 publicUrl을 확인하세요.", page);
    }
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_LOGIN_BYTES) chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > MAX_LOGIN_BYTES) return sendJson(response, 413, "body too large");
      receiveLogin(request, response, Buffer.concat(chunks).toString("utf8"));
    });
  }

  function deny(request, response, { status, message, retryAfter }) {
    if (retryAfter) response.setHeader("Retry-After", String(retryAfter));
    const wantsPage = request.method === "GET" && /\btext\/html\b/.test(request.headers.accept ?? "");
    if (wantsPage && status === 401) return sendPage(response, status, "", page);
    sendJson(response, status, message);
  }

  function confirmPassword(request, offered) {
    const key = attemptKey(request, "confirm");
    const retryAfter = failures.retryAfter(key);
    if (retryAfter) return { status: 429, retryAfter };
    if (sameText(offered, password)) return { status: 200 };
    failures.fail(key);
    return { status: 401 };
  }

  return { check, deny, handleLogin, confirmPassword };
}
