import { createReadStream, realpathSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

export function realPathOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function decodeRequestPath(url) {
  try {
    return decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\/+/, "");
  } catch {
    return null;
  }
}

export function resolveServedFile(directory, url, types) {
  const relativePath = decodeRequestPath(url);
  if (!relativePath || /[\0:\\]/.test(relativePath)) return null;
  const root = resolve(directory);
  const requested = resolve(root, relativePath);
  if (!requested.startsWith(root + sep) || !(extname(requested).toLowerCase() in types)) return null;
  const realRoot = realPathOrNull(root);
  const realFile = realPathOrNull(requested);
  return realRoot && realFile?.startsWith(realRoot + sep) ? realFile : null;
}

export function parseByteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match || (match[1] === "" && match[2] === "")) return "whole";
  if (match[1] === "") {
    const length = Math.min(Number(match[2]), size);
    return length > 0 ? { start: size - length, end: size - 1 } : "unsatisfiable";
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (match[2] !== "" && Number(match[2]) < start) return "whole";
  return start < size ? { start, end } : "unsatisfiable";
}

function finish(response, status) {
  response.statusCode = status;
  response.end();
}

export function sendFile(request, response, file, { size, mtimeMs }, types) {
  const tag = `"${size.toString(16)}-${Math.round(mtimeMs).toString(16)}"`;
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Cache-Control", "no-cache");
  response.setHeader("ETag", tag);
  if (request.headers["if-none-match"] === tag) return finish(response, 304);

  const rangeStillValid = request.headers["if-range"] === undefined || request.headers["if-range"] === tag;
  const range = rangeStillValid ? parseByteRange(request.headers.range, size) : "whole";
  if (range === "unsatisfiable") {
    response.setHeader("Content-Range", `bytes */${size}`);
    return finish(response, 416);
  }
  response.setHeader("Content-Type", types[extname(file).toLowerCase()]);
  response.setHeader("Content-Length", range === "whole" ? size : range.end - range.start + 1);
  response.statusCode = range === "whole" ? 200 : 206;
  if (range !== "whole") response.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  const stream = createReadStream(file, range === "whole" ? {} : range);
  stream.on("error", () => response.destroy());
  response.on("close", () => stream.destroy());
  stream.pipe(response);
}
