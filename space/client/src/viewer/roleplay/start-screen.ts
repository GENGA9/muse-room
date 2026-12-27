// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { RoleplayArt } from "./art";
import type { StartAnswer, StartForm, WorldSummary } from "./contract";
import type { RoleplaySnapshot } from "./controller";
import type { WorldCoverArt } from "./cover";
import { createCoverElement } from "./cover-view";
import { createIcon } from "./icons";
import { createStartFormView, type StartFormView } from "./start-form/start-form-view";
import { appendAddedMark, appendAuthor, createWarningList } from "./world-notes";

export interface StartInput {
  worldId: string;
  greetingId?: string;
  playerName?: string;
  form?: StartAnswer[];
}

export interface StartScreenOptions {
  art: RoleplayArt;
  coverArt(worldId: string): WorldCoverArt | undefined;
  headerExtras(): HTMLElement[];
  onBack(): void;
  onStart(input: StartInput): void;
}

export interface StartScreen {
  element: HTMLElement;
  render(snapshot: RoleplaySnapshot): void;
}

const NAME_FIELD = "name";

const DEFAULT_SUBMIT = "이야기 시작";

export function createStartScreen(options: StartScreenOptions): StartScreen {
  let world: WorldSummary | null = null;
  let selectedGreetingId = "";
  let playerNameDraft = "";
  let shownFormKey: string | null = null;
  let formView: StartFormView | null = null;

  const element = createElement("section", { className: "rp-screen rp-start", hidden: true, tabIndex: -1 });
  const header = createElement("header", { className: "rp-header" });
  const backButton = createElement("button", { type: "button", className: "rp-icon-btn", ariaLabel: "목록으로" });
  backButton.append(createIcon("back"), createElement("span", { textContent: "목록으로" }));
  const headerTitle = createElement("h2", { className: "rp-title", textContent: "이야기 시작" });
  header.append(backButton, headerTitle, ...options.headerExtras());

  const scroll = createElement("div", { className: "rp-scroll rp-start-body" });
  const hero = createElement("div", { className: "rp-start-hero" });
  const error = createElement("p", { className: "rp-banner rp-banner-error", hidden: true });
  error.setAttribute("role", "alert");
  const form = createElement("form", { className: "rp-start-form" });
  const greetingFieldset = createElement("fieldset", { className: "rp-fieldset" });
  const greetingList = createElement("div", { className: "rp-greeting-list" });
  greetingFieldset.append(createElement("legend", { textContent: "시작 장면" }), greetingList);

  const nameLabel = createElement("label", { className: "rp-field-label" });
  nameLabel.append(createElement("span", { textContent: "부를 이름" }));
  const playerNameInput = createElement("input", {
    type: "text",
    className: "rp-input",
    maxLength: 40,
    placeholder: "부를 이름을 적어 주세요",
    autocomplete: "off",
  });
  nameLabel.append(playerNameInput);

  const fileHost = createElement("div", { className: "sf-host", hidden: true });
  const actions = createElement("div", { className: "rp-start-actions" });
  const cancelButton = createElement("button", { type: "button", className: "rp-btn rp-btn-secondary", textContent: "취소" });
  const submitButton = createElement("button", { type: "submit", className: "rp-btn rp-btn-primary", textContent: "이야기 시작" });
  const headline = createElement("p", { className: "sf-headline", hidden: true });
  actions.append(headline, cancelButton, submitButton);
  form.append(greetingFieldset, nameLabel, fileHost, error, actions);
  scroll.append(hero, form);
  element.append(header, scroll);

  backButton.addEventListener("click", () => options.onBack());
  cancelButton.addEventListener("click", () => options.onBack());
  playerNameInput.addEventListener("input", () => {
    playerNameDraft = playerNameInput.value;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!world || submitButton.disabled || formView?.showProblem()) return;
    const greetingId = selectedGreetingId || world.greetings[0]?.id;
    const playerName = nameLabel.hidden ? "" : playerNameInput.value.trim();
    const answers = formView?.answers() ?? [];
    options.onStart({
      worldId: world.id,
      ...(greetingId ? { greetingId } : {}),
      ...(playerName ? { playerName } : {}),
      ...(answers.length > 0 ? { form: answers } : {}),
    });
  });

  function renderHero(current: WorldSummary): void {
    const cover = createCoverElement(current, options.art, "rp-start-cover", options.coverArt(current.id));
    const detail = createElement("div", { className: "rp-start-detail" });
    appendAddedMark(detail, current);
    detail.append(
      createElement("h3", { className: "rp-start-world-name", textContent: current.name }),
      createElement("p", { className: "rp-start-world-desc", textContent: current.description }),
    );
    appendAuthor(detail, current, "rp-start-world-desc");
    if (current.tags.length > 0) {
      const tags = createElement("div", { className: "rp-tag-list" });
      tags.append(...current.tags.map((tag) => createElement("span", { className: "rp-tag", textContent: tag })));
      detail.append(tags);
    }
    if (current.warnings?.length) detail.append(createWarningList(current.warnings, false));
    hero.replaceChildren(cover, detail);
  }

  function renderGreetings(current: WorldSummary): void {
    if (current.greetings.length === 0) {
      greetingList.replaceChildren(createElement("p", { className: "rp-empty-inline", textContent: "기본 시작 장면으로 진행해요." }));
      return;
    }
    greetingList.replaceChildren(
      ...current.greetings.map((greeting) => {
        const label = createElement("label", { className: "rp-greeting-option" });
        const radio = createElement("input", {
          type: "radio",
          className: "rp-greeting-radio",
          name: "rp-greeting",
          value: greeting.id,
          checked: selectedGreetingId === greeting.id,
        });
        radio.addEventListener("change", () => {
          if (radio.checked) selectedGreetingId = greeting.id;
        });
        label.append(radio, createElement("span", { textContent: greeting.title }));
        return label;
      }),
    );
  }

  function renderForm(current: WorldSummary): void {
    const startForm: StartForm | null = current.startForm ?? null;
    const key = startForm && JSON.stringify([current.id, startForm]);
    if (key !== shownFormKey) {
      shownFormKey = key;
      formView = startForm && createStartFormView(startForm);
      fileHost.replaceChildren(...(formView ? [formView.element] : []));
    }
    element.dataset.form = startForm ? "file" : "plain";
    fileHost.hidden = !startForm;
    hero.hidden = startForm !== null;
    nameLabel.hidden = startForm?.fields.some((field) => field.id === NAME_FIELD) ?? false;
    headline.hidden = !startForm?.headline;
    headline.textContent = startForm?.headline ?? "";
    cancelButton.hidden = startForm !== null;
    headerTitle.textContent = startForm ? `${startForm.title} · ${current.name}` : "이야기 시작";
  }

  return {
    element,
    render(snapshot) {
      const next = snapshot.selectedWorld;
      if (!next) return;
      if (world?.id !== next.id) {
        selectedGreetingId = next.greetings[0]?.id ?? "";
        playerNameInput.value = playerNameDraft;
      }
      world = next;
      renderHero(next);
      renderGreetings(next);
      renderForm(next);
      error.hidden = !snapshot.error;
      error.textContent = snapshot.error ?? "";
      submitButton.disabled = snapshot.starting;
      submitButton.textContent = snapshot.starting ? "시작하는 중…" : next.startForm?.submitLabel ?? DEFAULT_SUBMIT;
    },
  };
}
