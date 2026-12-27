// @ts-nocheck
import { createElement } from "../../desktop/dom";
import type { CorePanel, FactItem, GaugeItem, PartyMember, RiftPanel, SessionPanels, SessionView } from "../contract";
import { factList, gauge, text } from "../parts/pieces";
import { createKeyedHost, syncChildren } from "../reading/dom-sync";
import { createFaceChip } from "../reading/face-chip";
import { clampBarPercent } from "../security";
import { createCommonShell } from "./common";
import type { ShellFactory, ShellTools } from "./types";
import "./party-masthead.css";

const SVG_NS = "http://www.w3.org/2000/svg";
const FORM_FACT = "lord_form";
const RIFT_WORDS = ["", "금이 감", "벌어짐", "갈라짐"] as const;
const WIDEST_RIFT = RIFT_WORDS.length - 1;
const DIAL_CENTER = 100;
const RINGS = { power: 86, lead: 78.5, control: 71 } as const;
const FACETS = {
  "pm-facet-left": "M100 62 81 88 100 97z",
  "pm-facet-right": "M100 62 119 88 100 97z",
  "pm-facet-low-left": "M81 88 100 97V132H88z",
  "pm-facet-low-right": "M119 88 100 97V132H112z",
} as const;
const CRYSTAL_CRACKS = "M100 66 95 80 104 92 96 104 103 116 99 131M95 80 86 86M104 92 115 95M96 104 88 110";

let ledgerCount = 0;

type Spoke = "now" | "earlier";

interface Speech {
  portraits: readonly (string | null | undefined)[];
  spoke: Spoke;
}

interface Ledger {
  bars: GaugeItem[];
  facts: FactItem[];
}

function lastSpeeches(session: SessionView): Map<string, Speech> {
  const turn = session.turns.filter((item) => item.segments.length > 0).at(-1);
  const speeches = new Map<string, Speech>();
  let latest: string | null = null;
  for (const { kind, speaker, portrait, portraitFallbacks } of turn?.segments ?? []) {
    if (kind !== "speech" || speaker === null) continue;
    speeches.set(speaker, { portraits: [portrait, ...(portraitFallbacks ?? [])], spoke: "earlier" });
    latest = speaker;
  }
  if (latest !== null) speeches.get(latest)!.spoke = "now";
  return speeches;
}

function riftStep(rift: RiftPanel | undefined): number {
  return Math.min(WIDEST_RIFT, Math.max(0, rift?.step ?? 0));
}

function formOf({ core, ledger }: SessionPanels): string | null {
  return core ? ledger?.find((item) => item.id === FORM_FACT)?.text ?? null : null;
}

function ledgerOf(panels: SessionPanels): Ledger {
  const { core, gauges = [], ledger = [], rift } = panels;
  const bars = [...gauges, ...(core ? [core.power, core.control] : [])]
    .filter((item, index, all) => all.findIndex(({ id }) => id === item.id) === index);
  const drawn = new Set([...bars.map(({ id }) => id), ...(formOf(panels) === null ? [] : [FORM_FACT])]);
  const facts = ledger.filter((item) => !drawn.has(item.id));
  if (!rift) return { bars, facts };
  const listed = facts.some((item) => item.id === rift.id);
  const all = listed || drawn.has(rift.id) ? facts : [...facts, { id: rift.id, label: rift.label, text: String(rift.value), value: rift.value }];
  const word = RIFT_WORDS[riftStep(rift)];
  return { bars, facts: all.map((item) => (item.id === rift.id && word ? { ...item, text: `${item.text} · ${word}` } : item)) };
}

function withoutRepeats(panels: SessionPanels): SessionPanels {
  const { ledger, ...others } = panels;
  if (!ledger) return panels;
  const { core, gauges = [], rift } = panels;
  const shown = [...gauges, ...(core ? [core.power, core.control] : []), ...(rift ? [rift] : [])];
  const fresh = ledger.filter((item) => !shown.some(({ id, label, value }) => id === item.id && label === item.label && String(value) === item.text));
  return fresh.length > 0 ? { ...others, ledger: fresh } : others;
}

function leadWords({ powerLead, overreach }: CorePanel): string {
  const words = powerLead === 0 ? "힘과 제어가 같음" : powerLead > 0 ? `힘이 ${powerLead} 앞섬` : `제어가 ${-powerLead} 앞섬`;
  return overreach ? `과부하 · ${words}` : words;
}

