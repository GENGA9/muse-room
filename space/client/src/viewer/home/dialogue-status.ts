// @ts-nocheck
import { TALK_CLIP } from "./clip-choice";
import type { ConnectionState } from "./connection";

const CLIP_STATUS: Readonly<Record<string, string>> = {
  [TALK_CLIP]: "말하는 중",
  think: "생각 중",
  listen: "듣는 중",
  sleep: "졸고 있음",
};

export interface MuseSigns {
  clip: string;
  typing: boolean;
  connection: ConnectionState;
}

export function describeStatus({ clip, typing, connection }: MuseSigns): string {
  if (typing) return CLIP_STATUS[TALK_CLIP];
  return CLIP_STATUS[clip] ?? (connection === "offline" ? "연결 끊김" : "");
}
