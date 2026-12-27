/** plan.json as the renderer reads it: the fields of studio_api/schema/plan.v1.json that PlanFilm uses. */
export type PlanAspect = "9:16" | "16:9" | "1:1" | "4:5";

export type PlanLayer = {
  block: string; // a block id, e.g. "legacy.end-card"
  params?: Record<string, unknown>;
  asset?: string;
};

/** One spoken word, in seconds from the start of its shot (studio_api.plan_timing writes them, PR #358). */
export type ShotWord = { text: string; startSec: number; endSec: number };

export type PlanShot = {
  id: string;
  layers: PlanLayer[];
  durSec?: number | null; // exactly one of durSec / durBeats
  durBeats?: number | null;
  say?: string;
  beat?: string;
  sequence?: string;
  transitionIn?: string; // only "cut" so far
  proves?: string;
  audio?: string; // the shot's voice line, a path under public/ (studio_api.plan_timing)
  words?: ShotWord[];
};

export type Plan = {
  schemaVersion?: 1;
  project?: string;
  format: { aspect: PlanAspect; fps?: number };
  music?: { bpm?: number | null; track?: string } | null;
  brand?: string;
  shots: PlanShot[];
};

export type PlanFilmProps = { plan: Plan };