function createKnight({ art }: ShellTools, onOpen: (opener: HTMLElement) => void) {
  const element = createElement("button", { type: "button", className: "pm-knight" });
  const face = createElement("span", { className: "pm-portrait" });
  const showFace = createKeyedHost(face);
  const words = createElement("span", { className: "pm-words" });
  const name = createElement("b", { className: "pm-name" });
  const epithet = createElement("span", { className: "pm-epithet" });
  const state = createElement("span", { className: "pm-state" });
  const attitude = createElement("span", { className: "pm-attitude" });
  words.append(name, epithet, state);
  element.append(face, words, attitude);
  element.addEventListener("click", () => onOpen(element));

  return {
    element,
    update(member: PartyMember, speech: Speech | undefined) {
      const portraits = [...(speech?.portraits ?? []), member.portrait];
      showFace([member.name, portraits], () => [createFaceChip(art, { name: member.name, portraits }, "pm-face")]);
      name.textContent = member.name;
      for (const [node, words] of [[epithet, member.epithet], [state, member.state], [attitude, member.attitudeLabel]] as const) {
        node.textContent = words ?? "";
        node.hidden = !words;
      }
      if (member.attitude) element.dataset.attitude = member.attitude;
      else delete element.dataset.attitude;
      if (speech) element.dataset.spoke = speech.spoke;
      else delete element.dataset.spoke;
      const said = speech && (speech.spoke === "now" ? "방금 말함" : "이번에 말함");
      element.ariaLabel = [member.name, member.epithet, member.attitudeLabel, member.state, said].filter(Boolean).join(", ");
      element.title = `${member.name} 자세히 보기`;
    },
  };
}

function createCrack() {
  const element = createElement("span", { className: "pm-crack" });
  const word = createElement("span", { className: "pm-crack-word" });
  element.append(createElement("i"), word);
  return {
    element,
    update(step: number, named: boolean) {
      element.dataset.step = String(step);
      word.textContent = named ? RIFT_WORDS[step]! : "";
    },
  };
}

function createCast(tools: ShellTools, onOpen: (opener: HTMLElement) => void) {
  const element = createElement("div", { className: "pm-cast" });
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "눈앞의 일행");
  const empty = text("pm-empty", "지금 눈앞에 있는 일행이 없어요.", "p");
  const knights = new Map<string, ReturnType<typeof createKnight>>();
  const cracks: ReturnType<typeof createCrack>[] = [];

  function knightFor(key: string) {
    const known = knights.get(key) ?? createKnight(tools, onOpen);
    knights.set(key, known);
    return known;
  }

  return {
    element,
    update(members: readonly PartyMember[] | undefined, step: number, speeches: ReadonlyMap<string, Speech>) {
      element.hidden = members === undefined;
      const seen = new Map<string, number>();
      const nodes = (members ?? []).flatMap((member, index) => {
        const id = member.id ?? member.name;
        const copy = seen.get(id) ?? 0;
        seen.set(id, copy + 1);
        const knight = knightFor(`${id}#${copy}`);
        knight.update(member, speeches.get(member.name));
        const isCracked = index === 1 ? step > 0 : index > 1 && step === WIDEST_RIFT;
        if (!isCracked) return [knight.element];
        const crack = cracks[index] ??= createCrack();
        crack.update(step, index === 1);
        return [crack.element, knight.element];
      });
      syncChildren(element, nodes.length > 0 ? nodes : [empty]);
    },
  };
}

function svgNode<Tag extends keyof SVGElementTagNameMap>(tag: Tag, attributes: Readonly<Record<string, string | number>>): SVGElementTagNameMap[Tag] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function createRing(name: keyof typeof RINGS) {
  return svgNode("circle", {
    class: `pm-ring pm-ring-${name}`, cx: DIAL_CENTER, cy: DIAL_CENTER, r: RINGS[name], pathLength: 100, transform: `rotate(-90 ${DIAL_CENTER} ${DIAL_CENTER})`,
  });
}

function createDial() {
  const element = svgNode("svg", { class: "pm-dial", viewBox: "0 0 200 200", role: "img" });
  const track = (name: "power" | "control") => svgNode("circle", { class: `pm-track pm-track-${name}`, cx: DIAL_CENTER, cy: DIAL_CENTER, r: RINGS[name] });
  const power = createRing("power");
  const lead = createRing("lead");
  const control = createRing("control");
  const crystal = svgNode("g", { class: "pm-crystal" });
  crystal.append(
    ...Object.entries(FACETS).map(([name, d]) => svgNode("path", { class: name, d })),
    svgNode("path", { class: "pm-crystal-cracks", d: CRYSTAL_CRACKS }),
  );
  element.append(track("power"), track("control"), power, lead, control, crystal);
  return {
    element,
    update(core: CorePanel) {
      const strength = clampBarPercent(core.power.value, core.power.min, core.power.max);
      const grip = clampBarPercent(core.control.value, core.control.min, core.control.max);
      power.style.strokeDasharray = `${strength} 100`;
      control.style.strokeDasharray = `${grip} 100`;
      lead.style.strokeDasharray = `${Math.max(0, strength - grip)} 100`;
      lead.style.strokeDashoffset = String(-grip);
      crystal.style.transform = `scale(${0.85 + strength * 0.004})`;
      element.setAttribute("aria-label", `${core.power.label} ${core.power.value}, ${core.control.label} ${core.control.value}, ${leadWords(core)}`);
    },
  };
}

