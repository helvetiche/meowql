import { memo, useMemo, type ReactNode } from "react";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { ChartDonutIcon } from "@phosphor-icons/react/dist/csr/ChartDonut";
import { ChartLineIcon } from "@phosphor-icons/react/dist/csr/ChartLine";
import type { Icon } from "@phosphor-icons/react";
import { formatNumber } from "@/lib/format";
import {
  analyzeResultSet,
  formatPeriodLabel,
  sumByDate,
  sumByDimension,
  summarizeMeasure,
  type GroupTotal,
  type TrendPoint,
} from "@/lib/resultData";
import { cn } from "@/lib/utils";
import type { ResultSet } from "@/lib/types";

// Muted tones borrowed from the hub's engine tags so charts sit inside the beige/navy palette.
const SERIES_COLORS = [
  "#14294a",
  "#1c6b45",
  "#4c596e",
  "#85642f",
  "#6f5f96",
  "#3f7370",
  "#9c5d63",
  "#4a6588",
];

/** Auto-visualizes each columnar result set: KPI tiles plus trend, donut and bar breakdowns. */
export function ResultChart({ sets }: { sets: ResultSet[] }) {
  const multiple = sets.length > 1;
  return (
    <div className="flex flex-col gap-5 px-4 py-4">
      {sets.map((set, index) => (
        <section key={index} className="flex flex-col gap-3">
          {multiple && (
            <h3 className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              Result {index + 1}
            </h3>
          )}
          <ChartSet set={set} />
        </section>
      ))}
    </div>
  );
}

const ChartSet = memo(function ChartSet({ set }: { set: ResultSet }) {
  const analysis = useMemo(() => analyzeResultSet(set), [set]);
  const measure = analysis.primaryMeasure;

  if (set.rows.length === 0) {
    return <ChartEmpty message="No rows to visualize." />;
  }
  if (measure === null) {
    return (
      <ChartEmpty message="No numeric columns to chart. Add a numeric column (other than an id) to the query to see a chart." />
    );
  }

  const measureName = analysis.columns[measure]?.name ?? "value";
  const stats = summarizeMeasure(set, measure);
  const dateColumn = analysis.dateColumn;
  const dateName = dateColumn !== null ? analysis.columns[dateColumn]?.name : null;
  const trend = dateColumn !== null ? sumByDate(set, measure, dateColumn) : [];
  const showTrend = trend.length >= 2;
  const breakdowns = analysis.dimensions.slice(0, 2).map((dimension) => ({
    dimension,
    name: analysis.columns[dimension]?.name ?? "group",
    groups: sumByDimension(set, measure, dimension),
  }));

  return (
    <div className="flex flex-col gap-3">
      {set.truncated && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-[11.5px] font-medium text-warning-foreground">
          Charts are computed from the first {formatNumber(set.rows.length)} rows because the
          result was capped.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile accent label={`Total ${measureName}`} value={formatNumber(stats.total)} />
        <StatTile label={`Average ${measureName}`} value={formatNumber(stats.average)} />
        <StatTile label={`Max ${measureName}`} value={formatNumber(stats.max)} />
        <StatTile label="Rows" value={formatNumber(set.row_count || set.rows.length)} />
      </div>

      {showTrend && dateName && (
        <ChartCard icon={ChartLineIcon} title={`${measureName} over time`} hint={dateName}>
          <TrendChart points={trend} label={`${measureName} over time`} />
        </ChartCard>
      )}

      {breakdowns.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {breakdowns.map(({ dimension, name, groups }) => {
            const positive = groups.length > 0 && groups.every((group) => group.value >= 0);
            const hasValue = groups.some((group) => group.value > 0);
            const asDonut = positive && hasValue && groups.length <= 4;
            return (
              <ChartCard
                key={dimension}
                icon={asDonut ? ChartDonutIcon : ChartBarIcon}
                title={`${measureName} by ${name}`}
              >
                {asDonut ? <DonutChart items={groups} /> : <BarBreakdown items={groups} />}
              </ChartCard>
            );
          })}
        </div>
      )}

      {!showTrend && breakdowns.length === 0 && (
        <ChartEmpty
          compact
          message="Add a date column or a category column with 2–8 distinct values to chart a trend or breakdown."
        />
      )}
    </div>
  );
});

