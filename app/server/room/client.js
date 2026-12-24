import { request as httpRequest } from "node:http";

const REQUEST_TIMEOUT_MS = 20_000;
const WILDCARD_HOSTS = { "0.0.0.0": "127.0.0.1", "::": "::1" };

export function reachableHost(host) {
  return WILDCARD_HOSTS[host] ?? host;
}

export function addressOf(host, port) {
  const reachable = reachableHost(host);
  return `http://${reachable.includes(":") ? `[${reachable}]` : reachable}:${port}`;
}

export function callRoom({ host, port }, path, { method = "GET", headers = {}, body, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const length = body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) };
    const outgoing = httpRequest(
      { host: reachableHost(host), port, path, method, headers: { ...headers, ...length }, timeout: timeoutMs },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }),
        );
        response.on("error", reject);
      },
    );
    outgoing.on("timeout", () => outgoing.destroy(new Error("응답 시간이 지났습니다.")));
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

export function authorization(password) {
  return password ? { Authorization: `Bearer ${password}` } : {};
}
