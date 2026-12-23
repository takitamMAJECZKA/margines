import { Skeleton } from "@/components/ui/skeleton";

export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Wczytywanie słownika">
      <div className="border-b border-border/60">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-2 px-4 py-2.5 sm:px-8">
          <Skeleton className="h-9 w-28 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
          <Skeleton className="ml-auto size-9 rounded-full" />
        </div>
      </div>

      <main className="mx-auto w-full max-w-6xl px-4 sm:px-8">
        <section className="pt-9 sm:pt-12">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <Skeleton className="h-3 w-36" />
              <Skeleton className="mt-3 h-11 w-52" />
            </div>
            <Skeleton className="size-10 rounded-full" />
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-[1.8fr_1fr]">
            <Skeleton className="h-48 w-full rounded-lg" />
            <Skeleton className="h-36 w-full rounded-lg" />
          </div>
        </section>

        <div className="mt-10 space-y-7 border-t border-border/70 pt-6">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="flex gap-4">
              <div className="flex-1 space-y-2.5">
                <Skeleton className="h-8 w-40" />
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-full max-w-md" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="size-10 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
