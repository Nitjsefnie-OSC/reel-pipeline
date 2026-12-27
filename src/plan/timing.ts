/** Plan timing, kept free of Remotion imports so `node --test` runs it (scripts/plan/plan-film.test.mjs). */
import type { Plan, PlanAspect } from "./types";

export type ShotRange = { id: string; from: number; durationInFrames: number };

const CANVAS: Record<PlanAspect, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

export const canvasFor = (aspect: PlanAspect) => CANVAS[aspect];

export const planFps = (plan: Pick<Plan, "format">): number =>
  plan.format.fps ?? 30;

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
