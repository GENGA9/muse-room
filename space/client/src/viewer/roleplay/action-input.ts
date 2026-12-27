// @ts-nocheck
import { shouldSubmitOnKeyDown } from "./security";

export interface ActionInputParts {
  form: HTMLFormElement;
  input: HTMLInputElement;
  sendButton: HTMLButtonElement;
}

export interface ActionInputHandlers {
  onDraft(text: string): void;
  onSubmit(text: string): void;
}

export function connectActionInput({ form, input, sendButton }: ActionInputParts, handlers: ActionInputHandlers): void {
  let composing = false;

  function submit(): void {
    if (composing) return;
    const text = input.value.trim();
    if (!text) return;
    handlers.onDraft(input.value);
    handlers.onSubmit(text);
  }

  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
  });
  input.addEventListener("input", () => handlers.onDraft(input.value));
  sendButton.addEventListener("mousedown", (event) => {
    if (document.activeElement === input) event.preventDefault();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    if (!shouldSubmitOnKeyDown(event, composing)) {
      if (composing || event.isComposing || event.keyCode === 229) event.preventDefault();
      return;
    }
    event.preventDefault();
    submit();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
}
