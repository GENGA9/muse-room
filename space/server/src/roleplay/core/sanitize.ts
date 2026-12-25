import type { EngineValue } from '../vendor/yumina-engine/engine.js';

export interface MacroContext {
  playerName: string;
  characterName: string;
  worldName: string;
  variables?: Record<string, EngineValue>;
  readableIds?: ReadonlySet<string>;
}

const SCRIPT_STYLE_FRAME = /<(?:script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/(?:script|style|iframe|object|embed)>/gi;
const RENDERER_SPADE_TAG = /「♠[^♠\n]{0,400}♠」/g;
const MEDIA_DIRECTIVE_TAG = /\[\s*(?:audio|image|img|bg)\s*:[^\]\n]*\]/gi;
const ASSET_MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*(?:@asset:|https?:\/\/|\/cdn\/)[^)]*\)/gi;
const HTML_TAG = /<\/?(?:script|style|iframe|object|embed|form|input|button|div|span|p|br|hr|img|audio|video|source|a|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|section|article|header|footer|nav|aside|details|summary|strong|em|b|i|u|s|small|mark|font|center|pre|code|blockquote)\b[^>]*>/gi;
const RENDERER_ENTRY_PATTERN = /렌더러\s*지시문|프런트엔드\s*렌더러가\s*추출|프론트엔드\s*렌더러가\s*추출|frontend\s+renderer\s+extracts|「♠/i;
const MACRO_PATTERN = /\{\{\s*(user|char|world|var:([^{}\s]+)|getvar::([^{}\s]+))\s*\}\}/gi;

function formatMacroValue(value: EngineValue): string {
  if (typeof value === 'string') return value.slice(0, 200);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value).slice(0, 200);
}

export function expandMacros(text: string, context: MacroContext): string {
  if (!text.includes('{{')) return text;
  return text.replace(MACRO_PATTERN, (_match, token: string, varId?: string, legacyVarId?: string) => {
    const key = varId ?? legacyVarId;
    if (key !== undefined) {
      if (!context.readableIds?.has(key)) return '';
      const value = context.variables?.[key];
      return value === undefined ? '' : formatMacroValue(value);
    }
    const lower = token.toLowerCase();
    if (lower === 'user') return context.playerName;
    if (lower === 'char') return context.characterName;
    if (lower === 'world') return context.worldName;
    return '';
  });
}

export function cleanDialogueText(text: string): string {
  return text
    .replace(SCRIPT_STYLE_FRAME, '')
    .replace(RENDERER_SPADE_TAG, '')
    .replace(MEDIA_DIRECTIVE_TAG, '')
    .replace(ASSET_MARKDOWN_IMAGE, '')
    .replace(HTML_TAG, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripEntryAssets(text: string): { text: string; removedAssets: boolean } {
  let removedAssets = false;
  const cleaned = text
    .replace(ASSET_MARKDOWN_IMAGE, () => {
      removedAssets = true;
      return '';
    })
    .replace(MEDIA_DIRECTIVE_TAG, () => {
      removedAssets = true;
      return '';
    });
  return { text: cleaned.replace(/\n{3,}/g, '\n\n').trim(), removedAssets };
}

export function isRendererOnlyEntry(entry: { name: string; content: string }): boolean {
  return RENDERER_ENTRY_PATTERN.test(entry.name) || RENDERER_ENTRY_PATTERN.test(entry.content);
}

export function splitGreetingParagraphs(text: string, maxSegmentChars: number, maxSegments = 8): string[] {
  const cleaned = cleanDialogueText(text);
  if (!cleaned) return ['이야기가 시작됩니다.'];
  if (cleaned.length <= maxSegmentChars) return [cleaned];
  const paragraphs = cleaned.split(/\n{2,}/).map(part => part.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    const piece = paragraph.length > maxSegmentChars ? paragraph.slice(0, maxSegmentChars) : paragraph;
    if (!current) {
      current = piece;
    } else if (current.length + 2 + piece.length <= maxSegmentChars) {
      current = `${current}\n\n${piece}`;
    } else {
      chunks.push(current);
      current = piece;
      if (chunks.length >= maxSegments - 1) break;
    }
  }
  if (current && chunks.length < maxSegments) chunks.push(current);
  return chunks.length ? chunks : [cleaned.slice(0, maxSegmentChars)];
}
