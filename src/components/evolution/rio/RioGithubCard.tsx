import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { readRioGithubRepos } from "@/lib/rio-github.functions";

export function RioGithubCard() {
  const read = useServerFn(readRioGithubRepos);
  const [connect, setConnect] = useState(false);
  const inventory = useQuery({
    queryKey: ["rio-github-inventory"],
    queryFn: () => read(),
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <section className="rounded-xl border border-border p-6" aria-label="Rio GitHub repositories">
      <h2 className="font-semibold">GitHub repositories</h2>
      {inventory.isPending && <p className="mt-3 text-sm">Reading repository inventory…</p>}
      {inventory.isError && (
        <p role="alert" className="mt-3 text-sm">
          Repository access could not be verified.
        </p>
      )}
      {inventory.data?.state === "not_connected" && (
        <div className="mt-3 text-sm">
          <p>Not connected</p>
          <Button className="mt-3" variant="outline" onClick={() => setConnect(!connect)}>
            Connect
          </Button>
          {connect && (
            <p className="mt-3 text-muted-foreground">
              Add GITHUB_TOKEN to server secrets with access limited to the intended OMERTA-ROW
              repositories. Never paste the token here.
            </p>
          )}
        </div>
      )}
      {inventory.data?.state === "unavailable" && (
        <p role="alert" className="mt-3 text-sm">
          {inventory.data.message}
        </p>
      )}
      {inventory.data?.state === "connected" && (
        <>
          <p className="mt-3 text-sm text-muted-foreground">
            {inventory.data.repos.length} accessible repositories
            {inventory.data.truncated ? " (inventory truncated)" : ""}. Checked{" "}
            {new Date(inventory.data.checkedAt).toLocaleString()}.
          </p>
          <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto text-sm">
            {inventory.data.repos.map((repo) => (
              <li key={repo.id}>
                {repo.name} · {repo.private ? "Private" : "Public"} · {repo.defaultBranch}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 text-sm text-muted-foreground">
        Rio writes and post-merge monitoring are not connected.
      </p>
    </section>
  );
}
