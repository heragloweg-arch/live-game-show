import { cn } from '../../utils/cn';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-xl bg-white/10',
        className
      )}
    />
  );
}

export function MatchSkeleton() {
  return (
    <div className="flex min-h-screen flex-col gap-4 p-5">
      <div className="flex justify-between">
        <Skeleton className="h-12 w-24" />
        <Skeleton className="h-12 w-24" />
      </div>
      <Skeleton className="mx-auto h-8 w-32" />
      <Skeleton className="h-40 w-full rounded-2xl" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

export function DailySkeleton() {
  return (
    <div className="q-shell min-h-screen px-5 pb-12 pt-6" aria-busy="true" aria-label="جارٍ تحميل تحدي اليوم">
      <div className="mb-5 flex items-center gap-3">
        <Skeleton className="h-10 w-10" />
        <Skeleton className="h-8 w-36" />
        <Skeleton className="mr-auto h-8 w-16 rounded-full" />
      </div>
      <div className="mb-5 grid grid-cols-3 gap-2">
        {[1, 2, 3].map((item) => <Skeleton key={item} className="h-16" />)}
      </div>
      <section className="q-card space-y-4 p-6">
        <Skeleton className="mx-auto h-4 w-24" />
        <Skeleton className="mx-auto h-8 w-4/5" />
        <Skeleton className="mx-auto h-8 w-3/5" />
        <Skeleton className="h-14 w-full rounded-2xl" />
        <div className="grid grid-cols-5 gap-2">
          {[1, 2, 3, 4, 5].map((item) => <Skeleton key={item} className="h-11" />)}
        </div>
      </section>
    </div>
  );
}

export function LeaderboardSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="جارٍ تحميل المتصدرين">
      {[1, 2, 3, 4, 5].map((item) => (
        <div key={item} className="q-card flex items-center gap-4 px-4 py-3">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}
