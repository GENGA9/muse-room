// @ts-nocheck
import { TITLE_LETTERING_PATHS } from "./title-lettering-paths";

const artwork: Readonly<Partial<Record<string, string>>> = TITLE_LETTERING_PATHS;

export function titleLetteringImage(locale: string): string | undefined {
  const svg = artwork[locale];
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : undefined;
}
