// @ts-nocheck
const paths = {
  chat: '<path d="M12 4c-5 0-9 3-9 6.900 0 2.200 1.200 4.100 3.200 5.400L5.500 20l4.200-2.300c.8.1 1.500.2 2.300.2 5 0 9-3.100 9-7S17 4 12 4z"/>',
  todo: '<path d="M4 5h4v4H4zM11 6h9v2h-9zM4 11h4v4H4zM11 12h9v2h-9zM4 17h4v4H4zM11 18h9v2h-9z"/>',
  notice: '<path d="M12 3a6 6 0 0 0-6 6v4.500L4 17h16l-2-3.500V9a6 6 0 0 0-6-6zM9.500 18.500a2.500 2.500 0 0 0 5 0z"/>',
  settings:
    '<path fill-rule="evenodd" d="M10.300 3h3.400l.5 2.500 1.700.9 2.400-.9 1.700 3-1.900 1.700v1.900l1.900 1.700-1.700 3-2.400-.9-1.700 1-.5 2.500h-3.400l-.5-2.500-1.700-1-2.400.9-1.700-3 1.900-1.700v-1.900L4 8.500l1.700-3 2.400.9 1.700-.9zM12 8.300a2.900 2.900 0 1 0 0 5.800 2.900 2.900 0 0 0 0-5.800z"/>',
  back: '<path d="M15.400 4 17 5.600 10.600 12l6.400 6.400-1.600 1.600-8-8z"/>',
  down: '<path d="M5.400 8 12 14.600 18.600 8 20 9.400l-8 8-8-8z"/>',
  reply: '<path d="M10 5v4c6 0 10 3 11 10-2.500-3.500-6-5-11-5v4l-7-6.500z"/>',
  history: '<path d="M4 5h16v2H4zM4 10h16v2H4zM4 15h10v2H4z"/>',
  fold: '<path d="M5.400 8 12 14.600 18.600 8 20 9.400l-8 8-8-8z"/>',
  unfold: '<path d="M5.400 17 12 10.400l6.600 6.600L20 15.600l-8-8-8 8z"/>',
  close: '<path d="M6.400 5 12 10.600 17.600 5 19 6.400 13.400 12l5.600 5.600-1.400 1.400-5.600-5.600L6.400 19 5 17.600l5.600-5.600L5 6.400z"/>',
  sound: '<path d="M4 9.500v5h3.500L12 19V5L7.500 9.500zM14.500 8.500v7a4 4 0 0 0 0-7z"/>',
  ribbon:
    '<path d="M10 10 3 5.500v11L10 13zM14 10l7-4.500v11L14 13zM9.500 14 7 21l3-1 1.500 1.500.8-6.500zM14.500 14 17 21l-3-1-1.500 1.500-.8-6.500z"/><circle cx="12" cy="11.500" r="2.600"/>',
  board: '<path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm2 4v2h10V8H7zm0 4v2h6v-2H7zm0 4v2h8v-2H7z"/>',
  ledger: '<path d="M5 4h14v16H5V4zm2 2v12h10V6H7zm2 2h6v2H9V8zm0 4h6v2H9v-2zm0 4h4v2H9v-2z"/>',
  library: '<path d="M4 5h4v14H4V5zm6 0h4v14h-4V5zm6 1 4 12-3.5 1.1-4-12L16 6z"/>',
  roleplay:
    '<path d="M4 5.5C6.5 4 9.5 4 11 5.6V19c-1.8-1.2-4.600-1.200-7-.2zM20 5.500C17.500 4 14.500 4 13 5.600V19c1.800-1.200 4.600-1.200 7-.2z"/>',
  watch: '<path d="M12 5C6.5 5 2.7 8.4 1.5 12c1.2 3.6 5 7 10.5 7s9.3-3.4 10.5-7C21.3 8.4 17.5 5 12 5zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm0-2.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z"/>',
  fullscreen: '<path d="M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm14 4v-4h2v6h-6v-2h4z"/>',
  exitFullscreen: '<path d="M8 4h2v6H4V8h4V4zm6 0h2v4h4v2h-6V4zM4 14h6v6H8v-4H4v-2zm10 0h6v2h-4v4h-2v-6z"/>',
} as const;

export type IconName = keyof typeof paths;

export function icon(name: IconName): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}
