// @ts-nocheck
export const MAX_MESSAGE_LENGTH = 200;

const SEND_TIMEOUT_MS = 5000;

export async function postToInbox(inboxUrl: string, text: string): Promise<{ id: number; at: string }> {
  const response = await fetch(inboxUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}
