/**
 * Plan the product-assemble scenes' Blender clips (pipeline/blender/parts_assemble.py): the frame range,
 * the canvas size, and a cache key over the model, words, axis, timing, canvas, quality and pipeline
 * scripts, so a clip renders once and its numbered PNG frames are reused while those stay the same.
 * The CLI renders the missing clips and patches the resolved script with clip, fps, first and last:
 *
 *   node scripts/studio/blender-clips.mjs [--resolved public/build/video.resolved.json] [--quality full|draft|quick]
 *
 * A cache hit never needs Blender. A miss needs a local Blender 4.2+ (BLENDER_PATH or an installed one).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  blenderArgs,
  findBlender,
  missingFrames,
  parseShot,
  verdict,
} from "../motion/blender.mjs";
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

/** The same words scripts/motion/blender.mjs prints when Blender is missing. */
export function missingBlenderMessage(env = process.env) {
  return env.BLENDER_PATH
    ? `BLENDER_PATH must be the full path of Blender's program file; not found: ${env.BLENDER_PATH}`
    : "Blender not found. Install it (free, blender.org) or set BLENDER_PATH to its program file.";
}

function clearOrphanFrames(dir) {
  // Blender refuses a folder with PNGs but no shot.json (another version); clear that half-state.
  for (const name of fs.readdirSync(dir)) {
    if (
      /^\d+\.png$/.test(name) ||
      name === "rendering.png" ||
      name === "shot.json"
    )
      fs.rmSync(path.join(dir, name), { force: true });
  }
}

function dropChangedFrames(dir, manifestPath) {
  // kit3d.py keeps frames that exist, so a frame unlike its manifest entry must go before a re-render
  let recorded = {};
  try {
    recorded = JSON.parse(fs.readFileSync(manifestPath, "utf8")).frames ?? {};
  } catch {
    return; // no manifest: an interrupted first run, kit3d.py resumes it
  }
  for (const [name, size] of Object.entries(recorded)) {
    if (!/^\d+\.png$/.test(name)) continue; // never a path outside the clip folder
    const file = path.join(dir, name);
    if (fs.existsSync(file) && fs.statSync(file).size !== size)
      fs.rmSync(file, { force: true });
  }
}

const clipFields = (plan) => ({
  clip: plan.clip,
  fps: plan.frames.fps,
  first: plan.frames.first,
  last: plan.frames.last,
});

/**
 * Ensure one product-assemble scene has its rendered clip (reusing a valid cache), and return the
 * scene fields to play it. Throws a clear error when a render is needed and Blender is unavailable.
 */
export function ensureBlenderClip(
  scene,
  {
    root = ROOT,
    aspect,
    quality,
    env = process.env,
    blender,
    log = (m) => console.error(m),
    spawn = spawnSync,
  } = {},
) {
  const plan = planBlenderClip(scene, { root, aspect, quality });
  if (clipCacheReady(plan.dir, plan.manifestPath, plan))
    return clipFields(plan);

  const program = blender !== undefined ? blender : findBlender({ env });
  if (!program)
    throw new Error(
      `${missingBlenderMessage(env)} A product-assemble scene needs Blender to render its 3D clip (${scene.src}).`,
    );

  fs.mkdirSync(plan.dir, { recursive: true });
  fs.copyFileSync(plan.modelPath, path.join(plan.dir, "model.glb"));
  const propsPath = plan.propsPath;
  const tmpProps = `${propsPath}.tmp`;
  fs.writeFileSync(
    tmpProps,
    `${JSON.stringify(plan.props, null, 2)}\n`,
    "utf8",
  );
  fs.renameSync(tmpProps, propsPath);

  if (!fs.existsSync(path.join(plan.dir, "shot.json")))
    clearOrphanFrames(plan.dir);
  dropChangedFrames(plan.dir, plan.manifestPath);

  const script = path.join(root, "pipeline", "blender", "parts_assemble.py");
  const shot = parseShot([
    script,
    plan.dir,
    "--frames",
    `${plan.frames.first}-${plan.frames.last}`,
    "--props",
    propsPath,
    "--size",
    plan.size,
    "--scale",
    String(plan.scale),
    "--samples",
    String(plan.samples),
    "--fps",
    String(plan.frames.fps),
  ]);
  log(
    `Rendering product-assemble clip with Blender: ${scene.src} (${plan.frames.last - plan.frames.first + 1} frames at ${plan.size}, ${plan.scale}%)…`,
  );
  const result = spawn(program, blenderArgs(shot), { stdio: "inherit" });
  if (result.error)
    throw new Error(`Could not run Blender: ${result.error.message}`);
  if (result.status !== 0)
    throw new Error(
      verdict(result.status ?? 1, result.signal != null) ||
        `Blender failed with exit code ${result.status}.`,
    );
  const missing = missingFrames(shot);
  if (missing.length)
    throw new Error(
      `Blender finished but wrote no ${missing[0]} (${missing.length} frame(s) missing).`,
    );
  const sizes = {};
  for (let i = plan.frames.first; i <= plan.frames.last; i++) {
    const name = frameName(i);
    const st = fs.statSync(path.join(plan.dir, name));
    if (!st.isFile() || st.size <= 0)
      throw new Error(`Blender wrote an empty frame ${name}.`);
    sizes[name] = st.size;
  }
  const manifest = {
    version: CACHE_VERSION,
    hash: plan.hash,
    fps: plan.frames.fps,
    first: plan.frames.first,
    last: plan.frames.last,
    size: plan.size,
    frames: sizes,
  };
  const tmpManifest = `${plan.manifestPath}.tmp`;
  fs.writeFileSync(
    tmpManifest,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  fs.renameSync(tmpManifest, plan.manifestPath);
  return clipFields(plan);
}

/** Patch every product-assemble scene in a resolved script with its clip fields. */
export function renderBlenderClips(
  file,
  {
    root = ROOT,
    quality,
    log = (m) => console.error(m),
    env = process.env,
    blender,
    spawn,
  } = {},
) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const aspect = data.aspect; // missing = portrait, like getCanvasDimensions()
  let changed = false;
  for (const scene of data.scenes || []) {
    if (scene?.type !== "product-assemble") continue;
    Object.assign(
      scene,
      ensureBlenderClip(scene, {
        root,
        aspect,
        quality,
        env,
        blender,
        log,
        spawn,
      }),
    );
    changed = true;
  }
  if (changed) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, file);
  }
  return data;
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      resolved: { type: "string", default: "public/build/video.resolved.json" },
      quality: { type: "string", default: "full" },
    },
  });
  const file = path.resolve(ROOT, values.resolved);
  if (!fs.existsSync(file))
    throw new Error(`Resolved script not found: ${file} (run voice first).`);
  renderBlenderClips(file, { quality: values.quality });
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
