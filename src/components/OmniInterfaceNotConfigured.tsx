export function OmniInterfaceNotConfigured({ className }: { className?: string | undefined }) {
  return (
    <span role="status" className={className}>
      OMNI interface not configured
    </span>
  );
}
