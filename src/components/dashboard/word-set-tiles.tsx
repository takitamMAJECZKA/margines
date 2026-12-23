"use client";

import {
  Clock3,
  FolderOpen,
  Layers,
  ListPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WordSet } from "@/db/types";
import {
  isRecentSetId,
  RECENT_SET_ID,
  RECENT_SET_LIMIT,
  RECENT_SET_NAME,
} from "@/lib/study-scope";
import { cn, pluralizePolish } from "@/lib/utils";

interface WordSetTilesProps {
  sets: WordSet[];
  counts: Record<string, number>;
  totalCount: number;
  activeSetId: string | null;
  onSelect: (id: string | null) => void;
  onCreate: () => void;
  onAssign: (set: WordSet) => void;
  onRename: (set: WordSet) => void;
  onDelete: (set: WordSet) => void;
}

function countLabel(count: number): string {
  return `${count} ${pluralizePolish(count, "słowo", "słowa", "słów")}`;
}

export function WordSetTiles({
  sets,
  counts,
  totalCount,
  activeSetId,
  onSelect,
  onCreate,
  onAssign,
  onRename,
  onDelete,
}: WordSetTilesProps) {
  return (
    <div className="grid gap-1">
      <button
        type="button"
        onClick={() => onSelect(null)}
        aria-pressed={activeSetId === null}
        className={cn(
          "flex items-center gap-3 rounded-md border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          activeSetId === null
            ? "border-primary/35 bg-primary/[0.055]"
            : "border-border bg-card hover:border-primary/25 hover:bg-card/80",
        )}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Layers className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">Wszystkie</span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {countLabel(totalCount)}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onSelect(RECENT_SET_ID)}
        aria-pressed={isRecentSetId(activeSetId)}
        className={cn(
          "flex items-center gap-3 rounded-md border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          isRecentSetId(activeSetId)
            ? "border-primary/35 bg-primary/[0.055]"
            : "border-border bg-card hover:border-primary/25 hover:bg-card/80",
        )}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground/75">
          <Clock3 className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">
            {RECENT_SET_NAME}
          </span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {countLabel(Math.min(totalCount, RECENT_SET_LIMIT))} · automatyczna
          </span>
        </span>
      </button>

      {sets.map((set) => (
        <div key={set.id} className="group relative">
          <button
            type="button"
            onClick={() => onSelect(set.id)}
            aria-pressed={activeSetId === set.id}
            className={cn(
              "flex h-full w-full items-center gap-3 rounded-md border px-2.5 py-2 pr-11 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              activeSetId === set.id
                ? "border-primary/35 bg-primary/[0.055]"
                : "border-border bg-card hover:border-primary/25 hover:bg-card/80",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground/75">
              <FolderOpen className="size-[18px]" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{set.name}</span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                {countLabel(counts[set.id] ?? 0)}
              </span>
            </span>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Zarządzaj zestawem ${set.name}`}
                className="absolute top-1/2 right-1.5 size-9 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onSelect(set.id)}>
                <FolderOpen />
                Otwórz zestaw
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onAssign(set)}>
                <ListPlus />
                Przypisz słowa
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onRename(set)}>
                <Pencil />
                Zmień nazwę
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => onDelete(set)}>
                <Trash2 />
                Usuń zestaw
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ))}

      <button
        type="button"
        onClick={onCreate}
        className="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-primary outline-none transition-colors hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus className="size-4" aria-hidden="true" />
        <span className="text-xs font-medium">Nowy zestaw</span>
      </button>
    </div>
  );
}
