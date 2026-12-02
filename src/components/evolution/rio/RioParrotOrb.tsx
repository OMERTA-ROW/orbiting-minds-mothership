import { omniWorkloadDestination } from "@/lib/omni-interface";

/** Original silver parrot profile: swept-back crest, low brow, hooked beak, tiny teal eye. */
export function RioParrotMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <path
        fill="var(--rio-silver, #c9ccd3)"
        d="M54 10C44 9 36 12 31 17 26 14 18 13 9 15c7 1 13 3 17 7-6 1-10 5-12 10 3-2 7-3 11-3-4 4-6 10-5 17 2 6 7 10 14 11l6-8c-5-1-8-4-8-9 0-6 5-11 12-12 5-1 9 1 12 4 0-7-4-12-10-14 4-4 9-6 8-8Z"
      />
      <path
        fill="var(--rio-silver, #c9ccd3)"
        d="M44 30c6 0 11 4 11 10 0 5-3 9-7 11 1-3 1-6-1-8-2-2-5-2-7-1l-2-7c1-3 3-5 6-5Z"
      />
      <path fill="#111" d="M30 27c4-2 9-2 13 0-4 0-8 1-13 3Z" />
      <circle cx="38" cy="31" r="1.4" fill="#2dd4bf" />
    </svg>
  );
}

/** Small black orb that opens the existing Rio chat entry point (OMNI chat view). */
export function RioParrotOrb({ className = "" }: { className?: string }) {
  const href = omniWorkloadDestination("chat");
  if (!href) return null;
  return (
    <a
      href={href}
      aria-label="Talk to Rio"
      title="Talk to Rio"
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-background shadow-[0_0_14px_rgba(201,204,211,0.18)] transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    >
      <RioParrotMark />
    </a>
  );
}
