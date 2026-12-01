import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Code2,
  Filter,
  Folder,
  GitPullRequest,
  Home,
  LockKeyhole,
  Menu,
  MessageSquare,
  Mic,
  Plus,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AccountButton } from "@/components/beta/AccountButton";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";
import { useAccount } from "@/hooks/use-account";
import { evolutionAccessQuery } from "@/lib/evolution-query";
import { RioLogo } from "./RioLogo";
import { rioAccessState } from "./rio-access";

const navigation = [
  { label: "Pull requests", tab: "pull-requests", icon: GitPullRequest },
  { label: "Issues", tab: "issues", icon: CircleDot },
  { label: "Automations", tab: "actions", icon: Zap },
] as const;
const suggestions = [
  {
    icon: Code2,
    title: "Understand your code",
    detail: "Find the reasoning behind it",
    prompt: "Explain the code I choose from my repository.",
  },
  {
    icon: GitPullRequest,
    title: "Review a change",
    detail: "Take a closer look at a pull request",
    prompt: "Review a pull request I choose for correctness and risk.",
  },
  {
    icon: Sparkles,
    title: "Think through a fix",
    detail: "Start with a clear plan",
    prompt: "Help me plan a fix. Wait for me to provide the issue and context.",
  },
];

/** Local presentation only: no inference, uploads, job dispatch or new auth subscribers. */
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
              ? "Checking private access…"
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
  return <RioWorkspace />;
}

