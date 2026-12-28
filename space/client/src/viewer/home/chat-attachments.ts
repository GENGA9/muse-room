// @ts-nocheck
import type { ChatLine } from "../desktop/chat-log";
import { createElement } from "../desktop/dom";
import "./chat-attachments.css";
import { icon } from "./icons";
import { isRecord } from "./storage";

export interface AttachmentInfo {
  id: string;
  kind: "image" | "text";
  name: string;
  bytes: number;
  width: number | null;
  height: number | null;
}

export interface AttachedLine extends ChatLine {
  attachments?: readonly AttachmentInfo[];
}

export interface PreparedAttachment {
  id: string;
  kind: "image" | "text";
  name: string;
  mime: "image/jpeg" | "image/png" | "text/plain";
  data: string;
  width?: number;
  height?: number;
  thumb?: string;
}

export interface AttachmentDesk {
  upload(attachment: PreparedAttachment): Promise<AttachmentInfo>;
  discard(id: string): Promise<void>;
  picture(id: string, size: "thumb" | "full"): Promise<string>;
}

export const MAX_ATTACHMENTS = 4;

const MAX_SOURCE_PICTURE_BYTES = 40_000_000;
const MAX_PICTURE_BYTES = 600_000;
const MAX_THUMB_BYTES = 45_000;
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_SOURCE_TEXT_BYTES = MAX_TEXT_BYTES * 2;
const MAX_NAME_LENGTH = 180;
const UPLOAD_LIMIT_MS = 90_000;
const FULL_PICTURES_KEPT = 3;
const JPEG_QUALITIES = [0.92, 0.85, 0.75, 0.65];
const THUMB_QUALITIES = [0.8, 0.6, 0.4];
const SHRINKS = [1, 0.75, 0.5];

const PICTURE_FIT = { long: 1600, short: 720, longest: 4800 };
const THUMB_FIT = { long: 320, short: 160, longest: 640 };

