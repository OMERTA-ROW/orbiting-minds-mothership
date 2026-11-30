import { PlugZap } from "lucide-react";
import type { ReactNode } from "react";

export function NotConnected({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-gold/30 bg-console-deep/50 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <PlugZap size={16} className="text-gold-light" aria-hidden />
        {title}
        <span className="rounded-full border border-gold/30 px-2 py-0.5 text-[11px] font-medium text-gold-light">
          Not connected
        </span>
      </div>
      <div className="mt-3 text-sm leading-6 text-muted-foreground">{children}</div>
    </div>
  );
}
