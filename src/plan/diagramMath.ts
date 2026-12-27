/** The diagram blocks' pure parts (param checks, layout, reveal timing), free of Remotion so `node --test` runs them. */

/** The strings of a list param, at most `max` (each block's own cap, e.g. 5 steps), or the fallback when it has none. */
export function strings(
  v: unknown,
  fallback: readonly string[],
  max: number,
): string[] {
  const ok = Array.isArray(v)
    ? v.filter((s): s is string => typeof s === "string" && s.trim() !== "")
    : [];
  return (ok.length ? ok : fallback).slice(0, max);
}

/** A list of finite numbers, at most `max`, or the fallback. */
export const numbers = (
  v: unknown,
  fallback: readonly number[],
  max: number,
): number[] =>
  (Array.isArray(v) && v.length && v.every((n) => Number.isFinite(n))
    ? (v as number[])
    : fallback
  ).slice(0, max);

export const clampTo = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/**
 * Where a diagram may draw: inside the Reels/Shorts safe zone and above the karaoke caption (centred at 70% height),
 * with `label`, the smallest text size: 4% of frame height in 9:16 (the plan's readability rule).
 */
export function diagramArea(width: number, height: number) {
  const portrait = height > width;
  return {
    left: width * 0.1,
    right: width * 0.9,
    top: height * (portrait ? 0.15 : 0.12),
    bottom: height * 0.6, // the caption is centred at 70% in every aspect
    label: Math.max(height * 0.04, width * 0.03),
    portrait,
  };
}

/** The frame each of `n` parts starts to appear: evenly over the first 60% of the shot, at most 0.7 s apart. */
export function staggerStarts(
  n: number,
  durationInFrames: number,
  fps: number,
  lead = Math.round(fps * 0.2),
): number[] {
  const gap = Math.min(
    fps * 0.7,
    (durationInFrames * 0.6 - lead) / Math.max(1, n),
  );
  return Array.from({ length: n }, (_, i) =>
    Math.round(lead + Math.max(0, gap) * i),
  );
}

/** The callout's label centre: on the side of the point with more room, above it unless it is near the top. */
export function calloutLabel(
  x: number,
  y: number,
  area: ReturnType<typeof diagramArea>,
  width: number,
  height: number,
) {
  const px = x * width;
  const py = y * height;
  const dx = width * 0.22 * (px > width / 2 ? -1 : 1);
  const dy = height * 0.11 * (py - height * 0.12 < area.top ? 1 : -1);
  return {
    x: clampTo(px + dx, area.left + width * 0.15, area.right - width * 0.15),
    y: clampTo(py + dy, area.top, area.bottom),
  };
}

/** A one-line label's font size: `size` when the text fits, else shrunk to fit, never below `min` of it (CSS then ellipsizes). */
export const fitSize = (
  textWidth: number,
  maxWidth: number,
  size: number,
  min = 0.75,
) =>
  textWidth <= maxWidth
    ? size
    : Math.max(size * min, (size * maxWidth) / textWidth);

/** Gap between `n` boxes along `span`: room for boxes of `box` each, kept between `lo` and `hi`. */
export const boxGap = (
  span: number,
  n: number,
  box: number,
  lo: number,
  hi: number,
) => clampTo((span - n * box) / Math.max(1, n - 1), lo, hi);