const PICTURE_NAME = /\.(?:jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;
const REFUSED_NAME = /\.(?:pdf|zip|7z|rar|tar|gz|tgz|docx?|xlsx?|pptx?|hwpx?|odt|ods|odp|pages|numbers|key|epub)$/i;
const REFUSED_TYPE = /^(?:audio|video)\/|pdf|zip|compressed|msword|officedocument|ms-excel|ms-powerpoint|hwp/i;
const REFUSED_STARTS = ["%PDF-", "PK\u0003\u0004"];

const CLIP_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M16.500 6v11.500a4 4 0 0 1-8 0V5a2.500 2.500 0 0 1 5 0v10.500a1 1 0 0 1-2 0V6H10v9.500a2.500 2.500 0 0 0 5 0V5a4 4 0 0 0-8 0v12.500a5.500 5.500 0 0 0 11 0V6z"/></svg>';
const FILE_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l5 5v13H6zM8 5v14h9V9h-4V5zM10 12h5v1.500h-5zM10 15h5v1.500h-5z"/></svg>';

const UNSUPPORTED = "PDF·압축 파일·오피스 문서·소리·영상은 아직 받을 수 없습니다. 그림이나 글 파일(txt·md·csv·json·코드)을 골라 주세요.";
const TOO_LARGE_PICTURE = "그림이 너무 큽니다. 더 작은 그림을 골라 주세요.";
const UNREADABLE_PICTURE = "이 브라우저에서 열 수 없는 그림입니다. JPEG나 PNG로 바꿔 보내 주세요.";
const TOO_MANY = `한 번에 ${MAX_ATTACHMENTS}개까지 보낼 수 있습니다.`;

export class RefusedFile extends Error {}

export function attachmentsOf(line: ChatLine): readonly AttachmentInfo[] {
  const { attachments } = line as AttachedLine;
  return Array.isArray(attachments) ? attachments.filter((item) => isRecord(item) && typeof item.id === "string") : [];
}

export function fitPicture(width: number, height: number, fit = PICTURE_FIT): { width: number; height: number } {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, Math.max(fit.long / long, Math.min(fit.short / short, fit.longest / long)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function decodeTextBytes(bytes: Uint8Array): string | null {
  const marked = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  for (const encoding of marked ? [marked] : ["utf-8", "euc-kr"]) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      return text.includes("\0") ? null : text;
    } catch {
      continue;
    }
  }
  return null;
}

function createAttachmentId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `att-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function shortName(name: string): string {
  const cleaned = name.trim() || "첨부";
  if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;
  const extension = /\.[^.]{1,10}$/.exec(cleaned)?.[0] ?? "";
  return cleaned.slice(0, MAX_NAME_LENGTH - extension.length) + extension;
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("파일을 읽지 못했습니다."));
    reader.readAsDataURL(blob);
  });
}

async function readBase64(blob: Blob): Promise<string> {
  const url = await readDataUrl(blob);
  return url.slice(url.indexOf(",") + 1);
}

interface OpenedPicture {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

async function openPicture(file: File): Promise<OpenedPicture> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    const image = new Image();
    image.src = await readDataUrl(file);
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => {} };
  }
}

function drawPicture({ source, width, height }: OpenedPicture, fit: typeof PICTURE_FIT, shrink = 1) {
  const fitted = fitPicture(width, height, fit);
  const size = { width: Math.max(1, Math.round(fitted.width * shrink)), height: Math.max(1, Math.round(fitted.height * shrink)) };
  const canvas = createElement("canvas", size);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("그림을 그릴 수 없습니다.");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, size.width, size.height);
  return { canvas, context, ...size };
}

type DrawnPicture = ReturnType<typeof drawPicture>;

function isSeeThrough({ context, width, height }: DrawnPicture): boolean {
  const { data } = context.getImageData(0, 0, width, height);
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true;
  return false;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("그림을 바꾸지 못했습니다."))), type, quality);
  });
}

async function toOpaqueJpeg({ canvas, context, width, height }: DrawnPicture, qualities: readonly number[], limit: number): Promise<Blob | null> {
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  for (const quality of qualities) {
    const jpeg = await toBlob(canvas, "image/jpeg", quality);
    if (jpeg.size <= limit) return jpeg;
  }
  return null;
}

async function encodePicture(opened: OpenedPicture, wasPhoto: boolean): Promise<{ blob: Blob; width: number; height: number }> {
  for (const shrink of SHRINKS) {
    const drawn = drawPicture(opened, PICTURE_FIT, shrink);
    const { width, height } = drawn;
    if (!wasPhoto) {
      const png = await toBlob(drawn.canvas, "image/png");
      if (png.size <= MAX_PICTURE_BYTES) return { blob: png, width, height };
      if (shrink !== SHRINKS.at(-1) && isSeeThrough(drawn)) continue;
    }
    const jpeg = await toOpaqueJpeg(drawn, JPEG_QUALITIES, MAX_PICTURE_BYTES);
    if (jpeg) return { blob: jpeg, width, height };
  }
  throw new RefusedFile(TOO_LARGE_PICTURE);
}

async function preparePicture(id: string, file: File): Promise<PreparedAttachment> {
  if (file.size > MAX_SOURCE_PICTURE_BYTES) throw new RefusedFile("그림이 너무 큽니다. 40MB까지 고를 수 있습니다.");
  let opened: OpenedPicture;
  try {
    opened = await openPicture(file);
  } catch {
    throw new RefusedFile(UNREADABLE_PICTURE);
  }
  try {
    const { blob, width, height } = await encodePicture(opened, /jpe?g|hei[cf]/i.test(file.type || file.name));
    const thumb = await toOpaqueJpeg(drawPicture(opened, THUMB_FIT), THUMB_QUALITIES, MAX_THUMB_BYTES);
    if (!thumb) throw new RefusedFile(TOO_LARGE_PICTURE);
    return {
      id,
      kind: "image",
      name: shortName(file.name),
      mime: blob.type === "image/png" ? "image/png" : "image/jpeg",
      width,
      height,
      data: await readBase64(blob),
      thumb: await readBase64(thumb),
    };
  } finally {
    opened.close();
  }
}

async function prepareText(id: string, file: File): Promise<PreparedAttachment> {
  const tooLong = () => new RefusedFile("글 파일이 너무 큽니다. 512KB까지 보낼 수 있습니다.");
  const start = await file.slice(0, 8).text();
  if (REFUSED_STARTS.some((mark) => start.startsWith(mark))) throw new RefusedFile(UNSUPPORTED);
  if (file.size > MAX_SOURCE_TEXT_BYTES) throw tooLong();
  const text = decodeTextBytes(new Uint8Array(await file.arrayBuffer()));
  if (text === null) throw new RefusedFile(UNSUPPORTED);
  if (!text.trim()) throw new RefusedFile("내용이 없는 파일입니다.");
  const blob = new Blob([text], { type: "text/plain" });
  if (blob.size > MAX_TEXT_BYTES) throw tooLong();
  return { id, kind: "text", name: shortName(file.name), mime: "text/plain", data: await readBase64(blob) };
}

export async function prepareAttachment(id: string, file: File): Promise<PreparedAttachment> {
  if (REFUSED_NAME.test(file.name) || REFUSED_TYPE.test(file.type)) throw new RefusedFile(UNSUPPORTED);
  const isPicture = PICTURE_NAME.test(file.name) || (file.type.startsWith("image/") && !file.type.startsWith("image/svg"));
  return isPicture ? preparePicture(id, file) : prepareText(id, file);
}

async function withinUploadLimit<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("올리는 데 너무 오래 걸립니다.")), UPLOAD_LIMIT_MS);
  });
  try {
    return await Promise.race([request, limit]);
  } finally {
    clearTimeout(timer);
  }
}

function describeSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export class PictureShelf {
  private readonly thumbs = new Map<string, Promise<string>>();
  private readonly fulls = new Map<string, Promise<string>>();

  constructor(private readonly desk: Pick<AttachmentDesk, "picture">) {}

  keepThumb(id: string, url: string): void {
    this.thumbs.set(id, Promise.resolve(url));
  }

  thumb(id: string): Promise<string> {
    return this.read(this.thumbs, id, "thumb");
  }

  full(id: string): Promise<string> {
    const picture = this.read(this.fulls, id, "full");
    for (const old of [...this.fulls.keys()].slice(0, -FULL_PICTURES_KEPT)) this.fulls.delete(old);
    return picture;
  }

  private read(shelf: Map<string, Promise<string>>, id: string, size: "thumb" | "full"): Promise<string> {
    const known = shelf.get(id);
    if (known) return known;
    const picture = this.desk.picture(id, size);
    shelf.set(id, picture);
    picture.catch(() => {
      if (shelf.get(id) === picture) shelf.delete(id);
    });
    return picture;
  }
}

type DraftState = "preparing" | "uploading" | "ready" | "failed";

const DRAFT_STATUS: Readonly<Record<DraftState, string>> = {
  preparing: "준비 중",
  uploading: "올리는 중",
  ready: "",
  failed: "올리지 못했습니다",
};

interface Draft {
  readonly id: string;
  readonly file: File;
  readonly element: HTMLLIElement;
  readonly preview: HTMLSpanElement;
  readonly status: HTMLElement;
  readonly retry: HTMLButtonElement;
  prepared: PreparedAttachment | null;
  info: AttachmentInfo | null;
  state: DraftState;
}

export class AttachmentTray {
  readonly element = createElement("div", { className: "attach-tray", hidden: true });
  readonly button = createElement("button", { type: "button", className: "attach-button", title: "그림이나 파일 첨부", ariaLabel: "그림이나 파일 첨부" });
  readonly picker = createElement("input", { type: "file", multiple: true, hidden: true, tabIndex: -1 });
  private readonly list = createElement("ul", { className: "attach-list", ariaLabel: "보낼 첨부" });
  private readonly notice = createElement("p", { className: "attach-notice" });
  private drafts: Draft[] = [];
  private work: Promise<void> = Promise.resolve();

  constructor(
    private readonly desk: AttachmentDesk,
    private readonly shelf: PictureShelf,
    private readonly prepare: typeof prepareAttachment = prepareAttachment,
  ) {
    this.button.innerHTML = CLIP_ICON;
    this.notice.setAttribute("role", "status");
    this.button.addEventListener("click", () => this.picker.click());
    this.picker.addEventListener("change", () => {
      const files = Array.from(this.picker.files ?? []);
      this.picker.value = "";
      this.add(files);
    });
    this.element.append(this.list, this.notice);
  }

  get isEmpty(): boolean {
    return this.drafts.length === 0;
  }

  get ready(): AttachmentInfo[] {
    return this.drafts.flatMap(({ info }) => (info ? [info] : []));
  }

  add(files: readonly File[]): void {
    const taken = files.slice(0, MAX_ATTACHMENTS - this.drafts.length);
    this.tell(taken.length < files.length ? TOO_MANY : "");
    for (const file of taken) {
      const draft = this.createDraft(file);
      this.drafts.push(draft);
      this.list.append(draft.element);
      this.enqueue(() => this.process(draft));
    }
    this.refresh();
  }

  async settle(): Promise<boolean> {
    for (let seen: Promise<void> | null = null; seen !== this.work; ) {
      seen = this.work;
      await seen;
    }
    return this.drafts.every(({ state }) => state === "ready");
  }

  release(sent: readonly AttachmentInfo[]): void {
    const ids = new Set(sent.map(({ id }) => id));
    for (const draft of this.drafts) if (ids.has(draft.id)) draft.element.remove();
    this.drafts = this.drafts.filter(({ id }) => !ids.has(id));
    this.tell("");
  }

  private createDraft(file: File): Draft {
    const preview = createElement("span", { className: "attach-preview" });
    preview.innerHTML = FILE_ICON;
    const status = createElement("small");
    status.setAttribute("role", "status");
    const retry = createElement("button", { type: "button", className: "attach-retry secondary", textContent: "다시 시도", hidden: true });
    const remove = createElement("button", { type: "button", className: "attach-remove", title: "빼기", ariaLabel: `${file.name} 빼기` });
    remove.innerHTML = icon("close");
    const text = createElement("span", { className: "attach-text" });
    text.append(createElement("b", { textContent: file.name, title: file.name }), status, retry);
    const element = createElement("li", { className: "attach-draft" });
    element.append(preview, text, remove);
    const draft: Draft = { id: createAttachmentId(), file, element, preview, status, retry, prepared: null, info: null, state: "preparing" };
    this.show(draft, "preparing");
    retry.addEventListener("click", () => {
      this.show(draft, "uploading");
      this.enqueue(() => this.process(draft));
    });
    remove.addEventListener("click", () => this.remove(draft));
    return draft;
  }

  private show(draft: Draft, state: DraftState): void {
    draft.state = state;
    draft.element.dataset.state = state;
    draft.status.textContent = state === "ready" && draft.info ? describeSize(draft.info.bytes) : DRAFT_STATUS[state];
    draft.retry.hidden = state !== "failed";
  }

  private async process(draft: Draft): Promise<void> {
    if (!this.drafts.includes(draft)) return;
    try {
      draft.prepared ??= await this.prepare(draft.id, draft.file);
    } catch (error) {
      if (!this.drafts.includes(draft)) return;
      if (!(error instanceof RefusedFile)) console.warn("attachment could not be read", error);
      this.drop(draft);
      this.tell(`${draft.file.name}: ${error instanceof RefusedFile ? error.message : "파일을 읽지 못했습니다."}`);
      return;
    }
    if (!this.drafts.includes(draft)) return;
    if (draft.prepared.thumb) {
      const url = `data:image/jpeg;base64,${draft.prepared.thumb}`;
      this.shelf.keepThumb(draft.id, url);
      draft.preview.replaceChildren(createElement("img", { src: url, alt: "" }));
    }
    this.show(draft, "uploading");
    try {
      draft.info = await withinUploadLimit(this.desk.upload(draft.prepared));
      this.show(draft, "ready");
    } catch (error) {
      console.warn("attachment upload failed", error);
      this.show(draft, "failed");
    }
  }

  private remove(draft: Draft): void {
    this.drop(draft);
    this.tell("");
    this.button.focus();
    this.enqueue(async () => {
      if (!draft.prepared) return;
      await withinUploadLimit(this.desk.discard(draft.id)).catch((error) => console.warn("attachment discard failed", error));
    });
  }

  private drop(draft: Draft): void {
    this.drafts = this.drafts.filter((kept) => kept !== draft);
    draft.element.remove();
    this.refresh();
  }

  private enqueue(job: () => Promise<void>): void {
    this.work = this.work.then(job);
  }

  private tell(message: string): void {
    this.notice.textContent = message;
    this.refresh();
  }

  private refresh(): void {
    this.element.hidden = this.isEmpty && !this.notice.textContent;
    this.list.hidden = this.isEmpty;
  }
}

function whenVisible(element: Element, show: () => void): void {
  if (typeof IntersectionObserver === "undefined") return show();
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
    observer.disconnect();
    show();
  });
  observer.observe(element);
}

export class AttachmentGallery {
  readonly viewer = createElement("dialog", { className: "picture-viewer" });
  private readonly picture = createElement("img", { alt: "" });
  private readonly problem = createElement("p", { className: "picture-problem" });
  private shownId = "";

  constructor(private readonly shelf: PictureShelf) {
    const close = createElement("button", { type: "button", className: "picture-close", title: "닫기", ariaLabel: "닫기" });
    close.innerHTML = icon("close");
    this.problem.setAttribute("role", "status");
    this.viewer.append(this.picture, this.problem, close);
    this.viewer.addEventListener("click", () => this.viewer.close());
    this.viewer.addEventListener("keydown", (event) => event.stopPropagation());
    this.viewer.addEventListener("close", () => {
      window.removeEventListener("popstate", this.closeOnBack);
      this.shownId = "";
      this.picture.removeAttribute("src");
    });
  }

  show(attachments: readonly AttachmentInfo[]): HTMLElement {
    const group = createElement("div", { className: "chat-attachments" });
    group.append(...attachments.map((info) => (info.kind === "image" ? this.showPicture(info) : this.showFile(info))));
    return group;
  }

  private readonly closeOnBack = () => this.viewer.close();

  private showFile({ name, bytes }: AttachmentInfo): HTMLElement {
    const file = createElement("span", { className: "chat-file" });
    file.innerHTML = FILE_ICON;
    file.append(createElement("b", { textContent: name, title: name }), createElement("small", { textContent: describeSize(bytes) }));
    return file;
  }

  private showPicture(info: AttachmentInfo): HTMLElement {
    const button = createElement("button", { type: "button", className: "chat-picture", ariaLabel: `${info.name} 크게 보기` });
    button.style.aspectRatio = String(Math.min(2, Math.max(0.6, (info.width || 1) / (info.height || 1))));
    const load = async () => {
      delete button.dataset.failed;
      button.replaceChildren();
      try {
        button.replaceChildren(createElement("img", { src: await this.shelf.thumb(info.id), alt: "", draggable: false }));
      } catch (error) {
        console.warn("attachment picture failed", error);
        button.dataset.failed = "";
        button.replaceChildren(createElement("small", { textContent: "그림을 불러오지 못했습니다. 눌러서 다시 시도" }));
      }
    };
    button.addEventListener("click", () => void (button.dataset.failed === undefined ? this.enlarge(info) : load()));
    whenVisible(button, () => void load());
    return button;
  }

  private async enlarge({ id, name }: AttachmentInfo): Promise<void> {
    this.shownId = id;
    this.problem.textContent = "";
    this.picture.alt = name;
    this.viewer.setAttribute("aria-label", name);
    this.viewer.showModal();
    window.addEventListener("popstate", this.closeOnBack);
    const isShown = () => this.shownId === id;
    const full = this.shelf.full(id);
    void this.shelf.thumb(id).then((url) => {
      if (isShown() && !this.picture.hasAttribute("src")) this.picture.src = url;
    }, () => {});
    try {
      const url = await full;
      if (isShown()) this.picture.src = url;
    } catch (error) {
      console.warn("attachment picture failed", error);
      if (isShown()) this.problem.textContent = "큰 그림을 불러오지 못했습니다. 닫고 다시 눌러 주세요.";
    }
  }
}
