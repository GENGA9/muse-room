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
  startForm?: StartForm;
  warnings?: string[];
}

export interface StartOption {
  id: string;
  label: string;
  note?: string;
  remark?: string;
}

interface StartFieldBase {
  id: string;
  label: string;
  note?: string;
  danger?: boolean;
}

export interface StartTextField extends StartFieldBase {
  kind: 'text';
  maxLength: number;
}

export interface StartNumberField extends StartFieldBase {
  kind: 'number';
  min: number;
  max: number;
}

export interface StartChoiceField extends StartFieldBase {
  kind: 'choice';
  options: StartOption[];
  initial?: string;
  customMaxLength?: number;
}

export type StartField = StartTextField | StartNumberField | StartChoiceField;

export interface StartGroup {
  label: string;
  fields: string[];
}

export interface StartForm {
  title: string;
  note?: string;
  fields: StartField[];
  headline?: string;
  groups?: StartGroup[];
  submitLabel?: string;
}

export interface StartAnswer {
  field: string;
  option?: string | undefined;
  text?: string | undefined;
  number?: number | undefined;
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
  thought?: string;
  portrait?: string | null;
  portraitFallbacks?: string[];
}

export interface StatChange {
  id: string;
  name: string;
  from: string;
  to: string;
}

export type PanelShell = 'terminal' | 'fridge' | 'photo-strip' | 'party-masthead';

export type PanelTheme = 'night-red' | 'cream-paper' | 'pink-album' | 'ember-cave';

export type PanelPart =
  | 'map' | 'roster' | 'kills' | 'broadcast' | 'notices'
  | 'gauges' | 'facts' | 'profile' | 'ledger'
  | 'conditions' | 'bag' | 'allies' | 'intel'
  | 'today' | 'vow' | 'past-days'
  | 'memories' | 'moment'
  | 'party' | 'rift' | 'core';

export interface PanelPerson {
  id: string | null;
  name: string;
  portrait: string | null;
}

export type MapMarkerKind = 'note' | 'supply' | 'danger';

export interface MapMarker {
  kind: MapMarkerKind;
  label: string | null;
  note: string | null;
  x: number | null;
  y: number | null;
  placeId: string | null;
  key?: string;
  mine?: boolean;
}

export interface MarkerLimits {
  max: number;
  labelMax: number;
  noteMax: number;
}

export interface MapPanel {
  current: { id: string; name: string } | null;
  places: { id: string; name: string }[];
  markers: MapMarker[];
  edit?: MarkerLimits;
}

export interface RosterMember extends PanelPerson {
  id: string;
  alive: boolean;
  score: number | null;
  note: string | null;
}

export interface RosterPanel {
  members: RosterMember[];
  survivors: number;
  total: number;
  unnamedDeaths: number;
  hasScores: boolean;
  noteMax?: number;
}

export interface KillRecord {
  victim: PanelPerson;
  killer: PanelPerson | null;
  cause: string | null;
  day: number | null;
}

export interface KillBroadcast extends KillRecord {
  gained: number | null;
  score: number | null;
  survivors: number;
  survivorsBefore?: number;
}

export interface GaugeItem {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
}

export interface FactItem {
  id: string;
  label: string;
  text: string;
  value: number | null;
}

export type ConditionSeverity = 'mild' | 'moderate' | 'severe';

export interface ConditionItem {
  kind: string | null;
  part: string | null;
  text: string | null;
  severity: ConditionSeverity | null;
}

export type BagUse = 'eat' | 'drink' | 'use';

export interface BagAction {
  index: number;
  name: string;
  count: number;
  use: BagUse;
}

export interface BagPanel {
  weapon: string | null;
  items: string[];
  actions?: BagAction[];
}

export interface AllyItem extends PanelPerson {
  alive: boolean;
  trust: number | null;
  note: string | null;
}

export interface IntelItem {
  text: string;
  source: string | null;
  day: number | null;
}

export interface DutyItem {
  text: string;
  score: number | null;
  note: string | null;
}

export interface TodayPanel {
  day: number | null;
  items: DutyItem[];
  done: number;
  average: number | null;
}

export interface VowPanel {
  text: string;
  count: number;
  marks: number;
}

export interface PastDay {
  day: number | null;
  score: number | null;
  remark: string | null;
}

export interface MemorySlot {
  key: string;
  label: string;
  text: string | null;
}

export interface MemoriesPanel {
  slots: MemorySlot[];
  remembered: number;
}

export interface MomentPanel {
  text: string | null;
  place: string | null;
  mood: string | null;
}

export type PartyAttitude = 'hostile' | 'wary' | 'uncertain' | 'curious' | 'sympathetic';

export interface PartyMember extends PanelPerson {
  epithet: string | null;
  state: string | null;
  attitude: PartyAttitude | null;
  attitudeLabel: string | null;
}

export interface RiftPanel extends GaugeItem {
  step: number;
}

export interface CorePanel {
  name: string | null;
  stage: string | null;
  power: GaugeItem;
  control: GaugeItem;
  powerLead: number;
  overreach: boolean;
}

export interface SessionPanels {
  shell: PanelShell;
  theme: PanelTheme;
  parts: PanelPart[];
  map?: MapPanel;
  roster?: RosterPanel;
  kills?: KillRecord[];
  gauges?: GaugeItem[];
  facts?: FactItem[];
  profile?: FactItem[];
  ledger?: FactItem[];
  conditions?: ConditionItem[];
  bag?: BagPanel;
  allies?: AllyItem[];
  intel?: IntelItem[];
  today?: TodayPanel;
  vow?: VowPanel;
  pastDays?: PastDay[];
  memories?: MemoriesPanel;
  moment?: MomentPanel;
  party?: PartyMember[];
  rift?: RiftPanel;
  core?: CorePanel;
}

export interface Turn {
  id: number;
  playerText: string | null;
  segments: Segment[];
  changes: StatChange[];
  createdAt: number;
  voiceKey?: string | null;
  broadcasts?: KillBroadcast[];
  notices?: string[];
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
  panels?: SessionPanels;
  choices: string[];
  turns: Turn[];
}

export type PlayerEdit =
  | { kind: 'note'; characterId: string; text: string }
  | { kind: 'save-marker'; key: string | null; placeId: string; label: string; note: string }
  | { kind: 'remove-marker'; key: string }
  | { kind: 'discard'; index: number; item: string; all: boolean };

export interface PlayerEditInput {
  sessionId: string;
  revision: number;
  edit: PlayerEdit;
}

export interface RoleplayApi {
  listWorlds(): Promise<WorldSummary[]>;
  listSessions(): Promise<SessionSummary[]>;
  start(input: {
    worldId: string;
    greetingId?: string;
    playerName?: string;
    form?: StartAnswer[];
  }): Promise<SessionView>;
  open(sessionId: string): Promise<SessionView>;
  act(input: { sessionId: string; text: string; clientMessageId: string }): Promise<SessionView>;
  retry(input: { sessionId: string }): Promise<SessionView>;
  rewind(input: { sessionId: string; turnId: number }): Promise<SessionView>;
  edit?(input: PlayerEditInput): Promise<SessionView>;
  remove(sessionId: string): Promise<void>;
  importWorld(input: { fileName: string; base64: string; cover?: string }): Promise<WorldSummary>;
}
