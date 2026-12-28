// caption.karaoke's pure parts (src/plan/karaoke.ts): word timing, line and page chunking, the lit word, RTL and fonts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { FONT_FACES } from "../../src/fontManifest.ts";
import {
  activeWord,
  chunkPages,
  isRtl,
  pageAt,
  scriptFont,
  timedWords,
  uncoveredChars,
} from "../../src/plan/karaoke.ts";

const texts = (page) => page.lines.map((l) => l.map((w) => w.text).join(" "));

test("word timings from the plan become frames; empty words are dropped", () => {
  const w = timedWords(
    "ignored",
    [
      { text: "Hello", startSec: 0.1, endSec: 0.4 },
      { text: " ", startSec: 0.4, endSec: 0.5 },
      { text: "world", startSec: 0.5, endSec: 0.5 },
    ],
    30,
    90,
  );
  assert.deepEqual(w, [
    { text: "Hello", start: 3, end: 12 },
    { text: "world", start: 15, end: 16 }, // never zero frames long
  ]);
});

test("without timings the say's words share the shot evenly, ending before the cut", () => {
  const w = timedWords("one two three", undefined, 30, 99); // 99 frames minus a 0.3 s tail
  assert.deepEqual(
    w.map((x) => x.start + "-" + x.end),
    ["0-30", "30-60", "60-90"],
  );
});

test("lines hold perLine words, pages two lines; sentence ends close a page, commas a line", () => {
  const words = timedWords(
    "This is fast, simple and very safe to use. Try it today",
    undefined,
    30,
    300,
  );
  const pages = chunkPages(words, 4, 2, 300);
  assert.deepEqual(pages.map(texts), [
    ["This is fast,", "simple and very safe"],
    ["to use."],
    ["Try it today"],
  ]);
  assert.equal(pages[0].from, 0);
  assert.equal(pages[0].to, pages[1].from);
  assert.equal(pages.at(-1).to, 300);
});

test("Dr., U.S. and ... don't end a page; a quote after a stop does; Urdu ۔ and ، work like . and ,", () => {
  const w = timedWords(
    "Dr. J. Smith of Acme Inc. met U.S. officials. Wait... what?! “Stop.” ایک، دو تین۔ چار",
    undefined,
    30,
    300,
  );
  assert.deepEqual(chunkPages(w, 4, 2, 300).map(texts), [
    ["Dr. J. Smith of", "Acme Inc. met U.S."],
    ["officials."],
    ["Wait...", "what?!"],
    ["“Stop.”"],
    ["ایک،", "دو تین۔"],
    ["چار"],
  ]);
});

test("the lit word is the last one started, and stays lit through a pause", () => {
  const words = [
    { text: "a", start: 0, end: 5 },
    { text: "b", start: 10, end: 15 },
  ];
  assert.equal(activeWord(words, 0).text, "a");
  assert.equal(activeWord(words, 7).text, "a");
  assert.equal(activeWord(words, 10).text, "b");
  assert.equal(activeWord([{ text: "a", start: 4, end: 9 }], 2), null);
  const pages = chunkPages(words, 1, 1, 30);
  assert.equal(pageAt(pages, 12), pages[1]);
  assert.equal(pageAt(pages, 99), pages[1]);
  assert.equal(pageAt([], 0), null);
});

test("RTL and script fonts: most letters decide; Urdu letters pick Nastaliq, other Arabic Naskh", () => {
  assert.equal(isRtl("Acme ایک آسان ایپ ہے"), true); // most letters decide
  assert.equal(isRtl("«۲» هذا سهل"), true); // punctuation and digits are skipped
  assert.equal(isRtl("שלום"), false); // no Hebrew font vendored yet
  assert.equal(isRtl("Get Acme ایک"), false);
  assert.equal(scriptFont("یہ بہت آسان ہے"), "Noto Nastaliq Urdu");
  assert.equal(scriptFont("هذا سهل جدا"), "Noto Naskh Arabic");
  assert.equal(scriptFont("Fast and safe"), null);
});

test("a character no vendored face covers is reported, so the render fails instead of drawing tofu", () => {
  assert.deepEqual(uncoveredChars("Fast — safe", ["Inter"], FONT_FACES), []);
  assert.deepEqual(
    uncoveredChars(
      "یہ بہت آسان ہے۔",
      ["Inter", "Noto Nastaliq Urdu"],
      FONT_FACES,
    ),
    [],
  );
  assert.deepEqual(uncoveredChars("یہ", ["Inter"], FONT_FACES), ["ی", "ہ"]);
  assert.deepEqual(uncoveredChars("Hi 🚀", ["Inter"], FONT_FACES), ["🚀"]);
  assert.equal(uncoveredChars("Hi", ["Arial"], FONT_FACES).length, 2); // not vendored
});

test("every face in src/fontManifest.ts has its file under public/", () => {
  for (const f of FONT_FACES) assert.ok(existsSync(`public/${f.file}`), f.file);
});
