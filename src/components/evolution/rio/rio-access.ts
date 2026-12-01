/** Fail closed while the root account subscriber or server owner check is unresolved. */
export function rioAccessState(input: {
  ready: boolean;
  signedIn: boolean;
  checking: boolean;
  owner: boolean | undefined;
}): "loading" | "sign-in" | "denied" | "allowed" {
  if (!input.ready) return "loading";
  if (!input.signedIn) return "sign-in";
  if (input.checking) return "loading";
  return input.owner === true ? "allowed" : "denied";
}
