import { AppError } from "../home-apps.js";
import { createUsageService } from "../usage/service.js";

const ANSWER_WAIT_MS = 4000;
const services = new WeakMap();
const initial = () => ({ api: 1 });

function validate(data) {
  if (data?.api !== 1) throw new AppError(400, "사용량 API 버전을 확인할 수 없습니다.");
}

function apply() {
  throw new AppError(400, "사용량은 읽기만 할 수 있습니다.");
}

function start(context) {
  const service = createUsageService(context.directory);
  services.set(context, service);
  service.start();
  return () => service.stop();
}

function settled(promise) {
  let timer;
  const patience = new Promise((done) => (timer = setTimeout(done, ANSWER_WAIT_MS)));
  return Promise.race([promise, patience]).finally(() => clearTimeout(timer));
}

async function route({ method, path }, context) {
  if (path.length !== 1) return;
  const service = services.get(context);
  const [action] = path;
  if (action === "state" && (method === "GET" || method === "HEAD")) {
    return { body: method === "GET" ? service.state() : undefined };
  }
  if (action === "refresh" && method === "POST") {
    await settled(service.refresh({ manual: true }));
    return { body: service.state() };
  }
}

export default { initial, validate, apply, start, route };
