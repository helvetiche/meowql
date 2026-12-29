/**
 * Loading placeholder that mirrors the hub layout: search + filter controls,
 * then category headers and engine card silhouettes.
 */
export function HubSkeleton() {
  return (
    <div role="status" aria-label="Loading databases" className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <div className="skeleton-shimmer h-10 flex-1 rounded-xl" />
        <div className="skeleton-shimmer h-10 w-44 rounded-xl" />
      </div>
      {[0, 1].map((section) => (
        <section key={section} aria-hidden="true" className="flex flex-col gap-3">
          <div className="flex items-center gap-3 px-0.5">
            <div className="skeleton-shimmer size-10 shrink-0 rounded-[30%] [corner-shape:squircle]" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="skeleton-shimmer h-5 w-36 rounded-md" />
              <div className="skeleton-shimmer h-3.5 w-full max-w-[34rem] rounded-md" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((card) => (
              <SkeletonCard key={card} />
            ))}
          </div>
        </section>
      ))}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <div className="skeleton-shimmer size-11 shrink-0 rounded-[30%] [corner-shape:squircle]" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <div className="skeleton-shimmer h-4 w-28 rounded-md" />
          <div className="skeleton-shimmer h-3 w-24 rounded-md" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="skeleton-shimmer h-3 w-full rounded-md" />
        <div className="skeleton-shimmer h-3 w-3/4 rounded-md" />
      </div>
      <div className="flex gap-1.5">
        <div className="skeleton-shimmer h-5 w-16 rounded-full" />
        <div className="skeleton-shimmer h-5 w-12 rounded-full" />
        <div className="skeleton-shimmer h-5 w-20 rounded-full" />
      </div>
      <div className="skeleton-shimmer h-10 w-full rounded-lg" />
    </div>
  );
}
