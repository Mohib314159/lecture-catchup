/** Placeholder layout while the plan is being built. Same shape as the real view so nothing jumps. */
function Block({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-sm bg-raised ${className}`} />;
}

export function TodaySkeleton() {
  return (
    <div className="flex min-w-0 flex-col" aria-busy="true" aria-label="Building today's plan">
      <Block className="h-3.5 w-40" />
      <Block className="mt-5 h-8 w-72 max-w-full" />
      <Block className="mt-4 h-3.5 w-80 max-w-full" />
      <div className="mt-8 flex gap-3">
        <Block className="h-12 w-48 rounded-lg" />
        <Block className="h-12 w-28 rounded-lg" />
      </div>
      <div className="mt-14 flex items-center justify-between">
        <Block className="h-4 w-16" />
        <Block className="h-3 w-40" />
      </div>
      <Block className="mt-4 h-[3px] w-full" />
      <div className="mt-6 space-y-1">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex h-[60px] items-center gap-3.5 px-0">
            <Block className="h-5 w-5 rounded-full" />
            <div className="flex-1 space-y-2">
              <Block className="h-3.5 w-40" />
              <Block className="h-3 w-24" />
            </div>
            <Block className="h-3 w-10" />
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm text-ink-3">Building today's plan…</p>
    </div>
  );
}
