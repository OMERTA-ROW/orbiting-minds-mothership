export interface OmniSandboxConfig {
  secret: string;
  [key: string]: unknown;
}

export function loadConfig(
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
): OmniSandboxConfig;

export function sandboxPrivilegeDrop(uid: number, gid: number): string[];
export function sandboxArgv(
  config: { limits: Record<string, number> },
  uid: number,
  gid: number,
  net: "isolated" | "open",
): string[];
