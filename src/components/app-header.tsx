import { Brand } from "@/components/brand";
import { OfflineBadge } from "@/components/offline-badge";
import Link from "next/link";
import { BookOpenCheck, ChartNoAxesColumn, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AppHeader() {
  return (
    <header className="sticky top-0 z-30 border-b bg-card pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-2 px-4 sm:px-8">
        <Brand />
        <nav aria-label="Nawigacja główna" className="flex items-center gap-0.5 sm:gap-2">
          <OfflineBadge />
          <Button asChild variant="ghost" size="icon" className="text-muted-foreground sm:w-auto sm:px-3">
            <Link href="/study" aria-label="Nauka" title="Nauka"><BookOpenCheck aria-hidden="true" /><span className="hidden sm:inline">Nauka</span></Link>
          </Button>
          <Button asChild variant="ghost" size="icon" className="text-muted-foreground" aria-label="Statystyki" title="Statystyki">
            <Link href="/stats"><ChartNoAxesColumn aria-hidden="true" /></Link>
          </Button>
          <Button asChild variant="ghost" size="icon" aria-label="Ustawienia" title="Ustawienia" className="text-muted-foreground hover:text-foreground">
            <Link href="/settings"><Settings2 aria-hidden="true" /></Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}
