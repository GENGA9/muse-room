// @ts-nocheck
import { createElement } from "../../desktop/dom";
import { text } from "./pieces";

export interface EditorField {
  id: string;
  label: string;
  value: string;
  maxLength: number;
  multiline?: boolean;
  placeholder?: string;
}

export interface EditorOptions {
  label: string;
  fields: readonly EditorField[];
  before?: readonly HTMLElement[];
  save(values: Readonly<Record<string, string>>): Promise<string | null>;
  onSaved(): void;
  onCancel(): void;
}

export interface Editor {
  element: HTMLElement;
  setBusy(busy: boolean): void;
  focus(): void;
}

export const BUSY_REASON = "답을 기다리는 동안에는 쓸 수 없어요.";

export function actionButton(label: string, onClick: () => void, options: { name?: string; disabled?: boolean; danger?: boolean } = {}): HTMLButtonElement {
  const button = createElement("button", { type: "button", className: "pt-action", textContent: label, disabled: options.disabled ?? false });
  if (options.name) button.setAttribute("aria-label", options.name);
  if (options.disabled) button.title = BUSY_REASON;
  if (options.danger) button.dataset.danger = "true";
  button.addEventListener("click", onClick);
  return button;
}

export function createEditor({ label, fields, before = [], save, onSaved, onCancel }: EditorOptions): Editor {
  const form = createElement("form", { className: "pt-editor" });
  form.setAttribute("aria-label", label);
  const problem = createElement("p", { className: "pt-editor-problem", hidden: true });
  problem.setAttribute("role", "alert");
  const saveButton = createElement("button", { type: "submit", className: "pt-action", textContent: "저장" });
  saveButton.dataset.main = "true";
  const cancelButton = actionButton("취소", onCancel);
  let busy = false;
  let saving = false;

  const inputs = fields.map((field) => {
    const box = createElement("label", { className: "pt-editor-field" });
    const count = text("pt-editor-count", "", "small");
    const input = field.multiline
      ? createElement("textarea", { value: field.value, maxLength: field.maxLength, placeholder: field.placeholder ?? "" })
      : createElement("input", { type: "text", value: field.value, maxLength: field.maxLength, placeholder: field.placeholder ?? "", autocomplete: "off" });
    const showCount = () => {
      count.textContent = `${input.value.length}/${field.maxLength}`;
    };
    input.addEventListener("input", showCount);
    showCount();
    const head = createElement("span", { className: "pt-editor-label" });
    head.append(createElement("span", { textContent: field.label }), count);
    box.append(head, input);
    return { id: field.id, box, input };
  });

  function refresh(): void {
    saveButton.disabled = busy || saving;
    saveButton.title = busy ? BUSY_REASON : "";
    saveButton.textContent = saving ? "저장 중…" : "저장";
    cancelButton.disabled = saving;
    for (const { input } of inputs) input.readOnly = saving;
  }

  function showProblem(words: string | null): void {
    problem.hidden = words === null;
    problem.textContent = words ?? "";
  }

  async function submit(): Promise<void> {
    if (busy || saving) return;
    saving = true;
    showProblem(null);
    refresh();
    const failed = await save(Object.fromEntries(inputs.map(({ id, input }) => [id, input.value])));
    saving = false;
    refresh();
    if (failed === null) onSaved();
    else showProblem(failed);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || saving) return;
    event.stopPropagation();
    onCancel();
  });
  const buttons = createElement("div", { className: "pt-actions" });
  buttons.append(saveButton, cancelButton);
  form.append(...before, ...inputs.map(({ box }) => box), problem, buttons);
  refresh();

  return {
    element: form,
    setBusy(next) {
      busy = next;
      refresh();
    },
    focus: () => inputs[0]?.input.focus({ preventScroll: true }),
  };
}
