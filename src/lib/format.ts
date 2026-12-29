export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  const formatted = value.toFixed(exponent === 0 ? 0 : decimals).replace(/\.0+$/, "");
  return `${formatted} ${units[exponent]}`;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

const DECIMAL_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const COMPACT_FORMAT = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Formats stat values and chart labels, e.g. 1234.5 -> "1,234.5" or "1.2K". */
export function formatNumber(value: number, compact = false): string {
  if (!Number.isFinite(value)) return "—";
  return compact ? COMPACT_FORMAT.format(value) : DECIMAL_FORMAT.format(value);
}