function createCore() {
  const element = createElement("section", { className: "pm-core", ariaLabel: "핵" });
  const dial = createDial();
  const words = createElement("div", { className: "pm-core-words" });
  const name = createElement("b", { className: "pm-core-name" });
  const stage = createElement("span", { className: "pm-core-stage" });
  const numbers = createElement("div", { className: "pm-core-numbers" });
  const values = createElement("span", { className: "pm-core-values" });
  const power = createElement("span", { className: "pm-core-power" });
  const control = createElement("span", { className: "pm-core-control" });
  const lead = createElement("span", { className: "pm-core-lead" });
  values.append(power, " / ", control);
  numbers.append(values, lead);
  words.append(name, stage, numbers);
  element.append(dial.element, words);
  return {
    element,
    update(core: CorePanel | undefined, form: string | null) {
      element.hidden = !core;
      if (!core) return;
      element.dataset.overreach = String(core.overreach);
      dial.update(core);
      name.textContent = core.name ?? "이름 없는 자";
      stage.textContent = [core.stage, form].filter(Boolean).join(" · ");
      stage.hidden = !stage.textContent;
      power.textContent = `${core.power.label} ${core.power.value}`;
      control.textContent = `${core.control.label} ${core.control.value}`;
      lead.textContent = leadWords(core);
    },
  };
}

function createLedger() {
  const id = `pm-ledger-${++ledgerCount}`;
  const element = createElement("section", { id, className: "pm-ledger", ariaLabel: "핵의 장부" });
  const bars = createElement("div", { className: "pm-ledger-bars" });
  const facts = createElement("div", { className: "pm-ledger-facts" });
  element.append(bars, facts);
  const showBars = createKeyedHost(bars);
  const showFacts = createKeyedHost(facts);
  const toggle = createElement("button", { type: "button", className: "pm-ledger-toggle" });
  const summary = createElement("span", { className: "pm-ledger-summary" });
  toggle.setAttribute("aria-controls", id);
  toggle.append(createElement("b", { textContent: "핵의 장부" }), summary, createElement("i"));

  function setOpen(open: boolean): void {
    element.dataset.open = String(open);
    toggle.setAttribute("aria-expanded", String(open));
  }

  toggle.addEventListener("click", () => setOpen(element.dataset.open !== "true"));
  setOpen(false);

  return {
    element,
    toggle,
    update(ledger: Ledger) {
      const isEmpty = ledger.bars.length + ledger.facts.length === 0;
      element.hidden = isEmpty;
      toggle.hidden = isEmpty;
      showBars(ledger.bars, () => ledger.bars.map(gauge));
      showFacts(ledger.facts, () => (ledger.facts.length > 0 ? [factList(ledger.facts)] : []));
      const brief = [...ledger.bars.map(({ label, value }) => `${label} ${value}`), ...ledger.facts.map((item) => `${item.label} ${item.text}`)];
      summary.textContent = brief.slice(0, 2).join(" · ");
    },
  };
}

export const createPartyMastheadShell: ShellFactory = (tools) => {
  const details = createCommonShell(tools);
  const masthead = createElement("div", { className: "pm-masthead" });
  const top = createElement("div", { className: "pm-top" });
  const cast = createCast(tools, openDetails);
  const core = createCore();
  const ledger = createLedger();
  top.append(cast.element, core.element);
  masthead.append(top, ledger.toggle);

  function openDetails(opener: HTMLElement): void {
    opener.focus({ preventScroll: true });
    tools.openDrawer();
  }

  return {
    drawer: { title: "기사단과 핵", openLabel: "기사단과 핵 자세히 보기" },
    masthead,
    footer: ledger.element,
    update(scene) {
      const { session, panels } = scene;
      const step = riftStep(panels.rift);
      masthead.dataset.rift = String(step);
      cast.update(panels.party, step, lastSpeeches(session));
      core.update(panels.core, formOf(panels));
      ledger.update(ledgerOf(panels));
      return details.update({ ...scene, panels: withoutRepeats(panels) });
    },
    ...(details.turnExtras ? { turnExtras: details.turnExtras } : {}),
  };
};
