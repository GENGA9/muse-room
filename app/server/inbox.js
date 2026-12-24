import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SayError } from "./irodori.js";
import { parseJsonObject, requireText } from "./say.js";

const DEFAULT_DIRECTORY = "../../_shared/muse-avatar/inbox";
const FILE_NAME = "inbox.jsonl";
const KEPT_MESSAGES = 500;
const MAX_FILE_LINES = KEPT_MESSAGES * 2;
const PAGE_SIZE = 100;
const MESSAGE_ID = /^\d{1,15}$/;

export function parseInboxRequest(body) {
  return { text: requireText(parseJsonObject(body).text) };
}

export function parseAfterId(value) {
  if (value === null) return 0;
  if (!MESSAGE_ID.test(value)) throw new SayError(400, "after는 0 이상의 정수 id여야 합니다.");
  return Number(value);
}

function parseStoredMessage(line) {
  try {
    const { id, text, at, fetchedAt } = JSON.parse(line);
    if (!Number.isSafeInteger(id) || typeof text !== "string" || typeof at !== "string") return null;
    return typeof fetchedAt === "string" ? { id, text, at, fetchedAt } : { id, text, at };
  } catch {
    return null;
  }
}

const toLines = (messages) => messages.map((message) => `${JSON.stringify(message)}\n`).join("");

export class Inbox {
  constructor(environment) {
    this.directory = environment.MUSE_INBOX_DIR
      ? resolve(environment.MUSE_INBOX_DIR)
      : fileURLToPath(new URL(DEFAULT_DIRECTORY, import.meta.url));
    this.file = join(this.directory, FILE_NAME);
    this.load();
  }

  load() {
    let content = "";
    try {
      content = readFileSync(this.file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") console.error(`inbox read failed: ${error.message}`);
    }
    const lines = content.split("\n").filter((line) => line.trim() !== "");
    this.messages = lines.map(parseStoredMessage).filter(Boolean).slice(-KEPT_MESSAGES);
    this.fileLines = lines.length;
    this.lastId = this.messages.reduce((highest, message) => Math.max(highest, message.id), 0);
    if (content !== "" && !content.endsWith("\n")) this.rewrite(this.messages);
  }

  add({ text }) {
    const message = { id: Math.max(Date.now(), this.lastId + 1), text, at: new Date().toISOString() };
    const messages = [...this.messages, message].slice(-KEPT_MESSAGES);
    mkdirSync(this.directory, { recursive: true });
    if (this.fileLines >= MAX_FILE_LINES) this.rewrite(messages);
    else {
      appendFileSync(this.file, toLines([message]));
      this.fileLines++;
    }
    this.messages = messages;
    this.lastId = message.id;
    return message;
  }

  newerThan(id) {
    return this.messages.filter((message) => message.id > id);
  }

  peekAfter(id) {
    const newer = this.newerThan(id);
    const messages = newer.slice(0, PAGE_SIZE).map(({ id, text, at }) => ({ id, text, at }));
    return { messages, lastId: messages.at(-1)?.id ?? id, hasMore: newer.length > messages.length };
  }

  fetchAfter(id) {
    const page = this.peekAfter(id);
    this.markFetched(this.newerThan(id).slice(0, PAGE_SIZE));
    return page;
  }

  statusAfter(id) {
    return { messages: this.newerThan(id).map(({ id, fetchedAt = null }) => ({ id, fetchedAt })) };
  }

  markFetched(page) {
    const unread = new Set(page.filter((message) => !message.fetchedAt));
    if (unread.size === 0) return;
    const fetchedAt = new Date().toISOString();
    this.messages = this.messages.map((message) => (unread.has(message) ? { ...message, fetchedAt } : message));
    try {
      this.rewrite(this.messages);
    } catch (error) {
      console.error(`inbox read mark not saved: ${error.message}`);
    }
  }

  rewrite(messages) {
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, toLines(messages));
    renameSync(temporary, this.file);
    this.fileLines = messages.length;
  }
}
