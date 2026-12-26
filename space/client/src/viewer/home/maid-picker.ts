// @ts-nocheck
import { createElement } from "../desktop/dom";
import silhouette from "./maid-silhouette.svg";
import type { MaidBoard, MaidRow } from "./maid-wardrobe";
import musePortrait from "./muse-portrait.webp";

const HOW_TO =
  "새 메이드를 들이려면 이 방이 아니라 뮤즈 앱의 대화에 캐릭터 그림을 한 장 이상 붙이고 ‘이 그림으로 메이드를 교체해 줘’라고 말해 주세요. 얼굴 정면·전신·옷이 보이는 그림을 여러 장 보내면 더 닮고, 등록이 끝나면 여기에 나타납니다.";
const DEFAULT_ID = "";

interface ShownRow {
  label: HTMLLabelElement;
  input: HTMLInputElement;
  face: HTMLImageElement;
  name: HTMLElement;
  detail: HTMLElement;
}

export function describeMaids({ listed, unlisted, rows, broken, chosen, worn, reading, problem }: MaidBoard): string[] {
  const notes: string[] = [];
  if (chosen && problem) notes.push(`‘${chosen.name}’ 대신 기본 뮤즈로 보입니다. ${problem}`);
  else if (chosen && reading && !worn) notes.push(`‘${chosen.name}’ 그림을 불러오는 중입니다.`);
  for (const { id, reason } of broken) {
    if (!problem || id !== chosen?.id) notes.push(`‘${id}’ 세트는 고를 수 없습니다. ${reason}`);
  }
  if (unlisted && !problem) notes.push("메이드 목록을 읽지 못했습니다. 잠시 뒤 다시 확인합니다.");
  else if (listed && rows.length === 0) notes.push("아직 등록한 메이드가 없습니다.");
  notes.push(HOW_TO);
  return notes;
}

export class MaidPicker {
  readonly content: HTMLElement[];
  private readonly list = createElement("div", { className: "maids" });
  private readonly notes = createElement("div", { className: "maid-notes" });
  private readonly rows = new Map<string, ShownRow>();
  private noted = "";

  constructor(private readonly choose: (id: string | null) => void) {
    this.list.setAttribute("role", "radiogroup");
    this.list.setAttribute("aria-label", "메이드");
    this.notes.setAttribute("role", "status");
    this.content = [this.list, this.notes];
    this.showRow({ id: DEFAULT_ID, name: "뮤즈", credit: "기본", portrait: musePortrait }, true);
  }

  show(board: MaidBoard): void {
    const { rows, chosen } = board;
    const lost = chosen && !rows.some(({ id }) => id === chosen.id);
    const listed: MaidRow[] = lost ? [...rows, { ...chosen, credit: "", portrait: null }] : rows;
    for (const [id, { label }] of this.rows) {
      if (id === DEFAULT_ID || listed.some((row) => row.id === id)) continue;
      label.remove();
      this.rows.delete(id);
    }
    this.rows.get(DEFAULT_ID)!.input.checked = chosen === null;
    for (const row of listed) this.showRow(row, row.id === chosen?.id);
    const notes = describeMaids(board);
    if (notes.join("\n") === this.noted) return;
    this.noted = notes.join("\n");
    this.notes.replaceChildren(...notes.map((textContent) => createElement("p", { className: "hint", textContent })));
  }

  private showRow({ id, name, credit, portrait }: MaidRow, checked: boolean): void {
    const row = this.rows.get(id) ?? this.addRow(id);
    row.name.textContent = name;
    row.detail.textContent = credit;
    row.input.checked = checked;
    const face = portrait ?? silhouette;
    if (row.face.dataset.shown === (portrait ? "portrait" : "silhouette") && row.face.src === face) return;
    row.face.dataset.shown = portrait ? "portrait" : "silhouette";
    row.face.src = face;
  }

  private addRow(id: string): ShownRow {
    const label = createElement("label", { className: "place maid" });
    const input = createElement("input", { type: "radio", name: "maid", value: id });
    const face = createElement("img", { className: "maid-portrait", alt: "" });
    const name = createElement("b");
    const detail = createElement("small");
    const text = createElement("span");
    text.append(name, detail);
    label.append(input, face, text);
    input.addEventListener("change", () => {
      if (input.checked) this.choose(id === DEFAULT_ID ? null : id);
    });
    this.list.append(label);
    const row = { label, input, face, name, detail };
    this.rows.set(id, row);
    return row;
  }
}
