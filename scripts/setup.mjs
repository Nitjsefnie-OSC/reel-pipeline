#!/usr/bin/env node
/**
 * setup: checks every tool, installs what's missing (winget, Homebrew, apt; uv for Python) and asks before
 * each big download. `npm run setup -- --yes` says yes to all. Manual steps: README.md, Prerequisites.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  doctor,
  findComfy,
  nodeSupported,
  renderBrowserReady,
  VOICE_IMPORTS,
} from "./studio/doctor.mjs";
import {
  FLUX_FILES,
  LTX_FILES,
  expectedSha,
  writerFor,
} from "./studio/models.mjs";
import { EMBED_MODEL, MODEL } from "./studio/config.mjs";
import {
  describeHardware,
  detectHardware,
  torchPackages,
} from "./studio/hardware.mjs";
import { ROOT } from "./studio/project.mjs";

const WIN = process.platform === "win32";
const MAC = process.platform === "darwin";
const HW = detectHardware();
const YES = process.argv.includes("--yes");
const venvPy = (dir) =>
  path.join(dir, WIN ? "Scripts" : "bin", WIN ? "python.exe" : "python");
const PY = venvPy(path.join(ROOT, ".venv"));

const has = (cmd, args = ["--version"]) =>
  spawnSync(cmd, args, { stdio: "ignore", shell: false }).status === 0;
const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT, ...opts }).status === 0;

async function ask(question, def = false) {
  if (YES) {
    console.log(`✓ yes (--yes): ${question}`); // say what --yes accepted, sudo and install scripts included
    return true;
  }
  if (!process.stdin.isTTY) {
    // nobody to ask: download nothing (use --yes to accept everything)
    console.log(
      `· skipped (no terminal to ask; run npm run setup -- --yes to accept): ${question}`,
    );
    return false;
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const a = (await rl.question(`${question} ${def ? "[Y/n]" : "[y/N]"} `))
    .trim()
    .toLowerCase();
  rl.close();
  return a ? a.startsWith("y") : def;
}

/** Install `name` with the platform's package manager: true if the installer succeeded, false if declined or failed. */
async function install(name, { winget, brew, apt, script, manual }) {
  const how = WIN
    ? ["winget", ["install", "-e", "--id", winget]]
    : MAC
      ? ["brew", ["install", brew]]
      : apt && has("apt-get", ["--version"])
        ? [
            "sh",
            ["-c", `sudo apt-get update && sudo apt-get install -y ${apt}`],
          ]
        : script
          ? ["sh", ["-c", script]]
          : null;
  if (!how) {
    console.log(
      `${name} is missing: install it from ${manual}, then run npm run setup again.`,
    );
    return false;
  }
  if (
    !(await ask(
      `${name} is missing. Install it with: ${how[0]} ${how[1].join(" ")}?`,
      true,
    ))
  )
    return false;
  if (run(...how)) return true;
  console.log(
    `Could not install ${name} with ${how[0]}: install it from ${manual}, then run npm run setup again.`,
  );
  return false;
}

let restart = false; // a tool installed now is on PATH only in a new terminal
async function need(name, cmd, pkgs) {
  const args = pkgs.args || ["--version"];
  if (has(cmd, args)) return console.log(`✓ ${name}`);
  if ((await install(name, pkgs)) && !has(cmd, args)) restart = true;
}

