import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_TUNNEL_PORT, DEFAULT_VIEW_PORT } from "./protocol.js";
import { createRelay, DEFAULT_CACHE_LIMIT_BYTES, MIN_VIEW_PASSWORD_LENGTH } from "./relay.js";

export function readRelaySettings(file) {
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`설정 파일을 읽을 수 없습니다 (${error.code ?? "JSON 형식 오류"}): ${file}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("settings.json 은 객체여야 합니다.");
  const { viewPassword = "", hosts = [], cacheLimitMB } = value;
  if (typeof viewPassword !== "string" || !Array.isArray(hosts)) {
    throw new Error("settings.json 의 viewPassword 는 문자열, hosts 는 배열이어야 합니다.");
  }
  const limit = Number(cacheLimitMB);
  return {
    viewPassword,
    hosts,
    cacheLimitBytes: Number.isFinite(limit) && limit > 0 ? limit * 1024 * 1024 : DEFAULT_CACHE_LIMIT_BYTES,
  };
}

function listen(server, port, host) {
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => {
      server.removeListener("error", fail);
      done(server.address().port);
    });
  });
}

async function main(environment) {
  const settings = readRelaySettings(resolve(environment.MUSE_BRIDGE_SETTINGS ?? "settings.json"));
  const relay = createRelay({ dataDirectory: resolve(environment.MUSE_BRIDGE_DATA ?? "data"), ...settings });
  const bind = environment.MUSE_BRIDGE_BIND ?? "127.0.0.1";
  const viewPort = await listen(relay.viewServer, Number(environment.MUSE_BRIDGE_VIEW_PORT ?? DEFAULT_VIEW_PORT), bind);
  const tunnelPort = await listen(relay.tunnelServer, Number(environment.MUSE_BRIDGE_TUNNEL_PORT ?? DEFAULT_TUNNEL_PORT), bind);
  console.log(`뮤즈 룸 다리를 켰습니다. 화면 포트 ${viewPort}, 터널 포트 ${tunnelPort}`);
  console.log(`NAS 공개 키: ${relay.publicKey}`);
  if (!relay.hasPassword) console.log(`settings.json 의 viewPassword 를 ${MIN_VIEW_PASSWORD_LENGTH}자 이상으로 적고 다시 시작하세요.`);
  if (!relay.hosts.length) console.log("settings.json 의 hosts 에 NAS 주소를 적고 다시 시작하세요.");
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void relay.stop().finally(() => process.exit(0)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
