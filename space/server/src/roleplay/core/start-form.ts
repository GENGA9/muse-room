import type { StartAnswer, StartField, StartForm, StartGroup } from '../contract';
import type { EngineValue, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import { copy, record } from './data';

export interface StartChoiceOption {
  id: string;
  label: string;
  note?: string;
  set?: Record<string, EngineValue>;
  pick?: string[];
}

interface FieldBase {
  id: string;
  label: string;
  note?: string;
}

export interface StartTextDeclaration extends FieldBase { kind: 'text'; variable: string; maxLength: number }
export interface StartNumberDeclaration extends FieldBase { kind: 'number'; variable: string; min: number; max: number }
export interface StartChoiceDeclaration extends FieldBase {
  kind: 'choice';
  options: StartChoiceOption[];
  initial?: string;
  custom?: { variable: string; maxLength: number };
}

export type StartFieldDeclaration = StartTextDeclaration | StartNumberDeclaration | StartChoiceDeclaration;

export interface StartFormDeclaration {
  version: 1;
  title: string;
  note?: string;
  fields: StartFieldDeclaration[];
}

export interface StartLook {
  version: 1;
  headline?: string;
  submitLabel?: string;
  groups?: StartGroup[];
  danger?: string[];
  remarks?: Record<string, Record<string, string>>;
}

type Raw = Record<string, unknown>;
type CheckValue = (variable: Variable, value: unknown) => boolean;

const FIELD_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MAX_ANSWER_LENGTH = 1000;
const CONTROL_CHARACTERS = /[^\P{Cc}\n]|[\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu;

class FormError extends Error {}

function fail(reason: string): never {
  throw new FormError(reason);
}

function onlyKeys(raw: Raw, allowed: readonly string[]): void {
  if (Object.keys(raw).some(key => !allowed.includes(key))) fail('unknown key');
}

function label(value: unknown, max: number): string {
  return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : fail('label');
}

function identity(raw: Raw): FieldBase {
  const id = raw['id'];
  if (typeof id !== 'string' || !FIELD_ID.test(id)) return fail('id');
  return { id, label: label(raw['label'], 60), ...(raw['note'] !== undefined ? { note: label(raw['note'], 200) } : {}) };
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  return new Set(items.map(item => item.id)).size === items.length ? items : fail('duplicate id');
}

function formReader(definition: WorldDefinition, accepts: CheckValue) {
  const written = (id: unknown): Variable => {
    const variable = definition.variables.find(item => item.id === id);
    return variable && !variable.formula ? variable : fail('variable');
  };
  const typed = (id: unknown, type: Variable['type']): string => {
    const variable = written(id);
    return variable.type === type && !variable.internal ? variable.id : fail('variable');
  };
  const maxLength = (value: unknown): number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ANSWER_LENGTH ? value : fail('maxLength');
  const option = (raw: unknown): StartChoiceOption => {
    if (!record(raw)) return fail('option');
    onlyKeys(raw, ['id', 'label', 'note', 'set', 'pick']);
    const { set, pick } = raw;
    if ((set === undefined) === (pick === undefined)) return fail('option');
    if (set === undefined) {
      return Array.isArray(pick) && pick.length && pick.every(id => typeof id === 'string') ? { ...identity(raw), pick: [...pick] } : fail('pick');
    }
    if (!record(set) || !Object.entries(set).every(([id, value]) => accepts(written(id), value))) return fail('set');
    return { ...identity(raw), set: copy(set) as Record<string, EngineValue> };
  };
  const choice = (raw: Raw): StartChoiceDeclaration => {
    onlyKeys(raw, ['id', 'label', 'note', 'kind', 'options', 'initial', 'custom']);
    if (!Array.isArray(raw['options']) || !raw['options'].length || raw['options'].length > 20) return fail('options');
    const options = uniqueById(raw['options'].map(option));
    const direct = new Set(options.filter(item => item.set).map(item => item.id));
    if (options.some(item => item.pick?.some(id => !direct.has(id)))) return fail('pick');
    const { initial, custom } = raw;
    if (initial !== undefined && !options.some(item => item.id === initial)) return fail('initial');
    if (custom !== undefined && !record(custom)) return fail('custom');
    if (custom) onlyKeys(custom, ['variable', 'maxLength']);
    return {
      ...identity(raw), kind: 'choice', options,
      ...(initial !== undefined ? { initial: initial as string } : {}),
      ...(custom ? { custom: { variable: typed(custom['variable'], 'string'), maxLength: maxLength(custom['maxLength']) } } : {}),
    };
  };
  const field = (raw: unknown): StartFieldDeclaration => {
    if (!record(raw)) return fail('field');
    if (raw['kind'] === 'choice') return choice(raw);
    if (raw['kind'] === 'text') {
      onlyKeys(raw, ['id', 'label', 'note', 'kind', 'variable', 'maxLength']);
      return { ...identity(raw), kind: 'text', variable: typed(raw['variable'], 'string'), maxLength: maxLength(raw['maxLength']) };
    }
    if (raw['kind'] !== 'number') return fail('kind');
    onlyKeys(raw, ['id', 'label', 'note', 'kind', 'variable', 'min', 'max']);
    const { min, max } = raw;
    const variable = typed(raw['variable'], 'number');
    if (typeof min !== 'number' || typeof max !== 'number' || min >= max ||
        !accepts(written(variable), min) || !accepts(written(variable), max)) return fail('range');
    return { ...identity(raw), kind: 'number', variable, min, max };
  };
  return { field };
}

function writtenBy(field: StartFieldDeclaration): string[] {
  if (field.kind !== 'choice') return [field.variable];
  return [...new Set([...field.options.flatMap(option => Object.keys(option.set ?? {})), ...(field.custom ? [field.custom.variable] : [])])];
}

export function parseStartForm(raw: unknown, definition: WorldDefinition, accepts: CheckValue): StartFormDeclaration | undefined {
  try {
    if (!record(raw) || raw['version'] !== 1 || !Array.isArray(raw['fields']) || !raw['fields'].length || raw['fields'].length > 30) return undefined;
    onlyKeys(raw, ['version', 'title', 'note', 'fields']);
    const fields = uniqueById(raw['fields'].map(formReader(definition, accepts).field));
    const variables = fields.flatMap(writtenBy);
    if (new Set(variables).size !== variables.length) return undefined;
    return {
      version: 1, title: label(raw['title'], 60), ...(raw['note'] !== undefined ? { note: label(raw['note'], 200) } : {}), fields,
    };
  } catch (error) {
    if (error instanceof FormError) return undefined;
    throw error;
  }
}

function lookGroups(raw: unknown, form: StartFormDeclaration): StartGroup[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 6) return fail('groups');
  const groups = raw.map((group): StartGroup => {
    if (!record(group) || !Array.isArray(group['fields']) || !group['fields'].length) return fail('groups');
    onlyKeys(group, ['label', 'fields']);
    return { label: label(group['label'], 30), fields: group['fields'].map(id => knownField(form, id).id) };
  });
  const named = groups.flatMap(group => group.fields);
  return new Set(named).size === named.length ? groups : fail('groups');
}

function knownField(form: StartFormDeclaration, id: unknown): StartFieldDeclaration {
  return form.fields.find(field => field.id === id) ?? fail('field');
}

function lookRemarks(raw: unknown, form: StartFormDeclaration): Record<string, Record<string, string>> {
  if (!record(raw)) return fail('remarks');
  return Object.fromEntries(Object.entries(raw).map(([id, remarks]) => {
    const field = knownField(form, id);
    if (field.kind !== 'choice' || !record(remarks)) return fail('remarks');
    return [id, Object.fromEntries(Object.entries(remarks).map(([option, text]) => {
      if (!field.options.some(item => item.id === option)) return fail('remarks');
      return [option, label(text, 60)];
    }))];
  }));
}

export function parseStartLook(raw: unknown, form: StartFormDeclaration | undefined): StartLook | undefined {
  try {
    if (!form || !record(raw) || raw['version'] !== 1) return undefined;
    onlyKeys(raw, ['version', 'headline', 'submitLabel', 'groups', 'danger', 'remarks']);
    const { headline, submitLabel, groups, danger, remarks } = raw;
    if (danger !== undefined && !Array.isArray(danger)) return undefined;
    return {
      version: 1,
      ...(headline !== undefined ? { headline: label(headline, 80) } : {}),
      ...(submitLabel !== undefined ? { submitLabel: label(submitLabel, 20) } : {}),
      ...(groups !== undefined ? { groups: lookGroups(groups, form) } : {}),
      ...(danger !== undefined ? { danger: danger.map(id => knownField(form, id).id) } : {}),
      ...(remarks !== undefined ? { remarks: lookRemarks(remarks, form) } : {}),
    };
  } catch (error) {
    if (error instanceof FormError) return undefined;
    throw error;
  }
}

export function publicStartForm(form: StartFormDeclaration, declaredLook?: StartLook): StartForm {
  const look = parseStartLook(declaredLook, form);
  const named = ({ id, label, note }: FieldBase) => ({ id, label, ...(note !== undefined ? { note } : {}) });
  const base = (field: FieldBase) => ({ ...named(field), ...(look?.danger?.includes(field.id) ? { danger: true } : {}) });
  const option = (field: FieldBase, item: FieldBase) => {
    const remark = look?.remarks?.[field.id]?.[item.id];
    return { ...named(item), ...(remark !== undefined ? { remark } : {}) };
  };
  return {
    title: form.title,
    ...(form.note !== undefined ? { note: form.note } : {}),
    ...(look?.headline !== undefined ? { headline: look.headline } : {}),
    ...(look?.submitLabel !== undefined ? { submitLabel: look.submitLabel } : {}),
    ...(look?.groups ? { groups: look.groups } : {}),
    fields: form.fields.map((field): StartField => {
      if (field.kind === 'text') return { ...base(field), kind: 'text', maxLength: field.maxLength };
      if (field.kind === 'number') return { ...base(field), kind: 'number', min: field.min, max: field.max };
      return {
        ...base(field), kind: 'choice', options: field.options.map(item => option(field, item)),
        ...(field.initial !== undefined ? { initial: field.initial } : {}),
        ...(field.custom ? { customMaxLength: field.custom.maxLength } : {}),
      };
    }),
  };
}

function writtenText(field: FieldBase, text: string, maxLength: number): string {
  const clean = text.replace(CONTROL_CHARACTERS, '').trim();
  if (Array.from(clean).length > maxLength) throw new Error(`시작 양식의 '${field.label}'은(는) ${maxLength}자까지 쓸 수 있습니다.`);
  return clean;
}

function answeredValues(field: StartFieldDeclaration, answer: StartAnswer, random: () => number): Record<string, EngineValue> {
  const refuse = (): never => {
    throw new Error(`시작 양식의 '${field.label}' 값이 올바르지 않습니다.`);
  };
  const { option, text, number } = answer;
  if ([option, text, number].filter(value => value !== undefined).length !== 1) return refuse();
  if (field.kind === 'number') {
    return typeof number === 'number' && Number.isFinite(number) && number >= field.min && number <= field.max
      ? { [field.variable]: number } : refuse();
  }
  if (typeof text === 'string') {
    const target = field.kind === 'text' ? field : field.custom;
    if (!target) return refuse();
    const written = writtenText(field, text, target.maxLength);
    return written ? { [target.variable]: written } : {};
  }
  if (field.kind !== 'choice' || typeof option !== 'string') return refuse();
  const chosen = field.options.find(item => item.id === option) ?? refuse();
  if (chosen.set) return copy(chosen.set);
  const picks = chosen.pick ?? [];
  const picked = picks[Math.min(picks.length - 1, Math.floor(random() * picks.length))];
  return copy(field.options.find(item => item.id === picked)?.set ?? refuse());
}

export function startFormValues(
  form: StartFormDeclaration | undefined,
  answers: readonly StartAnswer[],
  random: () => number,
): Record<string, EngineValue> {
  if (!answers.length) return {};
  if (!form) throw new Error('이 카드는 시작 양식을 받지 않습니다.');
  const answered = new Set<string>();
  return Object.assign({}, ...answers.map(answer => {
    const field = form.fields.find(item => item.id === answer.field);
    if (!field || answered.has(field.id)) throw new Error('시작 양식에 없는 칸이거나 같은 칸을 두 번 보냈습니다.');
    answered.add(field.id);
    return answeredValues(field, answer, random);
  })) as Record<string, EngineValue>;
}
