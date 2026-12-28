export type EngineValue = number | string | boolean | Record<string, unknown> | unknown[];

export type PromptRole = 'system' | 'user' | 'assistant';

export interface PromptMessage {
  role: PromptRole;
  content: string;
}

export interface VariableChange {
  variableId: string;
  oldValue: EngineValue;
  newValue: EngineValue;
}

export interface Condition {
  variableId: string;
  operator: string;
  value: EngineValue;
}

export interface Entry {
  id: string;
  name: string;
  content: string;
  role: 'system' | 'character' | 'personality' | 'scenario' | 'lore' | 'plot' | 'style' | 'example' | 'greeting' | 'custom';
  section: 'system-presets' | 'examples' | 'chat-history' | 'post-history';
  alwaysSend: boolean;
  enabled: boolean;
  position: number;
  depth?: number;
  apiRole?: PromptRole;
  audience?: 'ai' | 'player' | 'both';
  keywords: string[];
  conditions: Condition[];
  conditionLogic: 'all' | 'any';
  secondaryKeywords?: string[];
  secondaryKeywordLogic?: 'AND_ANY' | 'AND_ALL' | 'NOT_ANY' | 'NOT_ALL';
  initialVariables?: Record<string, number | string | boolean>;
}

export interface Variable {
  id: string;
  name: string;
  type: 'number' | 'string' | 'boolean' | 'json';
  defaultValue: EngineValue;
  min?: number;
  max?: number;
  deltaUp?: number;
  deltaDown?: number;
  onceTrue?: boolean;
  formula?: string;
  aiAccess?: 'none' | 'read' | 'write';
  description?: string;
  behaviorRules?: string;
  updateHints?: string;
  options?: string[];
  internal?: boolean;
  setId?: string;
}

export interface Effect {
  variableId: string;
  operation: 'set' | 'add' | 'subtract' | 'multiply' | 'toggle' | 'append' | 'merge' | 'push' | 'delete';
  value: EngineValue;
  valueRef?: string;
}

export interface Rule {
  id: string;
  name: string;
  trigger: { type: string; keywords?: string[]; secondaryKeywords?: string[]; variableId?: string };
  conditions: Condition[];
  actions: ({ type: 'modify-variable'; variableId: string; operation: Effect['operation']; value: EngineValue; valueRef?: string }
    | { type: 'toggle-entry'; entryId: string }
    | { type: 'toggle-rule'; ruleId: string }
    | { type: 'inject-directive' | 'remove-directive' | 'send-context' | 'notify-player' | 'play-audio' })[];
}

export interface ReactionMatch {
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'every';
  value: number | string | boolean;
}

export interface ReactionWhen {
  eventType: string;
  match?: Record<string, ReactionMatch>;
}

export type ReactionEffect =
  | { type: 'set'; path: string; value: EngineValue; operation?: Effect['operation']; valueRef?: string }
  | { type: 'emit'; event: { type: string; [key: string]: unknown } };

export interface Reaction {
  id: string;
  worldbookId?: string;
  name: string;
  description?: string;
  when: ReactionWhen;
  conditions: Condition[];
  conditionLogic: 'all' | 'any';
  stopConditions?: Condition[];
  then: ReactionEffect[];
  priority: number;
  cooldownTurns?: number;
  maxFireCount?: number;
  chance?: number;
  enabled: boolean;
  maxChainDepth?: number;
}

export interface WorldDefinition {
  id: string;
  version: string;
  name: string;
  description: string;
  author: string;
  avatar?: string;
  customTags?: string[];
  entries: Entry[];
  variables: Variable[];
  variableSets?: { id: string; name: string }[];
  rules: Rule[];
  reactions?: Reaction[];
  worldbooks?: Worldbook[];
  continuity?: { enabled?: boolean };
  characters?: { id: string; name: string; description: string; systemPrompt: string; variables: Variable[] }[];
  lorebookEntries?: { id: string; name: string; content: string; type: 'character' | 'lore' | 'plot' | 'style' | 'custom'; keywords: string[]; conditions: Condition[]; conditionLogic: 'any' | 'all'; enabled: boolean; alwaysSend: boolean }[];
  settings: { playerName?: string; greeting?: string; systemPrompt?: string; lorebookScanDepth?: number; lorebookRecursionDepth?: number; maxContext?: number };
}

export interface Worldbook {
  id: string;
  name: string;
  activation: { mode: string; keywords?: string[]; leaveKeywords?: string[] };
}

