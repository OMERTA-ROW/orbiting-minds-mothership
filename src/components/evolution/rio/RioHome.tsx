import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccountButton } from "@/components/beta/AccountButton";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";
import { useAccount } from "@/hooks/use-account";
import { evolutionAccessQuery } from "@/lib/evolution-query";
import { RioLogo } from "./RioLogo";
import { RioParrotOrb } from "./RioParrotOrb";
import { rioAccessState } from "./rio-access";
import { RioGithubCard } from "./RioGithubCard";

/** Owner-only information and navigation. Conversations belong to the separate OMNI interface. */
export function RioHome() {
  const { ready, user } = useAccount();
  const access = useQuery({ ...evolutionAccessQuery, enabled: ready && Boolean(user) });
  const state = rioAccessState({
    ready,
    signedIn: Boolean(user),
    checking: access.isPending,
    owner: access.data?.owner,
  });
  if (state !== "allowed") {
    return (
      <div className="rio-theme flex min-h-svh items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <RioLogo className="mx-auto mb-6 h-12 w-12 text-primary" />
          <h1 className="text-xl font-semibold">
            {state === "loading"
              ? "Checking private access..."
              : state === "sign-in"
                ? "Sign in to Rio"
                : "Owner access required"}
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {state === "loading"
              ? "Verifying your Evolution account."
              : "Rio is a private Evolution workspace."}
          </p>
          {state !== "loading" && (
            <Button asChild variant="outline" className="mt-6">
              <Link to={state === "sign-in" ? "/auth" : "/"}>
                {state === "sign-in" ? "Sign in" : "Back to Evolution"}
              </Link>
            </Button>
          )}
          {state === "denied" && access.isError && (
            <Button variant="ghost" className="mt-3" onClick={() => void access.refetch()}>
              Retry access check
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="rio-theme min-h-svh">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <Link to="/" className="text-sm text-muted-foreground">
          Mothership
        </Link>
        <AccountButton />
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-6 py-16">
        <div className="space-y-4">
          <RioLogo className="h-12 w-12 text-primary" />
          <h1 className="text-2xl font-semibold">Rio</h1>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LockKeyhole size={14} /> Private engineering workspace
          </p>
          <p className="text-sm text-muted-foreground">
            This Mothership home provides information and status only. Talk to Rio in OMNI;
            Emergency Stop, approvals, passkeys, API keys and other owner controls stay here.
          </p>
          <div className="flex items-center gap-3">
            <RioParrotOrb />
            <Button asChild>
              <OmniInterfaceLink destination="chat" label="Talk to Rio" />
            </Button>
          </div>
        </div>
        <section className="rounded-xl border border-border p-6" aria-label="Rio connection status">
          <h2 className="font-semibold">Connection status</h2>
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            Rio service status is not connected to this page. An OMNI link does not establish a
            connection or grant permission to execute work.
          </p>
        </section>
        <RioGithubCard />
        <nav className="flex flex-wrap gap-3" aria-label="Rio resources">
          <Button asChild variant="outline">
            <Link to="/repos">
              Repositories <ArrowUpRight />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/projects">
              Projects <ArrowUpRight />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/omni-api-keys">
              API keys &amp; connections <ArrowUpRight />
            </Link>
          </Button>
        </nav>
      </main>
    </div>
  );
}
