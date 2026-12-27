// @ts-nocheck
import type { RoleplayArt } from "../roleplay/art";
import type { PlayerEditInput, RoleplayApi, SessionView, WorldSummary } from "../roleplay/contract";

type PictureKind = "backgrounds" | "portraits";

export interface AddedPictureActions {
  roleplayListPictures?(args: Record<string, never>): Promise<Record<PictureKind, string[]>>;
  roleplayReadPicture?(args: { kind: PictureKind; id: string }): Promise<{ found: boolean; type: string; data: string; problem: string | null }>;
}

interface PictureRef {
  kind: PictureKind;
  id: string | null | undefined;
}

const NO_PICTURES: Record<PictureKind, string[]> = { backgrounds: [], portraits: [] };

function picturesOfWorld({ cover, coverArt }: WorldSummary): PictureRef[] {
  if (cover || !coverArt) return [];
  return [
    { kind: "backgrounds", id: coverArt.background },
    { kind: "portraits", id: coverArt.portrait },
  ];
}

function picturesOfTurns(turns: SessionView["turns"]): PictureRef[] {
  return turns.flatMap(({ segments }) =>
    segments.flatMap(({ portrait, portraitFallbacks }) => [portrait, ...(portraitFallbacks ?? [])].map((id) => ({ kind: "portraits" as const, id }))),
  );
}

export function createAddedPictures(actions: AddedPictureActions, bundled: RoleplayArt) {
  if (!actions.roleplayListPictures || !actions.roleplayReadPicture) return { art: bundled, withPictures: (api: RoleplayApi) => api };

  const urls: Record<PictureKind, Map<string, string>> = { backgrounds: new Map(), portraits: new Map() };
  const reading = new Map<string, Promise<void>>();
  let listed: Promise<Record<PictureKind, string[]>> | null = null;

  const art: RoleplayArt = {
    ...bundled,
    background: (id) => bundled.background(id) ?? urls.backgrounds.get(id ?? "") ?? null,
    portrait: (id) => bundled.portrait(id) ?? urls.portraits.get(id ?? "") ?? null,
  };
  const isShown = ({ kind, id }: PictureRef) => (kind === "backgrounds" ? art.background(id) : art.portrait(id)) !== null;

  const read = async (kind: PictureKind, id: string) => {
    const { found, type, data } = await actions.roleplayReadPicture!({ kind, id });
    if (found && data) urls[kind].set(id, `data:${type};base64,${data}`);
  };

  const load = async (refs: readonly PictureRef[]): Promise<void> => {
    const missing = refs.filter((ref) => ref.id && !isShown(ref));
    if (!missing.length) return;
    listed ??= actions.roleplayListPictures!({}).catch(() => {
      listed = null;
      return NO_PICTURES;
    });
    const available = await listed;
    await Promise.all(
      missing.map(({ kind, id }) => {
        if (!id || !available[kind].includes(id)) return undefined;
        const key = `${kind}/${id}`;
        const underway = reading.get(key) ?? read(kind, id).catch(() => undefined).finally(() => reading.delete(key));
        reading.set(key, underway);
        return underway;
      }),
    );
  };

  const withSessionPictures = async (view: Promise<SessionView>): Promise<SessionView> => {
    const session = await view;
    await load([{ kind: "backgrounds", id: session.location?.background }, ...picturesOfTurns(session.turns.slice(-1))]);
    void load(picturesOfTurns(session.turns.slice(0, -1)));
    return session;
  };

  return {
    art,
    withPictures: (api: RoleplayApi): RoleplayApi => ({
      ...api,
      async listWorlds() {
        listed = null;
        const worlds = await api.listWorlds();
        await load(worlds.flatMap(picturesOfWorld));
        return worlds;
      },
      start: (input) => withSessionPictures(api.start(input)),
      open: (sessionId) => withSessionPictures(api.open(sessionId)),
      act: (input) => withSessionPictures(api.act(input)),
      retry: (input) => withSessionPictures(api.retry(input)),
      rewind: (input) => withSessionPictures(api.rewind(input)),
      ...(api.edit ? { edit: (input: PlayerEditInput) => withSessionPictures(api.edit!(input)) } : {}),
    }),
  };
}
