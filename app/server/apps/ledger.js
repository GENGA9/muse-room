import { AppError } from "../home-apps.js";
import { parseJsonObject } from "../say.js";
import { createLedger } from "../ledger/service.js";
import { todayIn } from "../ledger/values.js";

const services = new WeakMap();
const initial = () => ({ api: 1 });

function validate(data) {
  if (data?.api !== 1) throw new AppError(400, "가계부 API 버전을 확인할 수 없습니다.");
}

function apply() {
  throw new AppError(400, "가계부 작업은 전용 하위 경로를 사용해 주세요.");
}

function start(context) {
  const zone = process.env.MUSE_LEDGER_TIME_ZONE || "Asia/Seoul";
  todayIn(() => new Date(), zone);
  const service = createLedger(context.directory, { zone });
  services.set(context, service);
  let failed = false;
  function tick() {
    try {
      service.tick();
      failed = false;
    } catch {
      if (!failed) console.error("가계부 결제일을 확인하지 못했습니다. 가계부 화면에서 저장 상태를 확인해 주세요.");
      failed = true;
    }
  }
  tick();
  const timer = setInterval(tick, 15_000);
  timer.unref();
  return () => clearInterval(timer);
}

function route({ method, path, searchParams, body }, context) {
  if (path.length !== 1) return;
  const service = services.get(context);
  const [action] = path;
  if (method === "GET" || method === "HEAD") {
    const reads = { month: service.month, drafts: service.drafts, subscriptions: service.subscriptions, badge: service.badge };
    if (Object.hasOwn(reads, action)) {
      const result = reads[action](searchParams);
      return { body: method === "GET" ? result : undefined };
    }
    if (action === "csv") {
      const file = service.exportMonth(searchParams);
      return {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file.filename}"` },
        body: method === "GET" ? file.bytes : undefined,
      };
    }
  }
  if (method !== "POST") return;
  if (action === "user") return { body: service.user(parseJsonObject(body)) };
  if (action === "muse-drafts") return { body: service.muse(parseJsonObject(body)) };
  if (action === "claim") return { body: service.claim() };
}

function bodyLimit(path) {
  return path.length === 1 && path[0] === "muse-drafts" ? 1024 * 1024 : undefined;
}

export default { initial, validate, apply, start, route, bodyLimit };
