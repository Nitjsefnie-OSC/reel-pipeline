// The diagram blocks' pure parts (src/plan/diagramMath.ts) and their defaults in src/plan/blocks.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calloutLabel,
  clampTo,
  diagramArea,
  numbers,
  staggerStarts,
  strings,
} from "../../src/plan/diagramMath.ts";
import { withDefaults } from "../../src/plan/registry.ts";

const { blocks } = JSON.parse(readFileSync("src/plan/blocks.json", "utf8"));
const diagrams = blocks.filter((b) => b.id.startsWith("diagram."));

test("list params: wrong shapes fall back, long lists are cut", () => {
  assert.deepEqual(strings(["a", "b", "c"], ["x"], 2), ["a", "b"]);
  assert.deepEqual(strings("a", ["x"], 5), ["x"]);
  assert.deepEqual(strings([], ["x"], 5), ["x"]);
  assert.deepEqual(strings(["a", 2], ["x"], 5), ["x"]);
  assert.deepEqual(numbers([1, 2, 3, 4, 5, 6, 7], [0], 6), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(numbers([1, "2"], [0], 6), [0]);
  assert.deepEqual(numbers([1, NaN], [0], 6), [0]);
  assert.equal(clampTo(140, 0, 100), 100);
  assert.equal(clampTo(-3, 0, 100), 0);
  assert.equal(clampTo(NaN, 0, 100), 0);
});

test("the drawing area stays in the safe zone, above the caption, text at least 4% of frame height", () => {
  const a = diagramArea(1080, 1920);
  assert.equal(a.portrait, true);
  assert.ok(a.top >= 240 && a.bottom <= 1920 * 0.62, "clear of the caption");
  assert.ok(a.left >= 80 && a.right <= 1000);
  assert.ok(a.label >= 1920 * 0.04);
  assert.equal(diagramArea(1920, 1080).portrait, false);
});

test("parts appear in order over the first 60% of the shot, at most 0.7 s apart", () => {
  const s = staggerStarts(3, 90, 30);
  assert.deepEqual(s, [6, 22, 38]); // (54 - 6) / 3 = 16 frames apart
  assert.deepEqual(staggerStarts(2, 300, 30), [6, 27]); // capped at 21 frames
  assert.ok(staggerStarts(5, 10, 30).every((f) => f === 6)); // a very short shot: all at once
});

test("the callout label sits on the roomier side, below the point when it is near the top", () => {
  const a = diagramArea(1080, 1920);
  const right = calloutLabel(0.2, 0.5, a, 1080, 1920);
  assert.ok(right.x > 0.2 * 1080 && right.y < 0.5 * 1920);
  const left = calloutLabel(0.8, 0.5, a, 1080, 1920);
  assert.ok(left.x < 0.8 * 1080);
  assert.ok(calloutLabel(0.5, 0.18, a, 1080, 1920).y > 0.18 * 1920);
});

test("diagram defaults: brand greys only, and wrong types in a plan fall back to them", () => {
  assert.ok(diagrams.length >= 2);
  for (const b of diagrams) {
    assert.equal(b.params.ink, "#1C1C1E", b.id);
    assert.equal(b.params.accent, "#8E8E93", b.id);
    const p = withDefaults(b.params, { ink: 5, accent: null });
    assert.deepEqual(p, b.params, b.id);
  }
});
