import { get } from "node:http";
import { DEFAULT_VIEW_PORT } from "./protocol.js";

const port = Number(process.env.MUSE_BRIDGE_VIEW_PORT ?? DEFAULT_VIEW_PORT);
const fail = () => process.exit(1);
setTimeout(fail, 4000).unref();

get({ host: "127.0.0.1", port, path: "/healthz", agent: false }, (response) => {
  if (response.statusCode !== 200) fail();
  response.resume();
}).on("error", fail);
