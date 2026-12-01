export interface OmniSandboxConfig {
  secret: string;
  uidBase: number;
  gidBase: number;
  [key: string]: unknown;
}

export function loadConfig(
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
  options?: { gidBase?: number },
): OmniSandboxConfig;

export function sandboxPrivilegeDrop(uid: number, gid: number): string[];
export function sandboxArgv(
  config: { limits: Record<string, number> },
  uid: number,
  gid: number,
  net: "isolated" | "open",
): string[];