async function download(url, dest, gb) {
  if (fs.existsSync(dest)) return console.log(`✓ ${path.basename(dest)}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  console.log(`↓ ${path.basename(dest)} (${gb} GB)`);
  const want = await expectedSha(url).catch(() => null);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (chunks) {
      for await (const c of chunks) {
        hash.update(c);
        yield c;
      }
    },
    fs.createWriteStream(`${dest}.part`),
  );
  const got = hash.digest("hex");
  if (want && got !== want) {
    fs.renameSync(`${dest}.part`, `${dest}.bad`); // kept for a look; the next run downloads it again
    throw new Error(
      `${path.basename(dest)} is corrupt (SHA-256 ${got.slice(0, 12)}…, expected ${want.slice(0, 12)}…): run setup again`,
    );
  }
  fs.renameSync(`${dest}.part`, dest); // a cut-off download stays .part and is fetched again next time
  console.log(
    want ? "  SHA-256 checked" : "  (no published checksum to check)",
  );
}

/** Install a requirements file into the Python at `py` with uv; true on success. */
const pipReq = (py, req) =>
  run("uv", ["pip", "install", "--python", py, "-r", req]);

const torchArgs = (py) => [
  "pip",
  "install",
  "--python",
  py,
  ...torchPackages(HW.profile, HW),
];

/** ComfyUI's own Python, found like pipeline/assets.py does: its venv (either layout) or the portable build's. */
function comfyPython(dir) {
  const cands = [".venv", "venv"].map((v) => venvPy(path.join(dir, v)));
  cands.push(path.join(dir, "..", "python_embeded", "python.exe"));
  return cands.find((c) => fs.existsSync(c)) || cands[0];
}

/** Stop setup with a reason (where the full tool can't run, or a step needs the person first). */
function stop(why) {
  console.log(why);
  process.exit(1);
}

async function main() {
  console.log("reel-pipeline setup: checking this computer…\n");
  if (!nodeSupported(process.versions.node)) {
    stop(
      `Node.js ${process.versions.node} is too old: install Node.js 22.18 or newer (24 recommended) from https://nodejs.org, then run npm run setup again.`,
    );
  }
  console.log(`✓ Node.js ${process.versions.node}`);
  console.log(`✓ This computer: ${describeHardware(HW)}`);
  if (MAC && process.arch === "x64") {
    stop(
      "An Intel Mac can't run the voice and images (PyTorch 2.6 has no build for it): use the mini-studio (README.md, Hardware).",
    );
  }
  if (!fs.existsSync(path.join(ROOT, "node_modules", "@remotion", "renderer")))
    run(WIN ? "npm.cmd" : "npm", ["ci"], { shell: WIN });
  // Remotion renders in its own headless Chrome; doctor needs it, and npm ci doesn't fetch it.
  const shell = path.join(
    ROOT,
    "node_modules",
    ".remotion",
    "chrome-headless-shell",
  );
  if (renderBrowserReady(shell)) console.log("✓ Remotion render browser");
  else {
    console.log("↓ Remotion render browser (about 100 MB)");
    if (
      !run(WIN ? "npx.cmd" : "npx", ["remotion", "browser", "ensure"], {
        shell: WIN,
      })
    )
      console.log(
        "The render browser did not download: run npx remotion browser ensure.",
      );
  }
  await need("ffmpeg", "ffmpeg", {
    winget: "Gyan.FFmpeg",
    brew: "ffmpeg",
    apt: "ffmpeg",
    manual: "https://ffmpeg.org/download.html",
    args: ["-version"],
  });
  await need("uv (Python manager)", "uv", {
    winget: "astral-sh.uv",
    brew: "uv",
    script: "curl -LsSf https://astral.sh/uv/install.sh | sh",
    manual: "https://docs.astral.sh/uv/",
  });
  await need("Ollama (the local writer)", "ollama", {
    winget: "Ollama.Ollama",
    brew: "ollama",
    script: "curl -fsSL https://ollama.com/install.sh | sh",
    manual: "https://ollama.com/download",
  });
  if (restart) {
    console.log(
      "\nSome tools were just installed. Open a new terminal (so it sees them) and run npm run setup again.",
    );
    return;
  }

  const chosen = process.env.STUDIO_MODEL;
  const writer = chosen
    ? { model: chosen, gb: 0 }
    : writerFor({ vramGB: HW.gpu?.vramGB || 0, ramGB: HW.ramGB, mac: MAC });
  if (!writer) {
    stop(
      "Under 6 GB of memory the full studio won't run: use the mini-studio (README.md, Hardware).",
    );
  }
  const hint =
    chosen || writer.model === MODEL
      ? ""
      : WIN
        ? `$env:STUDIO_MODEL="${writer.model}"; ` // PowerShell, before the command
        : `STUDIO_MODEL=${writer.model} `;

  // Python 3.11 venv for voice, audio and QA; uv brings its own Python, so none needs to be installed first.
  if (!fs.existsSync(PY)) run("uv", ["venv", "--python", "3.11", ".venv"]);
  const voiceOk = has(PY, ["-c", `import ${VOICE_IMPORTS}`]);
  if (voiceOk) console.log("✓ voice and audio packages");
  else if (
    await ask(
      "Install the voice and audio packages (PyTorch, Kokoro; about 3 GB)?",
      true,
    )
  ) {
    if (!(run("uv", torchArgs(PY)) && pipReq(PY, "requirements.txt")))
      console.log(
        "The voice packages did not install (is uv working?): run setup again.",
      );
  }

  // Whisper hears the narration for QA's speech checks (7 of the 24); its own venv keeps its pins off the voice stack.
  const WHISPER = venvPy(path.join(ROOT, ".venv-whisper"));
  if (has(WHISPER, ["-c", "import faster_whisper"]))
    console.log("✓ Whisper (QA speech checks)");
  else if (
    await ask(
      "Install Whisper for QA's speech checks (7 of the 24; about 0.5 GB, plus a 460 MB model on first use)?",
      true,
    )
  ) {
    const ok =
      (fs.existsSync(WHISPER) ||
        run("uv", ["venv", "--python", "3.11", ".venv-whisper"])) &&
      pipReq(WHISPER, "requirements-whisper.txt");
    if (!ok)
      console.log(
        "Whisper did not install: run setup again (until then QA skips its speech checks).",
      );
  }

  // already pulled models are not asked about again
  const tagged = (m) => (m.includes(":") ? m : `${m}:latest`); // Ollama's name for an untagged model
  const have = (
    spawnSync("ollama", ["list"], { encoding: "utf8" }).stdout || ""
  )
    .split("\n")
    .slice(1)
    .map((row) => row.split(/\s+/)[0])
    .filter(Boolean);
  const toPull = [writer.model, EMBED_MODEL].filter(
    (m) => !have.includes(tagged(m)),
  );
  if (!toPull.length)
    console.log(`✓ writer ${writer.model} and ${EMBED_MODEL}`);
  else if (
    await ask(
      `Download ${toPull.join(" and ")} with Ollama${writer.gb && toPull.includes(writer.model) ? ` (about ${writer.gb} GB)` : ""}?`,
      true,
    )
  ) {
    const pulled = toPull.every((m) => run("ollama", ["pull", m]));
    if (!pulled)
      console.log(
        "Could not pull the models: start Ollama (ollama serve, or open the app), then run setup again.",
      );
    else if (hint)
      console.log(
        `This computer suits ${writer.model}: set ${hint.replace(/;?\s*$/, "")} before you run the studio.`,
      );
  }

  // Images: ComfyUI with the GGUF node and FLUX.2 klein (the metaphor and cloud-os looks need them).
  let comfy = findComfy();
  if (
    !comfy.found &&
    (await ask(
      HW.profile === "cpu"
        ? `No graphics card the image engine can use was found, so each image would take minutes. Install ComfyUI (the image engine) into ${comfy.dir} anyway? Videos from the scene catalog work without it.`
        : `Install ComfyUI (the image engine) into ${comfy.dir}? Videos without generated images work without it.`,
    ))
  ) {
    if (!has("git"))
      console.log(
        "git is missing: install it (https://git-scm.com), then run setup again.",
      );
    else if (
      !run("git", [
        "clone",
        "https://github.com/comfyanonymous/ComfyUI",
        comfy.dir,
      ])
    )
      console.log(
        `Could not download ComfyUI (network?). Remove ${comfy.dir} if it was made, then run setup again.`,
      );
    else comfy = findComfy();
  }
  // ComfyUI's packages, retried on every run until its Python has torch (a cut-off install is finished here)
  if (
    comfy.found &&
    !has(comfyPython(comfy.dir), ["-c", "import torch"]) &&
    (await ask(
      `ComfyUI has no PyTorch yet. Install its packages (about 3 GB) into ${comfy.dir}/.venv?`,
      true,
    ))
  ) {
    const venv = path.join(comfy.dir, ".venv");
    const ok =
      (fs.existsSync(venvPy(venv)) ||
        run("uv", ["venv", "--python", "3.11", venv])) &&
      run("uv", torchArgs(venvPy(venv))) &&
      pipReq(venvPy(venv), path.join(comfy.dir, "requirements.txt"));
    if (!ok)
      console.log(
        "ComfyUI's packages did not install: run setup again, or see README.md, Prerequisites.",
      );
  }
  if (comfy.found) {
    const gguf = path.join(comfy.dir, "custom_nodes", "ComfyUI-GGUF");
    if (!fs.existsSync(gguf)) {
      if (!has("git"))
        console.log(
          "git is missing: install it (https://git-scm.com) for the ComfyUI-GGUF node.",
        );
      else if (
        await ask(
          "Add the ComfyUI-GGUF node (a few MB) that loads the FLUX.2 files?",
          true,
        )
      )
        run("git", ["clone", "https://github.com/city96/ComfyUI-GGUF", gguf]);
    }
    // every run, so a failed install is retried (uv skips what is already there); only into a Python that exists
    if (
      fs.existsSync(gguf) &&
      fs.existsSync(comfyPython(comfy.dir)) &&
      !pipReq(comfyPython(comfy.dir), path.join(gguf, "requirements.txt"))
    )
      console.log(
        `ComfyUI-GGUF's packages did not install into ${comfyPython(comfy.dir)}: see README.md, ComfyUI models.`,
      );
    const sets = [
      [FLUX_FILES, "FLUX.2 image models", true],
      [LTX_FILES, "LTX-Video motion-loop models (optional)", false],
    ];
    for (const [files, what, def] of sets) {
      const missing = files.filter(
        (m) => !fs.existsSync(path.join(comfy.dir, "models", m.dir, m.file)),
      );
      if (!missing.length) {
        console.log(`✓ ${what}`);
        continue;
      }
      const gb = missing.reduce((n, m) => n + m.gb, 0).toFixed(1);
      if (
        await ask(
          `Download the ${what} (${gb} GB) into ${path.join(comfy.dir, "models")}?`,
          def,
        )
      )
        for (const m of missing)
          await download(
            m.url,
            path.join(comfy.dir, "models", m.dir, m.file),
            m.gb,
          ).catch((err) =>
            console.log(
              `${err.message}: download it by hand (README.md, ComfyUI models) or run setup again.`,
            ),
          );
    }
  }

  run(process.execPath, [
    path.join(ROOT, "node_modules/@remotion/cli/remotion-cli.js"),
    "browser",
    "ensure",
  ]);
  console.log("\nFinal check:");
  // the writer setup chose, unless the person picked one
  const { ready } = await doctor({ model: writer.model });
  if (ready)
    console.log(
      `\nTry it: ${hint}node scripts/studio.mjs start --product https://your-product.example --idea "A calm 8-second launch video" --seconds 8 --quick`,
    );
  process.exit(ready ? 0 : 1);
}

main().catch((err) => {
  stop(`setup: ${err.message}`);
});
