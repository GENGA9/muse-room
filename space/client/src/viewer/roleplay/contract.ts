// @ts-nocheck
export interface WorldCoverArt {
  background: string | null;
  portrait: string | null;
}

export interface WorldSummary {
  id: string;
  name: string;
  description: string;
  author?: string;
  tags: string[];
  cover: string | null;
  coverArt?: WorldCoverArt;
  greetings: { id: string; title: string }[];
  addedByUser?: boolean;
  warnings?: string[];
}

export interface SessionSummary {
  id: string;
  worldId: string;
  worldName: string;
  title: string;
  updatedAt: number;
  turnCount: number;
  lastLine: string;
}

export type StatTier = 'primary' | 'detail';

export type StatDisplay = 'bar' | 'badge' | 'text' | 'checklist' | 'log' | 'tally';

export interface StatItem {
  text: string;
  score?: number | null;
  pending?: boolean;
  note?: string | null;
  day?: number | null;
}

export interface StatTally {
  label: string;
  count: number;
  max: number | null;
}

export interface SessionLocation {
  id: string;
  name: string;
  background: string | null;
  variant?: string | null;
}

export interface Stat {
  id: string;
  name: string;
  kind: 'bar' | 'number' | 'text' | 'flag' | 'list';
  value: number | string | boolean | string[];
  min: number | null;
  max: number | null;
  group: string | null;
  tier?: StatTier;
  display?: StatDisplay;
  displayValue?: string;
  items?: StatItem[];
  tally?: StatTally;
}

export interface Segment {
  seq: number;
  kind: 'narration' | 'speech';
  speaker: string | null;
  text: string;
  expression: string;
  motion: string | null;
  hasVoice: boolean;
  portrait?: string | null;
  portraitFallbacks?: string[];
}

export interface StatChange {
  id: string;
  name: string;
  from: string;
  to: string;
}

export interface Turn {
  id: number;
  playerText: string | null;
  segments: Segment[];
  changes: StatChange[];
  createdAt: number;
  voiceKey?: string | null;
}

export interface SessionView {
  id: string;
  world: WorldSummary;
  revision: number;
  state: 'idle' | 'waiting' | 'failed';
  problem: string | null;
  pendingText?: string | null;
  overdue?: boolean;
  playerName: string;
  location?: SessionLocation | null;
  stats: Stat[];
  choices: string[];
  turns: Turn[];
}

export interface RoleplayApi {
  listWorlds(): Promise<WorldSummary[]>;
  listSessions(): Promise<SessionSummary[]>;
  start(input: { worldId: string; greetingId?: string; playerName?: string }): Promise<SessionView>;
  open(sessionId: string): Promise<SessionView>;
  act(input: { sessionId: string; text: string; clientMessageId: string }): Promise<SessionView>;
  retry(input: { sessionId: string }): Promise<SessionView>;
  rewind(input: { sessionId: string; turnId: number }): Promise<SessionView>;
  remove(sessionId: string): Promise<void>;
  importWorld(input: { fileName: string; base64: string; cover?: string }): Promise<WorldSummary>;
}
