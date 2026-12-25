// @ts-nocheck
export interface Draft {
  value: string;
}

export async function sendDraft(draft: Draft, send: (text: string) => Promise<unknown>): Promise<boolean> {
  const sent = draft.value;
  await send(sent.trim());
  if (draft.value !== sent) return false;
  draft.value = "";
  return true;
}
