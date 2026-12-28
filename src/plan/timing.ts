/** Plan timing, kept free of Remotion imports (theme.ts has none either) so `node --test` runs it (scripts/plan/plan-film.test.mjs). */
import {
  REEL_FPS,
  REEL_HEIGHT,
  REEL_WIDTH,
  WIDESCREEN_HEIGHT,
  WIDESCREEN_WIDTH,
} from "../theme.ts";
import type { Plan, PlanAspect } from "./types";

export type ShotRange = { id: string; from: number; durationInFrames: number };

const CANVAS: Record<PlanAspect, { width: number; height: number }> = {
  "9:16": { width: REEL_WIDTH, height: REEL_HEIGHT },
  "16:9": { width: WIDESCREEN_WIDTH, height: WIDESCREEN_HEIGHT },
  "1:1": { width: REEL_WIDTH, height: REEL_WIDTH },
  "4:5": { width: REEL_WIDTH, height: (REEL_WIDTH * 5) / 4 },
};

export const canvasFor = (aspect: PlanAspect) => CANVAS[aspect];

export const planFps = (plan: Pick<Plan, "format">): number =>
  plan.format.fps ?? REEL_FPS;

/** Each shot's frame range, back to back (cuts only), and the film's length (at least 1 frame). */
export function planTiming(plan: Pick<Plan, "format" | "music" | "shots">): {
  shots: ShotRange[];
  durationInFrames: number;
} {
  const fps = planFps(plan);
  let from = 0;
  const shots = plan.shots.map((shot) => {
    let sec = shot.durSec ?? undefined; // null counts as missing, as in studio_api
    if (sec === undefined && shot.durBeats != null) {
      const bpm = plan.music?.bpm;
      if (!bpm) throw new Error(`shot ${shot.id}: durBeats needs music.bpm`);
      sec = (shot.durBeats * 60) / bpm;
    }
    if (sec === undefined)
      throw new Error(`shot ${shot.id}: needs durSec or durBeats`);
    const durationInFrames = Math.max(1, Math.round(sec * fps));
    const range = { id: shot.id, from, durationInFrames };
    from += durationInFrames;
    return range;
  });
  return { shots, durationInFrames: Math.max(1, from) };
}

export type VoiceCue = ShotRange & { src: string };

/** Each spoken shot's voice file (shot.audio, a path under public/ from `studio_api.plan_timing`), starting with its shot. */
export function voiceCues(
  plan: Pick<Plan, "format" | "music" | "shots">,
): VoiceCue[] {
  const { shots } = planTiming(plan);
  return plan.shots.flatMap((shot, i) => {
    if (!shot.audio) return [];
    return [
      { ...shots[i], src: publicPath(`shot ${shot.id}: audio`, shot.audio) },
    ];
  });
}

/** plan.music.track (a path under public/, e.g. library/music/launch-120bpm.wav), or null for no music. */
export const musicTrack = (plan: Pick<Plan, "music">): string | null =>
  plan.music?.track ? publicPath("music.track", plan.music.track) : null;

// staticFile() takes paths under public/; a URL, drive or absolute path would fail late, at render.
function publicPath(what: string, path: string): string {
  if (/^[a-z]+:|^[\\/]/i.test(path))
    throw new Error(`${what} must be a path under public/`);
  return path;
}