export interface Directive {
  id: string;
  content: string;
  position: string;
}

export interface RuleState {
  activeDirectives: Directive[];
  cooldowns: Record<string, number>;
  fireCounts: Record<string, number>;
  disabledRules: string[];
  prevVars: Record<string, EngineValue>;
  toggledEntries: Record<string, boolean>;
  toggledVariables?: Record<string, boolean>;
  toggledWorldbooks?: Record<string, boolean>;
}

export interface GameState {
  worldId: string;
  activeGreetingId?: string | null;
  variables: Record<string, EngineValue>;
  turnCount: number;
  metadata: Record<string, unknown>;
  ruleState?: RuleState;
}

interface GameEvent {
  type: string;
  [key: string]: unknown;
}

export const worldDefinitionSchema: {
  safeParse(value: unknown): { success: true; data: WorldDefinition }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
};

export class GameStateManager {
  constructor(world: WorldDefinition, state?: GameState);
  getSnapshot(): GameState;
  get(id: string): EngineValue | undefined;
  applyEffects(effects: Effect[]): VariableChange[];
  incrementTurn(): void;
  recomputeFormulas(): void;
  expireDirectives(turnCount: number): void;
}

export class ResponseParser {
  parse(text: string): { effects: Effect[]; cleanText: string; unapplied?: unknown[]; audioEffects: unknown[] };
}

export class LorebookMatcher {
  matchWithBudget(entries: Entry[], recentMessages: string[], state: GameState, tokenBudget: number, settings?: { lorebookRecursionDepth?: number }): { alwaysSend: Entry[]; triggered: Entry[] };
}

export class PromptBuilder {
  buildGreetingEntries(world: WorldDefinition): Entry[];
  buildSystemMessages(world: WorldDefinition, state: GameState, matchedEntries: undefined, userPrompts: undefined,
    directives: Directive[], toggledEntries: Record<string, boolean>): PromptMessage[];
  buildStaticFormatBlock(world: WorldDefinition): string;
  buildExampleMessages(world: WorldDefinition, state: GameState, matchedEntries: undefined, userPrompts: undefined,
    toggledEntries: Record<string, boolean>): PromptMessage[];
  buildTriggeredSystemMessages(world: WorldDefinition, state: GameState, triggered: Entry[],
    toggledEntries: Record<string, boolean>): PromptMessage[];
  buildDepthEntries(world: WorldDefinition, state: GameState, matchedEntries: Entry[], userPrompts: undefined,
    toggledEntries: Record<string, boolean>): { content: string; depth: number; apiRole: PromptRole }[];
  buildFormatBlock(world: WorldDefinition, state: GameState, lastTurnChanges?: VariableChange[]): string;
  buildPostHistoryEntries(world: WorldDefinition, state: GameState, matchedEntries: Entry[]): { content: string; apiRole: PromptRole }[];
  buildMessageHistory<Message extends PromptMessage>(messages: Message[], maxTokens: number, pinnedPrefix: number,
    pinnedSuffix: number): Message[];
}

export class ReactionEvaluator {
  constructor(random: () => number);
}

export function runReactionChain(evaluator: ReactionEvaluator, manager: GameStateManager,
  events: GameEvent[], reactions: Reaction[], rules: Rule[], options?: { worldbooks?: Worldbook[] }): {
  contextMessages: { message: string; role: string }[];
  notifications: { message: string }[];
  firedIds: string[];
};

export function buildStateChangedEvent(id: string, from: EngineValue, to: EngineValue): GameEvent;
export function buildMessageUserEvent(text: string): GameEvent;
export function buildMessageAIEvent(text: string): GameEvent;
export function buildTurnCompleteEvent(turnCount: number): GameEvent;
export function buildSessionStartEvent(): GameEvent;
export function isAiReadable(variable: Variable, state: GameState, worldbooks?: object[]): boolean;
export function isAiWritable(variable: Variable, state: GameState, worldbooks?: object[]): boolean;
export function filterEntriesByActiveWorldbooks(entries: Entry[], worldbooks: Worldbook[] | undefined, state: GameState): Entry[];
export function matchWorldbookSwitches(worldbooks: Worldbook[] | undefined,
  playerMessage: string, current?: Record<string, boolean>): { on: string[]; off: string[] };
export function applyWorldbookSwitches(current: Record<string, boolean> | undefined,
  result: { on: string[]; off: string[] }): Record<string, boolean>;
