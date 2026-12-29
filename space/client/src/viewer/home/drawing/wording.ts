// @ts-nocheck
import { button, setText } from "./dom-parts";
import { KOREAN_TEXTS, type Texts } from "./texts";

type Read = (texts: Texts) => string;

export class Wording {
  private readonly writers: ((texts: Texts) => void)[] = [];

  constructor(public texts: Texts = KOREAN_TEXTS) {}

  use(texts: Texts): void {
    if (texts === this.texts) return;
    this.texts = texts;
    for (const write of this.writers) write(texts);
  }

  keep(write: (texts: Texts) => void): void {
    this.writers.push(write);
    write(this.texts);
  }

  text<Labelled extends HTMLElement>(element: Labelled, read: Read): Labelled {
    this.keep((texts) => setText(element, read(texts)));
    return element;
  }

  name<Named extends HTMLElement>(element: Named, read: Read): Named {
    this.keep((texts) => {
      element.ariaLabel = read(texts);
    });
    return element;
  }

  button(read: Read, className: string, onPress: () => void): HTMLButtonElement {
    return this.text(button("", className, onPress), read);
  }
}
