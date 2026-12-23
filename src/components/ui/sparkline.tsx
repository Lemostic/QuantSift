import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Sparkline — a 20px-tall trend line for metric tiles.
 *
 * Deliberately *not* a chart: no axes, no grid, no tooltip. It answers
 * exactly one question — "which way is this going?" — so the number
 * next to it stays the hero and the line only supplies direction.
 *
 * Rendering is plain SVG so it costs no chart-library dependency and
 * scales with the tile. The path is built from the **last `points`
 * values**, which the caller has already ordered oldest → newest.
 *
 * Colour follows the A-share convention used everywhere else in the
 * app (涨红跌绿): the line is tinted by the change between the first
 * and last value, not by an absolute threshold.
 */
export interface SparklineProps {
  /** Oldest → newest. Fewer than 2 points renders nothing. */
  values: number[];
  /** Rendered width in px. Default 96. */
  width?: number;
  /** Rendered height in px. Default 20. */
  height?: number;
  /**
   * Override the automatic direction colouring. When omitted the
   * colour follows the first→last change.
   */
  tone?: "auto" | "up" | "down" | "flat" | "primary";
  className?: string;
  /** Accessible description; omit to hide the line from AT. */
  label?: string;
}

function toneColor(tone: "auto" | "up" | "down" | "flat" | "primary"): string {
  switch (tone) {
    case "up":
      return "var(--accent-rose)";
    case "down":
      return "var(--accent-emerald)";
    case "flat":
      return "var(--foreground-subtle)";
    case "primary":
      return "var(--primary)";
    case "auto":
    default:
      return "var(--foreground-subtle)";
  }
}

export function Sparkline({
  values,
  width = 96,
  height = 20,
  tone = "auto",
  className,
  label,
}: SparklineProps) {
  const gradientId = useId();
  const points = values.filter((value) => Number.isFinite(value));

  if (points.length < 2) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const resolvedTone =
    tone === "auto" ? (last > first ? "up" : last < first ? "down" : "flat") : tone;
  const color = toneColor(resolvedTone);

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min;
  // A perfectly flat series would divide by zero; give it a unit band
  // so the line renders through the middle instead of collapsing.
  const scale = span === 0 ? 1 : span;

  const step = width / (points.length - 1);
  // Inset by the stroke width so the line never clips at the edges.
  const inset = 1.5;
  const usable = height - inset * 2;

  const coords = points.map((value, index) => {
    const x = index * step;
    const y = inset + (1 - (value - min) / scale) * usable;
    return { x, y };
  });

  const line = coords
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(" ");
  const area = `${line} L${width.toFixed(2)} ${height.toFixed(2)} L0 ${height.toFixed(2)} Z`;

  return (
    <svg
      className={cn("block overflow-visible", className)}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role={label ? "img" : "presentation"}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