function RioWorkspace() {
  const [draft, setDraft] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [chatsOpen, setChatsOpen] = useState(true);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sessionFilter, setSessionFilter] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  const newDraft = () => {
    setDraft("");
    setSidebarOpen(false);
    composer.current?.focus();
  };
  return (
    <div className="rio-theme flex min-h-svh">
      {sidebarOpen && (
        <Button
          variant="ghost"
          className="fixed inset-0 z-30 h-full w-full rounded-none bg-background/80 md:hidden"
          aria-label="Close Rio navigation overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={`rio-sidebar fixed inset-y-0 left-0 z-40 flex w-[230px] shrink-0 flex-col border-r border-border px-3 py-4 md:sticky md:top-0 md:h-svh ${sidebarOpen ? "flex" : "hidden md:flex"}`}
        aria-label="Rio sidebar"
      >
        <div className="mb-6 flex h-9 items-center gap-2.5 px-2">
          <RioLogo className="h-7 w-7 text-primary" />
          <span className="text-lg font-semibold">Rio</span>
          <span className="ml-1 text-[10px] text-muted-foreground">EVOLUTION</span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto md:hidden"
            aria-label="Close Rio navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <X />
          </Button>
        </div>
        <nav aria-label="Rio navigation" className="space-y-1">
          <Button
            variant="secondary"
            className="mb-2 w-full justify-start gap-3 text-[13px]"
            onClick={newDraft}
          >
            <Plus /> New
          </Button>
          {navigation.map(({ label, tab, icon: Icon }) => (
            <Button
              key={tab}
              asChild
              variant="ghost"
              className="w-full justify-start gap-3 text-[13px] font-normal text-muted-foreground"
            >
              <Link to="/repos/$tab" params={{ tab }}>
                <Icon />
                {label}
              </Link>
            </Button>
          ))}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="w-full justify-start gap-3 text-[13px] font-normal text-muted-foreground"
              >
                <SlidersHorizontal />
                Customize
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="rio-theme min-h-0 w-72 p-4">
              <h2 className="text-sm font-semibold">Rio connections</h2>
              <dl className="my-4 space-y-3 text-xs">
                <div className="flex justify-between">
                  <dt>Chat & history</dt>
                  <dd className="text-muted-foreground">Not connected</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Voice</dt>
                  <dd className="text-muted-foreground">Not connected</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Execution environment</dt>
                  <dd className="text-muted-foreground">Not connected</dd>
                </div>
              </dl>
              <Button asChild variant="outline" size="sm" className="w-full">
                <Link to="/omni-api-keys">
                  API keys & connections
                  <ArrowUpRight />
                </Link>
              </Button>
            </PopoverContent>
          </Popover>
        </nav>
        <div className="mt-7 flex items-center justify-between px-2 text-xs text-muted-foreground">
          <Button asChild variant="ghost" size="sm" className="-ml-3 gap-2 font-normal">
            <Link to="/projects">
              <Folder />
              Projects
            </Link>
          </Button>
          <Button asChild variant="ghost" size="icon-sm" title="Manage Evolution projects">
            <Link to="/projects" aria-label="Manage projects">
              <Plus />
            </Link>
          </Button>
        </div>
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="mt-1 justify-start gap-2 pl-8 font-normal text-muted-foreground"
        >
          <Link to="/repos">
            Repositories
            <ArrowUpRight className="ml-auto" />
          </Link>
        </Button>
        <div className="mt-7 flex items-center justify-between px-2 text-xs text-muted-foreground">
          <span>Sessions</span>
          <div className="flex">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Filter sessions"
              title="Filter sessions"
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen(!filterOpen)}
            >
              <Filter />
            </Button>
            <span title="A connected Rio session service is required">
              <Button variant="ghost" size="icon-sm" disabled aria-label="New session unavailable">
                <Plus />
              </Button>
            </span>
          </div>
        </div>
        {filterOpen && (
          <input
            aria-label="Session filter"
            placeholder="Filter sessions…"
            value={sessionFilter}
            onChange={(event) => setSessionFilter(event.target.value)}
            className="my-2 w-full rounded-md border border-input bg-background px-2 py-2 text-xs outline-none"
          />
        )}
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 justify-start gap-2 text-xs font-normal"
          aria-expanded={chatsOpen}
          onClick={() => setChatsOpen(!chatsOpen)}
        >
          {chatsOpen ? <ChevronDown /> : <ChevronRight />}
          <MessageSquare />
          Chats
        </Button>
        {chatsOpen && (
          <div className="ml-5 mt-1 border-l border-border px-4 py-3 text-xs leading-6 text-muted-foreground">
            {sessionFilter ? "No connected sessions to search." : "No connected sessions"}
          </div>
        )}
        <div className="mt-auto space-y-2 border-t border-border pt-3">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="w-full justify-start font-normal text-muted-foreground"
          >
            <Link to="/">
              <Home />
              Mothership
            </Link>
          </Button>
          <div className="flex items-center justify-between px-1">
            <AccountButton />
            <Button asChild variant="ghost" size="icon-sm" title="Account settings">
              <Link to="/account-security" aria-label="Account settings">
                <Settings2 />
              </Link>
            </Button>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 px-5 text-xs md:px-8">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Button
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              aria-label="Open Rio navigation"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu />
            </Button>
            <Link to="/" className="hover:text-foreground">
              Evolution
            </Link>
            <span>/</span>
            <span className="text-foreground">Rio</span>
          </div>
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <LockKeyhole size={12} />
            Private workspace
          </span>
        </header>
        <main className="rio-home-enter flex min-w-0 flex-1 flex-col items-center px-5 pb-12 pt-[15svh] md:px-10 md:pt-[21svh]">
          <div className="w-full max-w-[780px]">
            <RioLogo className="mx-auto mb-5 h-12 w-12 text-primary" />
            <h1 className="mb-8 text-center text-2xl font-medium">Where should we begin?</h1>
            <div className="rio-composer rounded-2xl border border-input bg-card p-3 md:p-4">
              <textarea
                ref={composer}
                aria-label="Rio prompt draft"
                placeholder="Ask Rio anything, or describe what you’re working on…"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={8000}
                className="h-24 w-full resize-none bg-transparent p-2 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <ConnectionControl
                    icon={<Plus />}
                    label="Attach context"
                    title="Attachments not connected"
                    description="No authorized Rio attachment service is configured."
                    iconOnly
                  />
                  <ConnectionControl
                    icon={<MessageSquare />}
                    label="Ask"
                    title="Interaction mode"
                    description="Rio modes require an authorized chat connection."
                  />
                  <ConnectionControl
                    label="Model"
                    title="No model connected"
                    description="Rio has no authorized model or owner-confirmed pricing configured."
                  />
                </div>
                <div className="flex items-center gap-1">
                  <span title="Voice service not connected">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled
                      aria-label="Microphone unavailable"
                    >
                      <Mic />
                    </Button>
                  </span>
                  <span title="Rio chat service not connected">
                    <Button
                      size="icon-sm"
                      disabled
                      aria-label="Send unavailable — Rio not connected"
                      className="rounded-full"
                    >
                      <ArrowUp />
                    </Button>
                  </span>
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-2 px-2">
                <MessageSquare size={14} />
                Chat
              </span>
              <ConnectionControl
                icon={<Terminal />}
                label="Environment"
                title="Execution environment not connected"
                description="No Rio execution route is configured. Existing owner controls and approval gates remain in Mothership."
              />
            </div>
            <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {suggestions.map(({ icon: Icon, title, detail, prompt }) => (
                <Button
                  variant="ghost"
                  key={title}
                  className="h-auto min-h-24 items-start justify-start gap-3 whitespace-normal rounded-lg border border-border p-4 text-left font-normal"
                  onClick={() => {
                    setDraft(prompt);
                    composer.current?.focus();
                  }}
                >
                  <Icon className="mt-0.5 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">{title}</span>
                    <span className="mt-2 block text-[11px] leading-5 text-muted-foreground">
                      {detail}
                    </span>
                  </span>
                </Button>
              ))}
            </div>
            <div className="mt-7 text-center text-xs leading-6 text-muted-foreground" role="status">
              <p>Rio is not connected. Chat and history need an authorized Rio service.</p>
              <div className="mt-2 flex flex-wrap justify-center gap-3">
                <Button asChild variant="link" size="sm" className="h-7 text-xs">
                  <Link to="/omni-api-keys">
                    Connections
                    <ArrowUpRight />
                  </Link>
                </Button>
                <Button asChild variant="link" size="sm" className="h-7 text-xs">
                  <OmniInterfaceLink destination="chat" label="Open in OMNI" />
                </Button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function ConnectionControl({
  icon,
  label,
  title,
  description,
  iconOnly = false,
}: {
  icon?: React.ReactNode;
  label: string;
  title: string;
  description: string;
  iconOnly?: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={iconOnly ? "icon-sm" : "sm"}
          className="gap-1.5 text-xs font-normal text-muted-foreground"
          aria-label={iconOnly ? label : undefined}
        >
          {icon}
          {!iconOnly && (
            <>
              {label}
              <ChevronDown size={12} />
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="rio-theme min-h-0 max-w-[calc(100vw-2rem)] p-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">{description}</p>
        <Button asChild variant="outline" size="sm" className="mt-3">
          <Link to="/omni-api-keys">
            Connections
            <ArrowUpRight />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}
