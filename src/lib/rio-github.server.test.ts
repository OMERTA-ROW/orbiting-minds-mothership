import { describe, expect, it, vi } from "vitest";
import { listRioGithubRepos } from "./rio-github.server";

const repo = (id: number) => ({
  id,
  full_name: `OMERTA-ROW/repo-${id}`,
  private: true,
  default_branch: "main",
  extra: "not returned",
});

describe("Rio GitHub inventory", () => {
  it("does not call GitHub when the server token is missing", async () => {
    const fetcher = vi.fn();
    expect(await listRioGithubRepos(undefined, fetcher)).toEqual({ state: "not_connected" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses fixed GitHub GETs, follows pages, and returns only safe metadata", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toMatch(/^https:\/\/api\.github\.com\/orgs\/OMERTA-ROW\/repos\?/);
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-token");
      const page = new URL(String(url)).searchParams.get("page");
      return Response.json(
        page === "1" ? Array.from({ length: 100 }, (_, i) => repo(i + 1)) : [repo(101)],
      );
    });
    const result = await listRioGithubRepos("fixture-token", fetcher);
    expect(result.state).toBe("connected");
    if (result.state !== "connected") throw new Error("Missing inventory");
    expect(result.repos).toHaveLength(101);
    expect(result.truncated).toBe(false);
    expect(JSON.stringify(result)).not.toContain("fixture-token");
    expect(JSON.stringify(result)).not.toContain("not returned");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("fails closed on provider errors or out-of-organization records", async () => {
    for (const response of [
      new Response("fixture-token", { status: 403 }),
      Response.json([{ ...repo(1), full_name: "OTHER/repo" }]),
    ]) {
      const result = await listRioGithubRepos("fixture-token", async () => response);
      expect(result.state).toBe("unavailable");
      expect(JSON.stringify(result)).not.toContain("fixture-token");
    }
  });
});
