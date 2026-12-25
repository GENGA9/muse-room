// @ts-nocheck
export interface AppSnapshot<Data> {
  revision: number;
  updatedAt: string | null;
  data: Data;
}

export interface AppDataClient {
  read<Data>(): Promise<AppSnapshot<Data>>;
  revision(): Promise<number>;
  write<Data>(revision: number, action: Record<string, unknown>): Promise<AppSnapshot<Data>>;
  route(segments: readonly string[], options?: { method?: "GET" | "HEAD" | "POST"; body?: BodyInit; query?: URLSearchParams }): Promise<Response>;
}

export class AppRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function createAppDataClient(cueUrl: string, id: string): AppDataClient {
  const url = new URL(`apps/${id}`, cueUrl);
  async function request(target: URL, options: RequestInit): Promise<Response> {
    const response = await fetch(target, {
      ...options,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const problem = options.method === "HEAD" ? null : await response.json().catch(() => null);
      throw new AppRequestError(response.status, problem?.error ?? `데이터 요청 실패 (${response.status})`);
    }
    return response;
  }

  return {
    async read<Data>(): Promise<AppSnapshot<Data>> {
      return (await request(url, { method: "GET" })).json();
    },
    async revision() {
      const revision = (await request(url, { method: "HEAD" })).headers.get("X-App-Revision");
      if (revision === null) throw new Error("데이터 버전을 확인할 수 없습니다.");
      return Number(revision);
    },
    async write<Data>(revision: number, action: Record<string, unknown>): Promise<AppSnapshot<Data>> {
      return (await request(url, {
        method: "POST",
        body: JSON.stringify({ ...action, revision }),
        headers: { "Content-Type": "application/json" },
      })).json();
    },
    route(segments, { method = "GET", body, query } = {}) {
      if (!segments.length || segments.some((segment) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(segment))) {
        throw new TypeError("앱 하위 경로가 올바르지 않습니다.");
      }
      const target = new URL(url);
      target.pathname += "/" + segments.join("/");
      if (query) target.search = query.toString();
      return request(target, { method, body });
    },
  };
}
