// @ts-nocheck
export function syncChildren(host: HTMLElement, wanted: readonly HTMLElement[]): void {
  const keep = new Set<Element>(wanted);
  for (const child of Array.from(host.children)) if (!keep.has(child)) child.remove();
  wanted.forEach((node, index) => {
    const current = host.children[index] ?? null;
    if (current !== node) host.insertBefore(node, current);
  });
}

export function createKeyedHost(host: HTMLElement): (value: unknown, build: () => readonly HTMLElement[]) => void {
  let shownKey: string | null = null;
  return (value, build) => {
    const key = JSON.stringify(value) ?? "";
    if (key === shownKey) return;
    shownKey = key;
    host.replaceChildren(...build());
  };
}
