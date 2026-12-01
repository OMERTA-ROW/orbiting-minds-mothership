/** Public interface only. Never use this URL for backend, sandbox or Jackboy requests. */
export const OMNI_INTERFACE_URL = (() => {
  const configured = import.meta.env["VITE_OMNI_INTERFACE_URL"]?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
})();

export const LEGACY_OMNI_CHAT_PATHS = [
  "/beta-omni",
  "/omni-chat",
  "/omni",
  "/omnibridge",
  "/voice",
] as const;

/** OMNI conversations live at its root; legacy local page names have no external equivalent. */
export function omniChatDestination(search = "", hash = "") {
  if (!OMNI_INTERFACE_URL) return null;
  const url = new URL(OMNI_INTERFACE_URL);
  const params = new URLSearchParams(search);
  // Do not transfer local sign-in/delegation credentials to another application's origin.
  for (const key of [...params.keys()]) {
    if (/^(code|token|access_token|refresh_token|id_token|authorization|state)$/i.test(key))
      params.delete(key);
  }
  url.search = params.toString();
  url.hash = hash;
  return url.href;
}

/** Views verified in the separate OMNI app's workspace contract. */
export type OmniWorkloadView = "chat" | "code" | "tasks" | "operations";
export function omniWorkloadDestination(view: OmniWorkloadView, search = "", hash = "") {
  const destination = omniChatDestination(search, hash);
  if (!destination) return null;
  const url = new URL(destination);
  url.searchParams.delete("tab");
  url.searchParams.set("view", view);
  return url.href;
}

/** Mixed routes retain controls; only explicit legacy workload views leave Mothership. */
export function legacyWorkloadView(path: string, search = "", hash = ""): OmniWorkloadView | null {
  const params = new URLSearchParams(search);
  const view = params.get("tab") ?? params.get("view") ?? hash.replace(/^#/, "");
  if (path === "/omni-razul" && ["chat", "conversation"].includes(view)) return "chat";
  if (path !== "/omni-terminal") return null;
  if (["chat", "fusion", "conversation", "rio"].includes(view)) return "chat";
  if (["code", "tasks"].includes(view)) return view as "code" | "tasks";
  if (["terminal", "workspace", "session", "commands"].includes(view)) return "operations";
  return null;
}
