import { z } from "zod";

const repoSchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(/^OMERTA-ROW\/[A-Za-z0-9_.-]+$/i),
  private: z.boolean(),
  default_branch: z.string().min(1).max(255),
});

export type RioGithubInventory =
  | { state: "not_connected" }
  | { state: "unavailable"; message: string }
  | {
      state: "connected";
      repos: { id: number; name: string; private: boolean; defaultBranch: string }[];
      checkedAt: string;
      truncated: boolean;
    };

/** GitHub inventory only. Credentials and raw provider errors never leave this server module. */
export async function listRioGithubRepos(
  token: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<RioGithubInventory> {
  if (!token?.trim()) return { state: "not_connected" };
  const repos = new Map<number, z.infer<typeof repoSchema>>();
  for (let page = 1; page <= 50; page++) {
    try {
      const response = await fetcher(
        `https://api.github.com/orgs/OMERTA-ROW/repos?type=all&per_page=100&page=${page}`,
        {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Evolution-Rio/1.0",
          },
        },
      );
      if (response.status !== 200)
        return {
          state: "unavailable",
          message: `GitHub inventory returned HTTP ${response.status}.`,
        };
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Missing response body");
      let size = 0;
      let raw = "";
      const decoder = new TextDecoder();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 2_000_000) {
          await reader.cancel();
          throw new Error("Response too large");
        }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
      const rows = z.array(repoSchema).max(100).parse(JSON.parse(raw));
      for (const row of rows) repos.set(row.id, row);
      if (rows.length < 100 || page === 50) {
        return {
          state: "connected",
          repos: [...repos.values()]
            .map((r) => ({
              id: r.id,
              name: r.full_name,
              private: r.private,
              defaultBranch: r.default_branch,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          checkedAt: new Date().toISOString(),
          truncated: rows.length === 100,
        };
      }
    } catch {
      return {
        state: "unavailable",
        message: "GitHub inventory could not be verified. No repository list was returned.",
      };
    }
  }
  throw new Error("GitHub inventory pagination failed");
}
