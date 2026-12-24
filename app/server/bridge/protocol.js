import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const PROTOCOL_VERSION = 1;
export const DEFAULT_TUNNEL_PORT = 8790;
export const DEFAULT_VIEW_PORT = 8788;
export const HANDSHAKE_TIMEOUT_MS = 10_000;
export const MAX_MESSAGE_BYTES = 1024;
export const STREAM_WINDOW_BYTES = 512 * 1024;
export const CONNECTION_WINDOW_BYTES = 32 * 1024 * 1024;
export const SESSION_MEMORY_MB = 64;
export const PING_INTERVAL_MS = 15_000;
export const PING_TIMEOUT_MS = 45_000;

const KEY_PREFIX = { nas: "mbr1-nas:", muse: "mbr1-muse:" };
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;
const NONCE = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;

export class HandshakeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function formatPublicKey(publicKey, role) {
  return `${KEY_PREFIX[role]}${publicKey.export({ format: "jwk" }).x}`;
}

export function parsePublicKey(line, role) {
  const text = String(line ?? "").trim();
  const raw = text.slice(KEY_PREFIX[role].length);
  if (!text.startsWith(KEY_PREFIX[role]) || !RAW_KEY.test(raw)) throw new HandshakeError("invalid-public-key");
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw }, format: "jwk" });
}

export function canonicalPublicKey(line, role) {
  return formatPublicKey(parsePublicKey(line, role), role);
}

function readOrCreatePrivateKey(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync("ed25519");
  try {
    writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  chmodSync(file, 0o600);
  return createPrivateKey(readFileSync(file));
}

export function loadIdentity(file, role) {
  const privateKey = readOrCreatePrivateKey(file);
  return { privateKey, publicLine: formatPublicKey(createPublicKey(privateKey), role) };
}

export function transcript({ signer, nasKey, museKey, museNonce, nasNonce }) {
  return Buffer.from(
    ["muse-room-bridge", `v${PROTOCOL_VERSION}`, signer, nasKey, museKey, museNonce, nasNonce].join("|"),
  );
}

export const createNonce = () => randomBytes(32).toString("base64url");

export function writeMessage(socket, message) {
  socket.write(`${JSON.stringify(message)}\n`);
}

export function readMessage(socket) {
  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0);
    const settle = (finish, value) => {
      socket.removeListener("data", onData);
      socket.removeListener("close", onClose);
      finish(value);
    };
    const onClose = () => settle(reject, new HandshakeError("closed"));
    const onData = (chunk) => {
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf(10);
      if (end < 0 && received.length <= MAX_MESSAGE_BYTES) return;
      socket.pause();
      if (end < 0 || end > MAX_MESSAGE_BYTES) return settle(reject, new HandshakeError("message-too-large"));
      const rest = received.subarray(end + 1);
      let message;
      try {
        message = JSON.parse(received.toString("utf8", 0, end));
        if (typeof message !== "object" || message === null) throw new TypeError();
      } catch {
        return settle(reject, new HandshakeError("invalid-message"));
      }
      settle(resolve, message);
      if (rest.length) socket.unshift(rest);
    };
    if (socket.destroyed) return reject(new HandshakeError("closed"));
    socket.on("data", onData);
    socket.on("close", onClose);
    socket.resume();
  });
}

function expectMessage(message, type, fields) {
  if (message.type === "refused") throw new HandshakeError("refused");
  if (message.type !== type) throw new HandshakeError("unexpected-message");
  for (const [name, pattern] of Object.entries(fields)) {
    const value = message[name];
    const matches = pattern instanceof RegExp ? typeof value === "string" && pattern.test(value) : value === pattern;
    if (!matches) throw new HandshakeError(name === "version" ? "version-mismatch" : "unexpected-message");
  }
  return message;
}

async function withinDeadline(socket, timeoutMs, exchange) {
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    socket.destroy();
  }, timeoutMs);
  try {
    return await exchange();
  } catch (error) {
    if (expired) throw new HandshakeError("timeout");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const signText = (privateKey, content) => sign(null, content, privateKey).toString("base64url");
const isSignedBy = (publicKey, content, signature) => verify(null, content, publicKey, Buffer.from(signature, "base64url"));

export function greetAsMuse(socket, { identity, nasKeyLine, timeoutMs = HANDSHAKE_TIMEOUT_MS }) {
  const nasKey = parsePublicKey(nasKeyLine, "nas");
  return withinDeadline(socket, timeoutMs, async () => {
    const museNonce = createNonce();
    writeMessage(socket, { type: "hello", version: PROTOCOL_VERSION, role: "muse", nonce: museNonce });
    const challenge = expectMessage(await readMessage(socket), "challenge", { version: PROTOCOL_VERSION, role: "nas", nonce: NONCE });
    if (challenge.key !== nasKeyLine) throw new HandshakeError("untrusted-peer");
    const shared = { nasKey: nasKeyLine, museKey: identity.publicLine, museNonce, nasNonce: challenge.nonce };
    writeMessage(socket, { type: "proof", role: "muse", signature: signText(identity.privateKey, transcript({ signer: "muse", ...shared })) });
    const proof = expectMessage(await readMessage(socket), "proof", { role: "nas", signature: SIGNATURE });
    if (!isSignedBy(nasKey, transcript({ signer: "nas", ...shared }), proof.signature)) throw new HandshakeError("untrusted-peer");
    writeMessage(socket, { type: "ready" });
  });
}

export function greetAsNas(socket, { identity, museKeyLine, timeoutMs = HANDSHAKE_TIMEOUT_MS }) {
  return withinDeadline(socket, timeoutMs, async () => {
    const hello = expectMessage(await readMessage(socket), "hello", { version: PROTOCOL_VERSION, role: "muse", nonce: NONCE });
    if (!museKeyLine) {
      writeMessage(socket, { type: "refused" });
      throw new HandshakeError("unregistered");
    }
    const museKey = parsePublicKey(museKeyLine, "muse");
    const nasNonce = createNonce();
    writeMessage(socket, { type: "challenge", version: PROTOCOL_VERSION, role: "nas", key: identity.publicLine, nonce: nasNonce });
    const proof = expectMessage(await readMessage(socket), "proof", { role: "muse", signature: SIGNATURE });
    const shared = { nasKey: identity.publicLine, museKey: museKeyLine, museNonce: hello.nonce, nasNonce };
    if (!isSignedBy(museKey, transcript({ signer: "muse", ...shared }), proof.signature)) {
      writeMessage(socket, { type: "refused" });
      throw new HandshakeError("untrusted-peer");
    }
    writeMessage(socket, { type: "proof", role: "nas", signature: signText(identity.privateKey, transcript({ signer: "nas", ...shared })) });
    expectMessage(await readMessage(socket), "ready", {});
  });
}

export function watchSession(session, { intervalMs = PING_INTERVAL_MS, timeoutMs = PING_TIMEOUT_MS } = {}) {
  let awaiting = null;
  const timer = setInterval(() => {
    if (awaiting || session.destroyed || session.connecting) return;
    awaiting = setTimeout(() => session.destroy(new Error("ping-timeout")), timeoutMs);
    session.ping(() => {
      clearTimeout(awaiting);
      awaiting = null;
    });
  }, intervalMs);
  session.once("close", () => {
    clearInterval(timer);
    clearTimeout(awaiting);
  });
}
