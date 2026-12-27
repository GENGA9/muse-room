// @ts-nocheck
import type { StartAnswer, StartChoiceField, StartField, StartForm } from "../contract";

interface Draft {
  option: string | null;
  text: string;
}

export class StartDraft {
  private readonly drafts: Map<string, Draft>;

  constructor(private readonly form: StartForm) {
    this.drafts = new Map(form.fields.map((field) => [field.id, { option: initialOf(field), text: "" }]));
  }

  private draftOf(field: StartField): Draft {
    return this.drafts.get(field.id)!;
  }

  write(field: StartField, text: string): void {
    this.draftOf(field).text = text;
  }

  pick(field: StartChoiceField, option: string): void {
    const draft = this.draftOf(field);
    const again = this.selected(field) === option;
    draft.text = "";
    draft.option = again && field.initial === undefined ? null : option;
  }

  text(field: StartField): string {
    return this.draftOf(field).text;
  }

  selected(field: StartChoiceField): string | null {
    const draft = this.draftOf(field);
    return draft.text.trim() ? null : draft.option;
  }

  problem(field: StartField): string | null {
    if (field.kind !== "number") return null;
    const text = this.text(field).trim();
    if (!text) return null;
    const value = Number(text);
    return Number.isFinite(value) && value >= field.min && value <= field.max ? null : `${field.min}부터 ${field.max}까지 적을 수 있어요.`;
  }

  answers(): StartAnswer[] {
    return this.form.fields.flatMap((field): StartAnswer[] => {
      const text = this.text(field).trim();
      if (field.kind === "number") {
        return text && this.problem(field) === null ? [{ field: field.id, number: Number(text) }] : [];
      }
      if (text) return [{ field: field.id, text }];
      const option = field.kind === "choice" ? this.selected(field) : null;
      return option === null ? [] : [{ field: field.id, option }];
    });
  }
}

function initialOf(field: StartField): string | null {
  return field.kind === "choice" ? field.initial ?? null : null;
}

const MAX_COLUMNS = 3;

function weightOf(field: StartField): number {
  if (field.kind !== "choice") return 1;
  return field.options.some((option) => option.note) ? 3 : 2;
}

export function splitIntoColumns(fields: readonly StartField[]): StartField[][] {
  const count = Math.min(MAX_COLUMNS, fields.length);
  if (count === 0) return [];
  let best: StartField[][] = [[...fields]];
  let bestCost = Number.POSITIVE_INFINITY;
  const search = (from: number, columns: StartField[][]): void => {
    const left = count - columns.length;
    if (left === 1) {
      const complete = [...columns, fields.slice(from)];
      const cost = complete.reduce((sum, column) => sum + column.reduce((total, field) => total + weightOf(field), 0) ** 2, 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = complete;
      }
      return;
    }
    for (let to = from + 1; to <= fields.length - left + 1; to += 1) search(to, [...columns, fields.slice(from, to)]);
  };
  search(0, []);
  return best;
}
