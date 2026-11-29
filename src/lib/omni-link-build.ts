/**
 * Fixed server build label stamped on every OMNI sandbox health-check result and audit row,
 * so a fresh check proves which server code ran (historical rows have no label).
 * Bump when the health-check reply handling changes. Contains no secret or reply content.
 */
export const OMNI_LINK_BUILD = "omni-link-2026-11-29.1";

export const withLinkBuild = (message: string) => `${message} [server ${OMNI_LINK_BUILD}]`;
