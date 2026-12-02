import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Input } from "@/components/ui/input";
import { ChevronDown, Home, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { AccountButton } from "@/components/beta/AccountButton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { productAreas, type ProductAreaId } from "./areas";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";
import { RioButton } from "./RioPanel";

export type AreaMenuItem = { label: string; to: string; icon: LucideIcon; exact?: boolean };

/** Self-contained product frame: own top bar, own left menu, small Evolution switcher. */
export function AreaFrame({
  area,
  menu,
  children,
}: {
  area: ProductAreaId;
  menu: readonly AreaMenuItem[];
  children: ReactNode;
}) {
  const current = productAreas.find((a) => a.id === area);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  if (!current) return null;
  const Icon = current.icon;
  return (
    <div className="owner-console evolution-console-theme min-h-screen text-foreground">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-gold/20 bg-console-sidebar/95 px-4 backdrop-blur-xl">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="gap-2 text-gold-light"
              aria-label="Switch Evolution area"
            >
              <Icon size={16} aria-hidden />
              <span className="font-semibold">{current.label}</span>
              <ChevronDown size={14} aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>Evolution</DropdownMenuLabel>
            {productAreas.map((a) => (
              <DropdownMenuItem key={a.id} asChild>
                <Link to={a.to} className="gap-2">
                  <a.icon size={14} aria-hidden /> {a.label}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild>
              <OmniInterfaceLink className="gap-2" />
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/" className="gap-2">
                <Home size={14} aria-hidden /> Mothership home
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <form
          role="search"
          className="ml-auto hidden max-w-xs flex-1 sm:block"
          onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get("q") ?? "")
              .trim()
              .slice(0, 100);
            void navigate({ to: current.to, search: q ? { q } : {} } as never);
          }}
        >
          <Input
            name="q"
            placeholder={`Search ${current.short}`}
            aria-label={`Search ${current.label}`}
            className="h-8"
          />
        </form>
        <div className="flex items-center gap-2">
          <RioButton />
          <AccountButton />
        </div>
      </header>
      <div className="flex">
        <nav
          aria-label={`${current.label} menu`}
          className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 border-r border-gold/20 bg-console-sidebar/80 p-3 md:block"
        >
          <MenuList menu={menu} path={path} />
        </nav>
        <div className="min-w-0 flex-1 p-4 md:p-6">
          <nav
            aria-label={`${current.label} menu`}
            className="mb-4 flex gap-2 overflow-x-auto md:hidden"
          >
            <MenuList menu={menu} path={path} row />
          </nav>
          {children}
        </div>
      </div>
    </div>
  );
}

function MenuList({
  menu,
  path,
  row,
}: {
  menu: readonly AreaMenuItem[];
  path: string;
  row?: boolean;
}) {
  return (
    <ul className={cn(row ? "flex gap-1" : "space-y-1")}>
      {menu.map((item) => {
        const active = item.exact
          ? path === item.to
          : path === item.to || path.startsWith(`${item.to}/`);
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              className={cn(
                "flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-console-raised hover:text-foreground",
                active && "bg-console-raised text-gold-light",
              )}
            >
              <item.icon size={14} aria-hidden /> {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AreaHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}
