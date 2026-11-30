export interface OmniSandboxConfig {
  secret: string;
  [key: string]: unknown;
}

export function loadConfig(
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
): OmniSandboxConfig;
