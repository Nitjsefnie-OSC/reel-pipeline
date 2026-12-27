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
