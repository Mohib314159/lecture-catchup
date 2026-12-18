/** Placeholder layout while the plan is being built. Same grid as the real view so nothing jumps. */
function Block({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-sm bg-raised ${className}`} />;
}

export function TodaySkeleton() {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_288px]" aria-busy="true" aria-label="Building today's plan">
      <div className="flex min-w-0 flex-col gap-6">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_256px]">
          <div className="card p-5">
            <Block className="h-3 w-16" />
            <Block className="mt-6 h-3 w-32" />
            <Block className="mt-3 h-7 w-56" />
            <Block className="mt-3 h-3 w-72 max-w-full" />
            <div className="mt-6 flex gap-2">
              <Block className="h-8 w-32" />
              <Block className="h-8 w-28" />
              <Block className="h-8 w-20" />
            </div>
          </div>
          <div className="card p-5">
            <Block className="h-3 w-12" />
            <div className="mt-5 flex items-center gap-4">
              <Block className="h-16 w-16 rounded-full" />
              <div className="space-y-2">
                <Block className="h-5 w-20" />
                <Block className="h-3 w-24" />
              </div>
            </div>
            <Block className="mt-6 h-1 w-full" />
            <Block className="mt-5 h-1 w-full" />
          </div>
        </div>
        <div className="space-y-1.5">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="card flex items-center gap-3 rounded-md px-4 py-3">
              <Block className="h-[18px] w-[18px] rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Block className="h-3 w-40" />
                <Block className="h-2.5 w-24" />
              </div>
              <Block className="h-3 w-10" />
            </div>
          ))}
        </div>
        <p className="text-sm text-ink-3">Building today's plan…</p>
      </div>
      <div className="grid content-start gap-3 md:grid-cols-2 xl:grid-cols-1">
        <div className="card h-48 p-4">
          <Block className="h-3 w-20" />
        </div>
        <div className="card h-40 p-4">
          <Block className="h-3 w-24" />
        </div>
      </div>
    </div>
  );
}
