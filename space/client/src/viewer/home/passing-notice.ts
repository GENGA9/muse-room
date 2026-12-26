// @ts-nocheck
export function passingNotice(line: { textContent: string | null }, takeOver: () => void) {
  let written: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const retract = () => {
    if (written !== null && line.textContent === written) line.textContent = "";
    written = null;
  };
  return (message: string | null, lingerMs?: number) => {
    clearTimeout(timer);
    if (message === null) return retract();
    takeOver();
    line.textContent = written = message;
    if (lingerMs !== undefined) timer = setTimeout(retract, lingerMs);
  };
}
