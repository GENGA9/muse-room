import type { EngineValue, Variable, WorldDefinition } from '../vendor/yumina-engine/engine.js';
import type { WorldPresentation } from './presentation';
import { playerNameVariableId } from './survival';
import { validValue } from './world';

type Variables = Record<string, EngineValue>;

function plain(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim().replace(/^(['‘“])(.*)['’”]$/u, '$2').trim().toLowerCase();
}

function spokenForms(text: string): string[] {
  const inside = /^([^()（）]+)[(（]([^()（）]+)[)）]$/u.exec(text.trim());
  return [text, ...(inside ? [inside[1]!, inside[2]!] : [])].map(plain).filter(Boolean);
}

function usesDisplayText({ defaultValue }: Variable, valueMap: Record<string, string>): boolean {
  return typeof defaultValue === 'string' && !Object.hasOwn(valueMap, defaultValue) &&
    Object.values(valueMap).includes(defaultValue);
}

export function rawValue(
  variable: Variable, value: EngineValue, labels: WorldPresentation | undefined, current?: EngineValue,
): EngineValue {
  const valueMap = labels?.stats?.[variable.id]?.valueMap;
  if (!valueMap || variable.type !== 'string' || typeof value !== 'string' || !value.trim() ||
      Object.hasOwn(valueMap, value) || variable.options?.includes(value) || usesDisplayText(variable, valueMap)) return value;
  const forms = spokenForms(value);
  const entries = Object.entries(valueMap);
  const named = entries.find(([raw]) => forms.includes(plain(raw)));
  if (named) return named[0];
  const shown = entries.filter(([, display]) => forms.includes(plain(display))).map(([raw]) => raw);
  if (typeof current === 'string' && shown.includes(current)) return current;
  return shown[0] ?? value;
}

export function rawVariables(
  definition: WorldDefinition, variables: Variables, labels: WorldPresentation | undefined, playerName: string,
): Variables {
  const changed: Variables = {};
  for (const variable of definition.variables) {
    const saved = variables[variable.id];
    if (saved === undefined) continue;
    const isBlankName = variable.id === playerNameVariableId && variable.type === 'string' && saved === '';
    const value = isBlankName ? playerName : rawValue(variable, saved, labels);
    if (value !== saved && validValue(variable, value)) changed[variable.id] = value;
  }
  return Object.keys(changed).length ? { ...variables, ...changed } : variables;
}
