// @ts-nocheck
export const plainEnglish = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export const englishKey = (text: string): string => plainEnglish(text).replace(/[^\p{L}\p{N}]/gu, "");

export const evenJapanese = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const toHiragana = (text: string): string => text.replace(/[ァ-ヶ]/gu, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60));

export const japaneseKey = (text: string): string => toHiragana(evenJapanese(text));

export function editsBetween(left: string, right: string): number {
  const from = [...left];
  const to = [...right];
  const rows: number[][] = [Array.from({ length: to.length + 1 }, (_, index) => index)];
  for (const [row, letter] of from.entries()) {
    const line = [row + 1];
    for (const [column, other] of to.entries()) {
      const swapped = row > 0 && column > 0 && letter === to[column - 1] && from[row - 1] === other;
      line.push(Math.min(
        rows[row]![column + 1]! + 1,
        line[column]! + 1,
        rows[row]![column]! + (letter === other ? 0 : 1),
        swapped ? rows[row - 1]![column - 1]! + 1 : Infinity,
      ));
    }
    rows.push(line);
  }
  return rows[from.length]![to.length]!;
}
