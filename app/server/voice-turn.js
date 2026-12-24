import { SayError } from "./irodori.js";
import { parseJsonObject } from "./say.js";

const HOME_LEASE_MS = 3000;
const TAKEOVER_LIMIT_MS = 5000;
const MAX_ID_LENGTH = 200;
const ACTIONS = { home: ["beat", "speak", "fail", "leave"], app: ["speak", "wait"] };
const ACTIONS_WITHOUT_CUE = ["beat", "leave"];

const isId = (value) => typeof value === "string" && value !== "" && value.length <= MAX_ID_LENGTH;

export function parseVoiceRequest(body) {
  const { client, role, action, cueId } = parseJsonObject(body);
  if (!isId(client)) throw new SayError(400, "client가 필요합니다.");
  if (!Object.hasOwn(ACTIONS, role)) throw new SayError(400, "role은 home 또는 app이어야 합니다.");
  if (!ACTIONS[role].includes(action)) throw new SayError(400, `action은 ${ACTIONS[role].join(", ")} 중 하나여야 합니다.`);
  if (!ACTIONS_WITHOUT_CUE.includes(action) && !isId(cueId)) throw new SayError(400, "cueId가 필요합니다.");
  return { client, role, action, cueId };
}

export class VoiceTurn {
  home = null;
  spoken = null;
  yieldedCueId = null;

  constructor(now = () => performance.now()) {
    this.now = now;
  }

  take({ client, role, action, cueId }) {
    return role === "home" ? this.takeHome(client, action, cueId) : this.takeApp(action, cueId);
  }

  takeHome(client, action, cueId) {
    if (action === "leave") {
      if (this.home?.client === client) this.home = null;
      return this.answer(false);
    }
    if (!this.isHomeActive() || this.home.client === client) this.home = { client, seenAt: this.now() };
    const inCharge = this.home.client === client;
    if (action === "beat" || !inCharge) return this.answer(inCharge);
    if (action === "fail") {
      this.yieldedCueId = cueId;
      return this.answer(false);
    }
    const spokenByApp = this.spoken?.cueId === cueId && this.spoken.role === "app";
    if (!spokenByApp) this.record(cueId, "home");
    return this.answer(!spokenByApp);
  }

  takeApp(action, cueId) {
    const homeSpeaks = this.isHomeActive() && this.yieldedCueId !== cueId;
    const finishedByHome =
      action === "speak" &&
      this.yieldedCueId !== cueId &&
      this.spoken?.cueId === cueId &&
      this.spoken.role === "home" &&
      this.now() - this.spoken.at > TAKEOVER_LIMIT_MS;
    const audible = !homeSpeaks && !finishedByHome;
    if (audible) this.record(cueId, "app");
    return this.answer(audible);
  }

  record(cueId, role) {
    this.spoken = { cueId, role, at: this.now() };
  }

  isHomeActive() {
    return this.home !== null && this.now() - this.home.seenAt <= HOME_LEASE_MS;
  }

  answer(audible) {
    return { audible, homeActive: this.isHomeActive() };
  }
}
