"use client";

import { useId } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BookOpen, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Passage } from "@/db/types";
import { listWords } from "@/db/words";
import { booksForWords } from "@/lib/books";

export function PassageFields({
  dictionaryId,
  value,
  onChange,
}: {
  dictionaryId: string;
  value: Passage[];
  onChange: (items: Passage[]) => void;
}) {
  const listId = useId();
  const titles = useLiveQuery(
    async () => booksForWords(await listWords(dictionaryId)).map((book) => book.name),
    [dictionaryId],
  );

  function update(index: number, patch: Partial<Passage>) {
    onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="mb-1 flex items-center gap-2 text-sm font-medium">
        <BookOpen className="size-4" /> Z lektury
      </legend>
      <datalist id={listId}>
        {titles?.map((title) => (
          <option value={title} key={title} />
        ))}
      </datalist>
      {value.map((passage, i) => (
        <div key={i} className="grid min-w-0 gap-3 rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Fragment {i + 1}</span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Usuń fragment ${i + 1}`}
              onClick={() => onChange(value.filter((_, n) => n !== i))}
            >
              <X />
            </Button>
          </div>
          <label className="grid gap-1 text-xs">
            Tytuł książki
            <Input
              required
              maxLength={140}
              list={listId}
              value={passage.title}
              onChange={(e) => update(i, { title: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Strona lub rozdział
            <Input
              maxLength={80}
              value={passage.location}
              placeholder="np. rozdział 2, s. 38"
              onChange={(e) => update(i, { location: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Cytat
            <Textarea
              value={passage.quote}
              maxLength={500}
              rows={3}
              onChange={(e) => update(i, { quote: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Znaczenie w tym fragmencie
            <Input
              maxLength={200}
              value={passage.meaning}
              placeholder="Opcjonalne"
              onChange={(e) => update(i, { meaning: e.target.value })}
            />
          </label>
        </div>
      ))}
      {value.length < 50 && (
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            onChange([...value, { title: "", location: "", quote: "", meaning: "" }])
          }
        >
          <Plus /> Dodaj fragment książki
        </Button>
      )}
    </fieldset>
  );
}
