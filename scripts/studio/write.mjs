/**
 * studio write: a brief becomes plan.json, one small schema-constrained model call at a time.
 *
 * studio_api.write says what to ask next (it reads the answers saved in <project>/write/); this file asks the
 * local model and saves each answer there. A crash or a stopped run resumes at the first unanswered step.
 * Each call has a timeout and 3 tries with backoff (critique 2, C6).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { generate } from "./ollama.mjs";
import { projectDir, ROOT } from "./project.mjs";

const STEPS_MAX = 12; // 5 steps, retries included, end well below this

/** The next request from studio_api.write (a JSON line), whatever its exit code. */
export function nextStep(dir) {
  try {
    return JSON.parse(
      execFileSync(
        "uv",
        ["run", "python", "-m", "studio_api.write", "next", dir],
        { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  } catch (err) {
    if (err.stdout?.trim().startsWith("{")) return JSON.parse(err.stdout);
    throw new Error(`studio_api.write failed: ${err.stderr || err.message}`);
  }
}

/** fn() with up to `tries` tries, waiting 10 s, 20 s, … between them. */
export async function withRetries(fn, { tries = 3, sleep, log } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw err;
      log(
        `[write] model call failed (${err.message}); try ${i + 1} of ${tries}`,
      );
      await sleep(10_000 * i);
    }
  }
}

export async function write(
  slug,
  {
    brief = "",
    aspect = "9:16",
    seconds = null,
    seed = "",
    model,
    timeoutMin = 10,
    ask = generate,
    next = nextStep,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    log = (m) => console.error(m),
  } = {},
) {
  const dir = path.join(projectDir(slug), "write");
  const briefFile = path.join(dir, "brief.json");
  if (!fs.existsSync(briefFile)) {
    if (!brief)
      throw new Error(`no brief yet: run studio write ${slug} --brief "…"`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      briefFile,
      JSON.stringify({ brief, aspect, seconds, seed, model }, null, 2),
    );
  } else if (brief)
    log(`[write] ${briefFile} exists: resuming with that brief`);
  const t0 = Date.now();
  for (let i = 0; i < STEPS_MAX; i++) {
    const req = next(dir);
    if (req.error) throw new Error(req.error);
    if (req.done) {
      log(`[write] ${req.plan} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      for (const p of req.problems) log(`[write]   still open: ${p}`);
      return req;
    }
    const t = Date.now();
    const out = await withRetries(
      () =>
        ask(model, req.system, req.prompt, { json: req.schema, timeoutMin }),
      { sleep, log },
    );
    fs.writeFileSync(path.join(dir, req.file), out);
    log(
      `[write] ${req.step} (try ${req.attempt}) ${((Date.now() - t) / 1000).toFixed(1)} s`,
    );
  }
  throw new Error(`write: no plan after ${STEPS_MAX} steps`);
}
