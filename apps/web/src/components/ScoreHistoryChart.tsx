"use client";

import { useEffect, useRef, useState } from "react";

// Score over time for one page: a single line, 0 to 100.
//
// Design choices (from the project's chart guidelines):
// - one series, so no legend: the heading says what is plotted;
// - thin 2px line, 8px markers with a ring in the background colour;
// - light grid at 0, 50 and 100 only; the latest score labelled directly;
// - hover anywhere: a vertical line snaps to the nearest scan and a tooltip
//   shows its score and date;
// - screen readers get a one-sentence summary here, and the full data in the
//   history table below the chart (which keyboard users can read too).

export interface ChartPoint {
  scanId: string;
  date: string; // ISO; plain strings travel safely from server to browser
  score: number;
}

const HEIGHT = 220;
const PAD = { top: 16, right: 44, bottom: 30, left: 36 };
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const shortTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function ScoreHistoryChart({ points, summary }: { points: ChartPoint[]; summary: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  // Draw at the real width on screen (1 SVG unit = 1 CSS pixel), so text stays
  // readable on phones instead of the whole chart, text included, being shrunk.
  const [WIDTH, setWidth] = useState(640);
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.round(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const PLOT_W = WIDTH - PAD.left - PAD.right;

  // Oldest on the left; each point keeps its time as a number for the x axis.
  const sorted = [...points]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => ({ ...p, time: new Date(p.date).getTime() }));
  const first = sorted[0];
  const latest = sorted.at(-1);
  // The page only renders the chart when there is history, but checking here
  // lets TypeScript prove first/latest exist below (no "!" needed).
  if (!first || !latest) return null;
  const minT = first.time;
  const maxT = latest.time;
  const x = (time: number) => PAD.left + (maxT === minT ? PLOT_W / 2 : ((time - minT) / (maxT - minT)) * PLOT_W);
  const y = (score: number) => PAD.top + (1 - score / 100) * PLOT_H;

  // Less than a day of history: label the axis with times, not the same date twice.
  const sameDay = maxT - minT < 24 * 60 * 60 * 1000;
  const axisLabel = (iso: string) => (sameDay ? `${shortTime.format(new Date(iso))} UTC` : shortDate.format(new Date(iso)));

  const path = sorted.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.time).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const hasRange = sorted.length > 1;

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    let nearest = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    sorted.forEach((p, i) => {
      const distance = Math.abs(x(p.time) - svgX);
      if (distance < nearestDistance) {
        nearest = i;
        nearestDistance = distance;
      }
    });
    setHovered(nearest);
  }

  const active = hovered === null ? undefined : sorted[hovered];
  const tooltipX = active ? x(active.time) : 0;
  const tooltipTop = active ? (y(active.score) / HEIGHT) * 100 : 0;
  // Keep the tooltip inside the card: centred on the point, or pinned to the
  // nearer edge when the point is close to one.
  const tooltipAlign = tooltipX < 120 ? "start" : tooltipX > WIDTH - 120 ? "end" : "center";

  return (
    <div className="chart card" ref={containerRef}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={summary}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHovered(null)}
      >
        {/* Grid and y-axis labels: recessive, so the line stands out. */}
        {[0, 50, 100].map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={PAD.left + PLOT_W} y1={y(tick)} y2={y(tick)} stroke="var(--grid)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={12} fill="var(--text-secondary)">
              {tick}
            </text>
          </g>
        ))}
        {/* First and last dates on the x axis. */}
        <text x={x(first.time)} y={HEIGHT - 8} textAnchor={hasRange ? "start" : "middle"} fontSize={12} fill="var(--text-secondary)">
          {axisLabel(first.date)}
        </text>
        {hasRange && (
          <text x={x(latest.time)} y={HEIGHT - 8} textAnchor="end" fontSize={12} fill="var(--text-secondary)">
            {axisLabel(latest.date)}
          </text>
        )}

        {active && (
          <line x1={tooltipX} x2={tooltipX} y1={PAD.top} y2={PAD.top + PLOT_H} stroke="var(--text-secondary)" strokeWidth={1} />
        )}

        <path d={path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {sorted.map((p, i) => (
          <circle
            key={p.scanId}
            cx={x(p.time)}
            cy={y(p.score)}
            r={hovered === i ? 6 : 4}
            fill="var(--series-1)"
            stroke="var(--surface-1)"
            strokeWidth={2}
          />
        ))}

        {/* Direct label on the latest point only. */}
        <text x={x(latest.time) + 10} y={y(latest.score)} dy="0.32em" fontSize={13} fontWeight={700} fill="var(--text-primary)">
          {latest.score}
        </text>
      </svg>

      {active && (
        <div
          className="chart-tooltip"
          data-align={tooltipAlign}
          style={{ left: `${(tooltipX / WIDTH) * 100}%`, top: `${tooltipTop}%` }}
          aria-hidden="true"
        >
          <strong>{active.score}</strong>/100 · {longDate.format(new Date(active.date))} UTC
        </div>
      )}
    </div>
  );
}
