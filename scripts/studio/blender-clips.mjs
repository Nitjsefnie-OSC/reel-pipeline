/**
 * Plan the product-assemble scenes' Blender clips (pipeline/blender/parts_assemble.py): the frame range,
 * the canvas size, and a cache key over the model, words, axis, timing, canvas, quality and pipeline
 * scripts, so a clip renders once and its numbered PNG frames are reused while those stay the same.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./project.mjs";

const FPS = 30; // src/theme.ts REEL_FPS
const CACHE_VERSION = 1;
const BACKGROUND = "#F4F4F5";
const INK = "#0B0D12";
const MIN_SECONDS = 4; // parts_assemble.py needs at least 4 seconds
const PIPELINE_FILES = ["parts_assemble.py", "kit3d.py", "assemble_plan.py"];

/** Render scale (percent of the canvas) and Cycles samples per build quality: make --draft / --quick render smaller. */
export const CLIP_QUALITY = {
  full: { scale: 100, samples: 96 },
  draft: { scale: 50, samples: 32 },
  quick: { scale: 25, samples: 16 },
};

/** The canvas size, matching getCanvasDimensions() in src/theme.ts: only "16:9" is landscape, no aspect is portrait. */
export const clipSize = (aspect) =>
  aspect === "16:9" ? "1920x1080" : "1080x1920";

/** The frame range covering a resolved scene length, with parts_assemble.py's 4-second floor. */
export function clipFrames(seconds, fps = FPS) {
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new Error(
      "product-assemble scene has no resolved seconds (run the voice step first).",
    );
  const count = Math.max(
    Math.ceil(MIN_SECONDS * fps),
    Math.ceil(seconds * fps - 1e-6), // 8.3 * 30 = 249.00000000000003
  );
  return {
    fps,
    first: 0,
    last: count - 1,
    seconds: count / fps,
  };
}

/** The model file under public/ (never a path outside it). */
export function clipModelPath(src, root = ROOT) {
  if (typeof src !== "string" || !/\.glb$/i.test(src))
    throw new Error(
      `product-assemble 'src' must be a .glb under public/, got ${JSON.stringify(src)}.`,
    );
  const publicDir = path.resolve(root, "public");
  const file = path.resolve(publicDir, src.replace(/^\/+/, ""));
  if (!file.startsWith(publicDir + path.sep))
    throw new Error(
      `product-assemble model public/${src} must stay under public/.`,
    );
  if (!fs.existsSync(file) || !fs.statSync(file).isFile())
    throw new Error(`product-assemble model public/${src} does not exist.`);
  return file;
}

function clipWords(words) {
  if (words === undefined) return [];
  // the same limit parts_assemble.py checks, so a bad scene fails before any setup work
  if (
    !Array.isArray(words) ||
    words.length > 2 ||
    words.some((w) => typeof w !== "string")
  )
    throw new Error(
      `product-assemble 'words' must be up to 2 lines of text, got ${JSON.stringify(words)}.`,
    );
  return words;
}

function clipAxis(axis = "y") {
  if (!["x", "y", "z"].includes(axis))
    throw new Error(
      `product-assemble 'axis' must be x, y or z, got ${JSON.stringify(axis)}.`,
    );
  return axis;
}

const clipProps = (scene, frames) => ({
  model: "model.glb",
  words: clipWords(scene.words),
  background: BACKGROUND,
  ink: INK,
  axis: clipAxis(scene.axis),
  seconds: frames.seconds,
});

/** Deterministic key: same model, words, axis, timing, canvas and pipeline scripts → same folder. */
export function clipHash({
  root = ROOT,
  props,
  modelPath,
  size,
  frames,
  quality,
}) {
  const hash = crypto.createHash("sha256");
  hash.update(
    JSON.stringify({
      version: CACHE_VERSION,
      props,
      size,
      quality,
      fps: frames.fps,
      first: frames.first,
      last: frames.last,
    }),
  );
  const files = [
    modelPath,
    ...PIPELINE_FILES.map((f) => path.join(root, "pipeline", "blender", f)),
  ];
  for (const file of files) {
    hash.update("\0");
    hash.update(path.relative(root, file).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(fs.readFileSync(file));
  }
  return hash.digest("hex").slice(0, 16);
}

/** Where a scene's clip lives and what it will render, without touching disk or Blender. */
export function planBlenderClip(scene, { root = ROOT, aspect, quality } = {}) {
  if (scene?.type !== "product-assemble")
    throw new Error(`not a product-assemble scene: ${scene?.type}`);
  const frames = clipFrames(scene.seconds);
  const modelPath = clipModelPath(scene.src, root);
  const size = clipSize(aspect);
  const props = clipProps(scene, frames);
  const q = quality ?? "full";
  const render = Object.hasOwn(CLIP_QUALITY, q) ? CLIP_QUALITY[q] : undefined;
  if (!render)
    throw new Error(`unknown clip quality: ${JSON.stringify(quality)}`);
  const hash = clipHash({
    root,
    props,
    modelPath,
    size,
    frames,
    quality: render,
  });
  const rel = path.posix.join("build", "blender", hash);
  const dir = path.join(root, "public", ...rel.split("/"));
  return {
    hash,
    dir,
    clip: rel,
    modelPath,
    propsPath: path.join(dir, "props.json"),
    manifestPath: path.join(dir, "manifest.json"),
    size,
    ...render,
    frames,
    props,
  };
}

const frameName = (i) => `${String(i).padStart(4, "0")}.png`;

/** A cache hit only when the manifest matches the plan and every frame exists with its recorded size. */
export function clipCacheReady(dir, manifestPath, { hash, frames }) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    return false;
  }
  if (
    !manifest ||
    manifest.version !== CACHE_VERSION ||
    manifest.hash !== hash ||
    manifest.fps !== frames.fps ||
    manifest.first !== frames.first ||
    manifest.last !== frames.last ||
    !manifest.frames ||
    typeof manifest.frames !== "object"
  )
    return false;
  for (let i = frames.first; i <= frames.last; i++) {
    const name = frameName(i);
    const want = manifest.frames[name];
    let st;
    try {
      st = fs.statSync(path.join(dir, name));
    } catch {
      return false;
    }
    if (!st.isFile() || st.size <= 0 || st.size !== want) return false;
  }
  return true;
}
