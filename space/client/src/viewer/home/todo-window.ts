// @ts-nocheck
import { createElement } from "../desktop/dom";
import { icon } from "./icons";
import { PHONE_QUERY } from "./phone-screen";
import { remainingCount, type Todo, TODO_TEXT_LIMIT } from "./todo-list";
import { homeTodos } from "./todo-store";

function focusOnOpenOutsidePhone(input: HTMLInputElement): void {
  const phone = window.matchMedia(PHONE_QUERY);
  const mark = () => {
    if (phone.matches) delete input.dataset.firstFocus;
    else input.dataset.firstFocus = "";
  };
  phone.addEventListener("change", mark);
  mark();
}

export class TodoWindow {
  readonly element = createElement("div", { className: "todo" });
  private readonly list = createElement("ul", { className: "todo-list" });

  constructor(
    onRemaining: (count: number) => void,
    onDone: () => void,
  ) {
    const input = createElement("input", {
      type: "text",
      maxLength: TODO_TEXT_LIMIT,
      placeholder: "새 할 일",
      ariaLabel: "새 할 일",
      autocomplete: "off",
    });
    focusOnOpenOutsidePhone(input);
    const form = createElement("form", { className: "entry-form" });
    form.append(input, createElement("button", { type: "submit", textContent: "추가" }));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      homeTodos.add(input.value);
      input.value = "";
    });
    this.element.append(form, this.list);
    homeTodos.subscribe((todos, completed) => {
      this.render(todos);
      onRemaining(remainingCount(todos));
      if (completed) onDone();
    });
  }

  private render(todos: readonly Todo[]): void {
    if (todos.length === 0) {
      this.list.replaceChildren(createElement("li", { className: "empty", textContent: "적어 둔 할 일이 없습니다." }));
      return;
    }
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.todo : undefined;
    this.list.replaceChildren(...todos.map((todo) => this.renderTodo(todo)));
    if (focused) Array.from(this.list.querySelectorAll<HTMLInputElement>("input")).find((input) => input.dataset.todo === focused)?.focus();
  }

  private renderTodo({ id, text, done }: Todo): HTMLLIElement {
    const item = createElement("li");
    const label = createElement("label");
    const checkbox = createElement("input", { type: "checkbox", checked: done });
    checkbox.dataset.todo = id;
    checkbox.addEventListener("change", () => homeTodos.setDone(id, checkbox.checked));
    label.append(checkbox, createElement("span", { textContent: text }));
    const remove = createElement("button", { type: "button", className: "quiet-icon", title: "지우기", ariaLabel: `${text} 지우기` });
    remove.innerHTML = icon("close");
    remove.addEventListener("click", () => homeTodos.remove(id));
    item.append(label, remove);
    return item;
  }
}
