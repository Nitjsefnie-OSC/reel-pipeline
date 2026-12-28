import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isPlanProject, planRender, timedPlanPath } from "./planbuild.mjs";

test("a folder with plan.json and no storyboard.json is a plan project", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
  assert.equal(isPlanProject(dir), false);
  fs.writeFileSync(path.join(dir, "plan.json"), "{}");
  assert.equal(isPlanProject(dir), true);
  fs.writeFileSync(path.join(dir, "storyboard.json"), "{}");
  assert.equal(isPlanProject(dir), false);
});

test("the timed plan's path is read from plan_timing's last line", () => {
  const out = "note: long\nD:\\p q\\plan.timed.json (7.40 s in durSec shots)\n";
  assert.equal(timedPlanPath(out), "D:\\p q\\plan.timed.json");
  assert.equal(timedPlanPath("cannot time x\n"), null);
});

test("each render gets its own timestamped file and PlanFilm props", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
  const at = new Date("2026-12-28T01:02:03.456Z");
  const r = planRender(dir, "demo", { shots: [] }, at);
  assert.equal(
    r.out,
    path.join(dir, "renders", "demo-2026-12-28T01-02-03-456Z.mp4"),
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(r.props, "utf8")), {
    plan: { shots: [] },
  });
  assert.deepEqual(r.args.slice(-3), ["PlanFilm", r.out, `--props=${r.props}`]);
  assert.notEqual(planRender(dir, "demo", {}, new Date(+at + 1)).out, r.out);
});
