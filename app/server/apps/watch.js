import { parseJsonObject } from "../say.js";
import { apply, validate } from "../watch/settings.js";
import { createWatchService } from "../watch/service.js";

const services = new WeakMap();

function start(context) {
  const service = createWatchService(context);
  services.set(context, service);
  service.start();
  return () => service.stop();
}

function route({ method, path, body }, context) {
  const service = services.get(context);
  const [action, id, extra] = path;
  if (extra !== undefined) return;
  if (method === "GET" || method === "HEAD") {
    const read = action === "state" && id === undefined ? () => service.state()
      : action === "changes" && id !== undefined ? () => service.changes(id)
      : action === "jobs" && id !== undefined ? () => service.jobStatus(id) : null;
    if (!read) return;
    const result = read();
    return method === "HEAD" ? {} : { body: result };
  }
  if (method !== "POST" || id !== undefined) return;
  if (!["preview", "check", "settings", "seen", "claim"].includes(action)) return;
  const input = parseJsonObject(body);
  switch (action) {
    case "preview": return { status: 202, body: service.preview(input.draft, input.item) };
    case "check": return { status: 202, body: service.manual(input.id) };
    case "settings": return { body: service.settings(input) };
    case "seen": service.seen(input.through); return { status: 204 };
    case "claim": return { body: service.notify() };
  }
}

export default { initial: () => ({ items: [] }), validate, apply, start, route };
