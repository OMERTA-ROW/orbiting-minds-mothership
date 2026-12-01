export function rioContextFor(path: string): string {
  if (path.startsWith("/repos"))
    return "Evolution Repos — reviews, code explanations and fix suggestions.";
  if (path.startsWith("/sites")) return "Evolution Sites — copy and layout suggestions as drafts.";
  if (path.startsWith("/servers")) return "Evolution Servers — health and cost explanations only.";
  if (path.startsWith("/gpus")) return "Evolution GPU Pods — cost and usage explanations only.";
  return "Mothership — general help on this page.";
}
