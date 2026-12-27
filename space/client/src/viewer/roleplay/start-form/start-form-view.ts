// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { StartAnswer, StartChoiceField, StartField, StartForm, StartNumberField, StartTextField } from "../contract";
import { splitIntoColumns, StartDraft } from "./answers";
import "./start-form.css";

export interface StartFormView {
  element: HTMLElement;
  answers(): StartAnswer[];
  showProblem(): boolean;
}

const LONG_TEXT = 80;
const NAME_FIELD = "name";
const TITLE_SEPARATOR = " · ";

let formCount = 0;

function decidesTheGame(field: StartField): field is StartChoiceField {
  return field.kind === "choice" && field.initial !== undefined;
}

function gathered(form: StartForm, fields: readonly StartField[]): StartField[][] {
  const groups = form.groups ?? [];
  const placed = groups.map(({ fields: ids }) => ids.flatMap((id) => fields.filter((field) => field.id === id)));
  const rest = fields.filter((field) => !placed.some((group) => group.includes(field)));
  placed.at(-1)?.push(...rest);
  return placed;
}

export function createStartFormView(form: StartForm): StartFormView {
  const draft = new StartDraft(form);
  const prefix = `sf-${(formCount += 1)}`;
  const element = createElement("div", { className: "sf-root" });
  const inputs = new Map<string, HTMLInputElement>();

  function labelled(field: StartField, ...controls: HTMLElement[]): HTMLElement {
    const box = createElement("div", { className: "sf-field" });
    box.dataset.field = field.id;
    if (field.danger) box.dataset.danger = "true";
    const label = createElement("div", { className: "sf-label", id: `${prefix}-${field.id}`, textContent: field.label });
    box.append(label, ...(field.note ? [createElement("small", { className: "sf-note", textContent: field.note })] : []), ...controls);
    return box;
  }

  function named<T extends HTMLElement>(control: T, field: StartField, suffix = ""): T {
    control.setAttribute("aria-label", `${field.label}${suffix}`);
    return control;
  }

  function textField(field: StartTextField): HTMLElement {
    const long = field.maxLength > LONG_TEXT;
    const shared = { className: long ? "sf-input sf-long" : "sf-input", maxLength: field.maxLength, autocomplete: "off" as const };
    const input = named(long ? createElement("textarea", { ...shared, rows: 3 }) : createElement("input", { ...shared, type: "text" }), field);
    input.addEventListener("input", () => draft.write(field, input.value));
    const box = labelled(field, input);
    if (field.id === NAME_FIELD) {
      const card = createElement("div", { className: "sf-identity" });
      const shape = createElement("span", { className: "sf-silhouette" });
      shape.setAttribute("aria-hidden", "true");
      box.classList.add("sf-name");
      card.append(shape, box);
      return card;
    }
    return box;
  }

  function numberField(field: StartNumberField): HTMLElement {
    const input = named(
      createElement("input", {
        className: "sf-input sf-number",
        type: "number",
        min: String(field.min),
        max: String(field.max),
        step: "any",
        placeholder: `${field.min} ~ ${field.max}`,
      }),
      field,
    );
    inputs.set(field.id, input);
    const problem = createElement("small", { className: "sf-problem", hidden: true });
    problem.setAttribute("role", "status");
    input.addEventListener("input", () => {
      draft.write(field, input.value);
      const found = draft.problem(field);
      problem.hidden = found === null;
      problem.textContent = found ?? "";
      input.setAttribute("aria-invalid", String(found !== null));
    });
    return labelled(field, input, problem);
  }

  function choiceField(field: StartChoiceField): HTMLElement {
    const detailed = field.options.some((option) => option.note || option.remark);
    const group = createElement("div", { className: detailed ? "sf-options sf-options-detailed" : "sf-options" });
    group.dataset.brief = String(!field.options.some((option) => option.note));
    group.setAttribute("role", "group");
    group.setAttribute("aria-labelledby", `${prefix}-${field.id}`);
    const buttons = field.options.map((option) => {
      const button = createElement("button", { type: "button", className: "sf-option" });
      button.append(createElement("span", { textContent: option.label }));
      if (option.remark) button.append(createElement("small", { className: "sf-remark", textContent: option.remark }));
      if (option.note) button.append(createElement("small", { textContent: option.note }));
      button.addEventListener("click", () => {
        draft.pick(field, option.id);
        if (custom) custom.value = "";
        sync();
      });
      return { id: option.id, button };
    });
    group.append(...buttons.map(({ button }) => button));

    const custom = field.customMaxLength === undefined ? null : named(
      createElement("input", {
        className: "sf-input sf-custom",
        type: "text",
        maxLength: field.customMaxLength,
        placeholder: "직접 쓰기…",
        autocomplete: "off",
      }),
      field,
      " 직접 쓰기",
    );
    custom?.addEventListener("input", () => {
      draft.write(field, custom.value);
      sync();
    });

    function sync(): void {
      const selected = draft.selected(field);
      for (const { id, button } of buttons) button.setAttribute("aria-pressed", String(id === selected));
      if (custom) custom.dataset.used = String(draft.text(field).trim() !== "");
    }
    sync();
    return labelled(field, group, ...(custom ? [custom] : []));
  }

  function fieldView(field: StartField): HTMLElement {
    if (field.kind === "text") return textField(field);
    return field.kind === "number" ? numberField(field) : choiceField(field);
  }

  const ordinary = form.fields.filter((field) => !decidesTheGame(field));
  const deciding = form.fields.filter(decidesTheGame);
  const titleOf = (fields: readonly StartField[]) => fields.map((field) => field.label).join(TITLE_SEPARATOR);
  const drawn = form.groups?.length
    ? gathered(form, ordinary).map((fields, index) => ({ title: form.groups![index]!.label, fields })).filter(({ fields }) => fields.length > 0)
    : splitIntoColumns(ordinary).map((fields) => ({ title: titleOf(fields), fields }));
  const pages = drawn.map(({ title, fields }, index) => {
    const tab = createElement("button", { type: "button", className: "sf-tab", id: `${prefix}-tab-${index}`, textContent: title });
    const page = createElement("section", { className: "sf-page", id: `${prefix}-page-${index}` });
    page.setAttribute("aria-labelledby", tab.id);
    page.append(createElement("h3", { className: "sf-page-title", textContent: title }), ...fields.map(fieldView));
    tab.addEventListener("click", () => showPage(index));
    return { tab, page, fields };
  });

  function showPage(shown: number): void {
    pages.forEach(({ tab, page }, index) => {
      tab.setAttribute("aria-pressed", String(index === shown));
      page.dataset.current = String(index === shown);
    });
  }

  if (form.note) element.append(createElement("p", { className: "sf-guide", textContent: form.note }));
  if (pages.length > 1) {
    const tabs = createElement("div", { className: "sf-tabs" });
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "양식 나눠 보기");
    tabs.append(...pages.map(({ tab }) => tab));
    element.append(tabs);
  }
  const columns = createElement("div", { className: "sf-columns" });
  columns.dataset.count = String(pages.length);
  columns.append(...pages.map(({ page }) => page));
  element.append(columns);
  if (deciding.length > 0) {
    const row = createElement("section", { className: "sf-deciding" });
    row.append(...deciding.map((field) => {
      const box = fieldView(field);
      box.children[0]!.append(createElement("small", { className: "sf-once", textContent: "시작하면 바꿀 수 없음" }));
      return box;
    }));
    element.append(row);
  }
  showPage(0);

  function showProblem(): boolean {
    const wrong = form.fields.find((field) => draft.problem(field) !== null);
    if (!wrong) return false;
    const index = pages.findIndex(({ fields }) => fields.includes(wrong));
    if (index >= 0) showPage(index);
    inputs.get(wrong.id)?.focus();
    return true;
  }

  return { element, answers: () => draft.answers(), showProblem };
}
