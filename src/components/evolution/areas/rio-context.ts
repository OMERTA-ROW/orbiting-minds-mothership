import { RIO_CAPS } from "@/lib/infra-gates";

export type RioContext = { area: string; chips: string[]; prompts: string[]; summary: string };

/** Derives Rio's page context from the address. Text-only; never an action. */
export function rioContextFor(path: string, search: Record<string, unknown> = {}): string {
  return rioPageContext(path, search).summary;
}

export function rioPageContext(path: string, search: Record<string, unknown> = {}): RioContext {
  const parts = path.split("/").filter(Boolean);
  const tab = typeof search["tab"] === "string" ? search["tab"] : "";
  const item = typeof search["item"] === "string" ? search["item"] : "";
  const file = typeof search["path"] === "string" ? search["path"] : "";
  if (parts[0] === "repos") {
    const repo = parts.length >= 3 ? `${parts[1]}/${parts[2]}` : "";
    const chips = [
      "Evolution Repos",
      repo && `Repo ${repo}`,
      tab && `Tab ${tab}`,
      file && `File ${file}`,
      item && tab === "pull-requests" ? `PR #${item}` : item && `Item ${item}`,
    ].filter(Boolean) as string[];
    const prompts =
      tab === "pull-requests"
        ? ["Review this PR", "Summarise the changes", "Suggest a fix (draft only)"]
        : tab === "code"
          ? ["Explain this file", "Find risky code", "Suggest tests"]
          : tab === "commits"
            ? ["Explain this commit", "What changed recently?"]
            : ["Summarise this repository", "Which PRs need attention?"];
    return {
      area: "Evolution Repos",
      chips,
      prompts,
      summary: "Evolution Repos — reviews, code explanations and fix suggestions.",
    };
  }
  if (parts[0] === "sites") {
    const chips = [
      "Evolution Sites",
      parts[1] && parts[1] !== "new" && parts[1] !== "domains" ? "This site" : "",
      tab && `Tab ${tab}`,
      item && "Selected block",
    ].filter(Boolean) as string[];
    return {
      area: "Evolution Sites",
      chips,
      prompts: ["Write copy for this block", "Suggest a page layout", "Write an SEO description"],
      summary: "Evolution Sites — copy and layout suggestions as drafts.",
    };
  }
  if (parts[0] === "servers") {
    const chips = [
      "Evolution Servers",
      parts[1] && parts[1] !== "deploy" && parts[1] !== "billing" ? `Server ${parts[1]}` : "",
      tab && `Tab ${tab}`,
    ].filter(Boolean) as string[];
    return {
      area: "Evolution Servers",
      chips,
      prompts: ["Explain this cost", "Explain this health status", "Which plan size fits?"],
      summary: "Evolution Servers — health and cost explanations only.",
    };
  }
  if (parts[0] === "gpus") {
    const chips = [
      "Evolution GPU Pods",
      parts[1] && parts[1] !== "deploy" && parts[1] !== "billing" ? `Pod ${parts[1]}` : "",
      tab && `Tab ${tab}`,
    ].filter(Boolean) as string[];
    return {
      area: "Evolution GPU Pods",
      chips,
      prompts: ["Explain this cost", "How long until my cap?", "Which GPU fits my job?"],
      summary: "Evolution GPU Pods — cost and usage explanations only.",
    };
  }
  return {
    area: "Mothership",
    chips: ["Mothership"],
    prompts: ["Explain this page"],
    summary: "Mothership — general help on this page.",
  };
}

export const RIO_SETUP_REASON = `Setup required: Rio answers only after the OMNI Claude engine is connected and approved. Caps when connected: $${RIO_CAPS.perCallUsd.toFixed(2)} per call, $${RIO_CAPS.perJobUsd} per job, $${RIO_CAPS.perDayUsd} per day. Rio is text-only and never runs code or infrastructure actions.`;
