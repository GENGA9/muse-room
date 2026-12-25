// @ts-nocheck
const APP_ID = /^(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,31}$/;

export function isHomeAppId(value: unknown): value is string {
  return typeof value === "string" && APP_ID.test(value);
}