function StatTile({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-xl border px-3.5 py-3",
        accent
          ? "border-transparent bg-primary text-primary-foreground shadow-xs"
          : "border-border/60 bg-background/50",
      )}
      title={`${label}: ${value}`}
    >
      <span
        className={cn(
          "truncate text-[10px] font-semibold tracking-[0.08em] uppercase",
          accent ? "text-primary-foreground/60" : "text-muted-foreground",
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          "truncate font-mono text-[17px] leading-none font-bold tabular-nums",
          accent ? "text-primary-foreground" : "text-primary",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function ChartCard({
  icon: IconComponent,
  title,
  hint,
  children,
}: {
  icon: Icon;
  title: string;
  hint?: string | null;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-background/45 p-3.5">
      <header className="flex items-baseline gap-1.5">
        <IconComponent
          size={13}
          weight="bold"
          className="shrink-0 translate-y-0.5 text-muted-foreground"
          aria-hidden="true"
        />
        <h3
          className="min-w-0 flex-1 truncate text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase"
          title={title}
        >
          {title}
        </h3>
        {hint && (
          <span className="shrink-0 font-mono text-[10px] font-medium text-muted-foreground/70">
            {hint}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

function ChartEmpty({ message, compact = false }: { message: string; compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 text-center",
        compact ? "py-2" : "py-10",
      )}
    >
      <span className="grid size-10 place-items-center rounded-[30%] bg-muted text-muted-foreground [corner-shape:squircle]">
        <ChartBarIcon size={19} weight="light" aria-hidden="true" />
      </span>
      <p className="max-w-md text-xs leading-relaxed font-normal text-muted-foreground">
        {message}
      </p>
    </div>
  );
}

function DonutChart({ items }: { items: GroupTotal[] }) {
  const total = items.reduce((sum, item) => sum + Math.max(item.value, 0), 0);
  const view = 116;
  const radius = 43;
  const stroke = 13;
  const circumference = 2 * Math.PI * radius;
  const gap = items.length > 1 ? 2 : 0;
  let offset = 0;

  return (
    <div className="flex items-center gap-4">
      <div className="relative size-[104px] shrink-0">
        <svg viewBox={`0 0 ${view} ${view}`} className="size-full -rotate-90" aria-hidden="true">
          <circle
            cx={view / 2}
            cy={view / 2}
            r={radius}
            fill="none"
            stroke="var(--muted)"
            strokeWidth={stroke}
          />
          {items.map((item, index) => {
            const fraction = total > 0 ? Math.max(item.value, 0) / total : 0;
            const dash = fraction * circumference;
            const circle = (
              <circle
                key={item.label}
                cx={view / 2}
                cy={view / 2}
                r={radius}
                fill="none"
                stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                strokeWidth={stroke}
                strokeDasharray={`${Math.max(dash - gap, 0.01)} ${circumference}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return circle;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
          <span className="font-mono text-[13px] leading-none font-bold text-primary">
            {formatNumber(total, true)}
          </span>
          <span className="text-[8px] font-semibold tracking-wider text-muted-foreground uppercase">
            Total
          </span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
        {items.map((item, index) => {
          const fraction = total > 0 ? Math.max(item.value, 0) / total : 0;
          return (
            <li
              key={item.label}
              className="flex items-center gap-2 text-xs"
              title={`${item.label}: ${formatNumber(item.value)}`}
            >
              <span
                className="size-2 shrink-0 rounded-[3px]"
                style={{ backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length] }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {item.label}
              </span>
              <span className="shrink-0 font-mono text-[11px] font-bold text-foreground/80 tabular-nums">
                {formatNumber(item.value)}
              </span>
              <span className="w-8 shrink-0 text-right font-mono text-[10px] font-bold text-muted-foreground tabular-nums">
                {Math.round(fraction * 100)}%
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BarBreakdown({ items }: { items: GroupTotal[] }) {
  const maxAbs = Math.max(...items.map((item) => Math.abs(item.value)), 0) || 1;
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item, index) => {
        const negative = item.value < 0;
        const width = Math.max((Math.abs(item.value) / maxAbs) * 100, 1.5);
        return (
          <li
            key={item.label}
            className="flex flex-col gap-1"
            title={`${item.label}: ${formatNumber(item.value)}`}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {item.label}
              </span>
              <span className="shrink-0 font-mono text-[11px] font-bold text-muted-foreground tabular-nums">
                {formatNumber(item.value)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${width}%`,
                  backgroundColor: negative
                    ? "var(--destructive)"
                    : SERIES_COLORS[index % SERIES_COLORS.length],
                }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function TrendChart({ points, label }: { points: TrendPoint[]; label: string }) {
  const width = 600;
  const height = 164;
  const pad = { top: 14, right: 28, bottom: 28, left: 46 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const values = points.map((point) => point.value);
  const rawMax = Math.max(...values, 0);
  const rawMin = Math.min(...values, 0);
  const max = rawMax === rawMin ? rawMax + 1 : rawMax;
  const min = rawMin < 0 ? rawMin : 0;
  const span = max - min || 1;
  const x = (index: number) =>
    pad.left + (points.length === 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - ((value - min) / span) * innerH;
  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`)
    .join(" ");
  const baseline = y(min).toFixed(1);
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${baseline} L${x(0).toFixed(1)} ${baseline} Z`;
  const ticks = [...new Set([min, min + span / 2, max])];
  const maxLabels = 6;
  const labelIndexes =
    points.length <= maxLabels
      ? points.map((_, index) => index)
      : [
          ...new Set(
            Array.from({ length: maxLabels }, (_, step) =>
              Math.round((step * (points.length - 1)) / (maxLabels - 1)),
            ),
          ),
        ];
  const showDots = points.length <= 14;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full overflow-visible"
      role="img"
      aria-label={label}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={pad.left}
            x2={width - pad.right}
            y1={y(tick)}
            y2={y(tick)}
            stroke="var(--border)"
            strokeDasharray="3 4"
          />
          <text
            x={pad.left - 8}
            y={y(tick) + 3}
            textAnchor="end"
            className="fill-muted-foreground font-mono text-[10px] font-bold"
          >
            {formatNumber(tick, true)}
          </text>
        </g>
      ))}
      <path d={area} fill="var(--chart-1)" opacity={0.1} />
      <path
        d={line}
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {points.map((point, index) => (
        <g key={point.label}>
          {showDots && (
            <circle
              cx={x(index)}
              cy={y(point.value)}
              r={3}
              fill="var(--card)"
              stroke="var(--chart-1)"
              strokeWidth={2}
            />
          )}
          <circle cx={x(index)} cy={y(point.value)} r={8} fill="transparent">
            <title>{`${formatPeriodLabel(point.label)}: ${formatNumber(point.value)}`}</title>
          </circle>
        </g>
      ))}
      {labelIndexes.map((index) => (
        <text
          key={points[index].label}
          x={x(index)}
          y={height - 6}
          textAnchor="middle"
          className="fill-muted-foreground font-mono text-[10px] font-medium"
        >
          {formatPeriodLabel(points[index].label)}
        </text>
      ))}
    </svg>
  );
}
