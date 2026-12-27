// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { MapMarker, MapPanel } from "../contract";
import { createKeyedHost } from "../reading/dom-sync";
import type { PlayerTools } from "../shells/types";
import { actionButton, createEditor, type Editor } from "./editor";
import { emptyLine, row, type RowContent, rowList, text } from "./pieces";

export interface MarkerBoard {
  element: HTMLElement;
  update(map: MapPanel, busy: boolean): void;
  canAdd(): boolean;
  addAt(placeId: string): void;
}

export interface MarkerBoardOptions {
  player: PlayerTools | undefined;
  describe(marker: MapMarker, index: number): RowContent;
}

export function createMarkerBoard({ player, describe }: MarkerBoardOptions): MarkerBoard {
  const element = createElement("div", { className: "pt-markers" });
  const listHost = createElement("div");
  const editorHost = createElement("div");
  const footer = createElement("div", { className: "pt-marker-add" });
  element.append(listHost, editorHost, footer);
  const showList = createKeyedHost(listHost);
  let map: MapPanel | null = null;
  let busy = false;
  let editor: Editor | null = null;
  let editingKey: string | null = null;
  let removingKey: string | null = null;
  let working = false;
  let problem: string | null = null;
  const edit = player?.edit;

  const limits = () => (edit ? map?.edit : undefined);
  const mineCount = () => map?.markers.filter((marker) => marker.mine).length ?? 0;
  const canAdd = () => {
    const rules = limits();
    return rules !== undefined && mineCount() < rules.max;
  };

  const addButton = actionButton("+ 여기에 표시 추가", () => addAt(map?.current?.id ?? ""));
  addButton.classList.add("pt-wide-action");
  const full = text("pt-empty", "", "p");
  footer.append(addButton, full);

  function openEditor(marker: MapMarker | null, placeId: string): void {
    const rules = limits();
    if (!map || !rules || !edit) return;
    const place = createElement("select", { ariaLabel: "표시할 장소" });
    place.append(...map.places.map(({ id, name }) => createElement("option", { value: id, textContent: name })));
    place.value = map.places.some(({ id }) => id === placeId) ? placeId : map.places[0]?.id ?? "";
    const placeField = createElement("label", { className: "pt-editor-field" });
    placeField.append(text("pt-editor-label", "장소"), place);
    editingKey = marker?.key ?? null;
    removingKey = null;
    problem = null;
    editor = createEditor({
      label: marker ? "지도 표시 고치기" : "지도 표시 추가",
      before: [placeField],
      fields: [
        { id: "label", label: "표시 이름", value: marker?.label ?? "", maxLength: rules.labelMax, placeholder: "예: 비상 식량" },
        { id: "note", label: "메모", value: marker?.note ?? "", maxLength: rules.noteMax, multiline: true },
      ],
      save: ({ label = "", note = "" }) => edit({ kind: "save-marker", key: marker?.key ?? null, placeId: place.value, label, note }),
      onSaved: closeEditor,
      onCancel: closeEditor,
    });
    editorHost.replaceChildren(editor.element);
    draw();
    editor.focus();
  }

  function closeEditor(): void {
    editor = null;
    editingKey = null;
    editorHost.replaceChildren();
    draw();
    addButton.focus({ preventScroll: true });
  }

  function addAt(placeId: string): void {
    if (!busy && canAdd()) openEditor(null, placeId);
  }

  async function remove(key: string): Promise<void> {
    if (working || !edit) return;
    working = true;
    draw();
    problem = await edit({ kind: "remove-marker", key });
    working = false;
    removingKey = null;
    draw();
  }

  function markerRow(marker: MapMarker, index: number): HTMLElement {
    const line = row(describe(marker, index));
    line.dataset.kind = marker.kind;
    const { key } = marker;
    if (!limits() || key === undefined) return line;
    const name = marker.label ?? marker.note ?? "표시";
    const buttons = createElement("div", { className: "pt-actions" });
    if (removingKey === key) {
      buttons.setAttribute("role", "group");
      buttons.setAttribute("aria-label", `${name} 지우기 확인`);
      buttons.append(
        actionButton("정말 지우기", () => void remove(key), { disabled: busy || working, danger: true }),
        actionButton("취소", () => {
          removingKey = null;
          draw();
        }),
      );
    } else {
      buttons.append(
        actionButton("고치기", () => openEditor(marker, marker.placeId ?? ""), { name: `${name} 고치기`, disabled: busy || working }),
        actionButton("지우기", () => {
          removingKey = key;
          draw();
        }, { name: `${name} 지우기`, disabled: busy || working }),
      );
    }
    line.append(buttons);
    return line;
  }

  function draw(): void {
    if (!map) return;
    const { markers } = map;
    const rules = limits();
    showList([markers, busy, editingKey, removingKey, working, problem, rules], () => [
      markers.length === 0 ? emptyLine("아직 표시한 곳이 없어요.") : rowList(markers.map(markerRow)),
      ...(problem === null ? [] : [text("pt-editor-problem", problem, "p")]),
    ]);
    editor?.setBusy(busy);
    const open = editor !== null;
    addButton.hidden = rules === undefined || open || !canAdd();
    addButton.disabled = busy;
    full.hidden = rules === undefined || open || canAdd();
    full.textContent = rules ? `내 표시 ${rules.max}개를 모두 썼어요.` : "";
  }

  return {
    element,
    update(next, isBusy) {
      map = next;
      busy = isBusy;
      draw();
    },
    canAdd,
    addAt,
  };
}
