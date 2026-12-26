// @ts-nocheck
import { TEXT_SIZE_DEVICE_QUERY, TEXT_SIZE_LOCAL_KEY, textSizeDeviceKind } from "./space-settings";
import { onStorageHydrated, readRawStored, writeStored } from "./storage";

export const TEXT_SIZES = [
  { scale: 100, label: "보통 100%" },
  { scale: 115, label: "크게 115%" },
  { scale: 130, label: "아주 크게 130%" },
  { scale: 150, label: "가장 크게 150%" },
] as const;

export type TextSize = (typeof TEXT_SIZES)[number]["scale"];

const listeners = new Set<(size: TextSize) => void>();
const deviceSizes = new Map<string, TextSize>();

function validSize(value: unknown): TextSize {
  return TEXT_SIZES.find(({ scale }) => scale === value)?.scale ?? 100;
}

function parseSize(raw: string): TextSize {
  try {
    return validSize(JSON.parse(raw));
  } catch {
    return 100;
  }
}

function deviceKey(): string {
  return `${TEXT_SIZE_LOCAL_KEY}:${textSizeDeviceKind()}`;
}

function readDeviceSize(): TextSize {
  const key = deviceKey();
  try {
    return parseSize(localStorage.getItem(key) ?? "");
  } catch {
    return deviceSizes.get(key) ?? 100;
  }
}

function rememberDeviceSize(size: TextSize): void {
  const key = deviceKey();
  deviceSizes.set(key, size);
  try {
    localStorage.setItem(key, JSON.stringify(size));
  } catch {
  }
}

let currentSize = readDeviceSize();

function applySize(size: TextSize, notify = true): void {
  const changed = size !== currentSize;
  currentSize = size;
  if (typeof document !== "undefined") {
    document.documentElement?.style.setProperty("--muse-text-scale", String(size / 100));
  }
  if (!notify || !changed) return;
  for (const listener of listeners) listener(size);
  if (typeof window !== "undefined") window.dispatchEvent(new Event("resize"));
}

export function getTextSize(): TextSize {
  return currentSize;
}

export function setTextSize(value: TextSize): TextSize {
  const size = validSize(value);
  rememberDeviceSize(size);
  writeStored(TEXT_SIZE_LOCAL_KEY, size);
  applySize(size);
  return size;
}

export function stepTextSize(direction: -1 | 1): TextSize {
  const next = TEXT_SIZES[TEXT_SIZES.findIndex(({ scale }) => scale === currentSize) + direction];
  return next ? setTextSize(next.scale) : currentSize;
}

export function onTextSizeChange(listener: (size: TextSize) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

applySize(currentSize, false);

onStorageHydrated(() => {
  const stored = readRawStored(TEXT_SIZE_LOCAL_KEY);
  if (stored === null) {
    applySize(readDeviceSize());
    return;
  }
  const size = parseSize(stored);
  rememberDeviceSize(size);
  applySize(size);
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", ({ key }) => {
    if (key === null || key === deviceKey()) applySize(readDeviceSize());
  });
  if (typeof window.matchMedia === "function") {
    window.matchMedia(TEXT_SIZE_DEVICE_QUERY).addEventListener("change", () => applySize(readDeviceSize()));
  }
}
