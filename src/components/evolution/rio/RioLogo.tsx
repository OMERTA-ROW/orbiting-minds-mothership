/** Original provisional Rio phoenix, shared by the workspace and its route favicon. */
export function RioLogo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role="img"
      aria-label="Rio phoenix logo"
    >
      <path
        fill="currentColor"
        d="M32 49 7 12l20 10 5 11 5-11 20-10-25 37Zm-7-14L4 23l11 20 14 12-4-20Zm14 0 21-12-11 20-14 12 4-20ZM28 17l4-8 7 6-6 3-1 9-4-10Z"
      />
    </svg>
  );
}
