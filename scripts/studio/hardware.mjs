/**
 * What this computer has, and which hardware profile the studio uses on it.
 *
 *   cuda  NVIDIA (Windows, Linux)             the tested setup
 *   rocm  AMD Radeon on Linux with ROCm        prepared, untested
 *   mps   Apple Silicon Mac                    prepared, untested
 *   xpu   Intel Arc (Windows, Linux)           prepared, experimental
 *   cpu   anything else with enough RAM        prepared: catalog scenes, no generated images
 *
 * Pure parsers for each tool's output, so every profile is tested without the hardware (see studio.test.mjs).
 */
import { spawnSync } from "node:child_process";
import os from "node:os";

export const PROFILES = ["cuda", "rocm", "mps", "xpu", "cpu"];

/** `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` → the biggest card. */
export function parseNvidiaSmi(out) {
  const cards = String(out || "")
    .split("\n")
    .map((l) => l.split(",").map((x) => x.trim()))
    .filter(([name, mb]) => name && Number(mb) > 0)
    .map(([name, mb]) => ({
      vendor: "nvidia",
      name,
      vramGB: Number(mb) / 1024,
    }));
  return cards.sort((a, b) => b.vramGB - a.vramGB)[0] || null;
}

/** `rocm-smi --showmeminfo vram --showproductname --json` → the biggest AMD card. */
export function parseRocmSmi(out) {
  let data;
  try {
    data = JSON.parse(out);
  } catch {
    return null;
  }
  const cards = Object.values(data || {})
    .map((c) => {
      const bytes = Number(
        Object.entries(c || {}).find(([k]) =>
          /vram total memory/i.test(k),
        )?.[1],
      );
      const name =
        Object.entries(c || {}).find(([k]) =>
          /card series|product name|card model/i.test(k),
        )?.[1] || "AMD GPU";
      return bytes > 0
        ? { vendor: "amd", name: String(name), vramGB: bytes / 2 ** 30 }
        : null;
    })
    .filter(Boolean);
  return cards.sort((a, b) => b.vramGB - a.vramGB)[0] || null;
}

/**
 * Windows: `Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json` → the best
 * non-NVIDIA card (NVIDIA is read with nvidia-smi). AdapterRAM is a 32-bit field that stops at 4 GB.
 */
export function parseWinVideo(out) {
  let data;
  try {
    data = JSON.parse(out);
  } catch {
    return null;
  }
  const cards = (Array.isArray(data) ? data : [data])
    .filter((c) => c?.Name)
    .map((c) => {
      const name = String(c.Name);
      const vendor = /radeon|amd|ati\b/i.test(name)
        ? "amd"
        : /intel/i.test(name)
          ? "intel"
          : "other";
      // shortcut: AdapterRAM caps at 4 GB, so a bigger card reads as 4; good enough to pick the writer, upgrade to the registry's qwMemorySize when a 4 GB floor misleads someone.
      return { vendor, name, vramGB: Number(c.AdapterRAM || 0) / 2 ** 30 };
    })
    .filter((c) => c.vendor !== "other" && !/microsoft basic/i.test(c.name));
  // An Arc or Radeon card beats the processor's built-in graphics.
  const rank = (c) =>
    (/arc|radeon rx|radeon pro/i.test(c.name) ? 2 : 1) * 100 + c.vramGB;
  return cards.sort((a, b) => rank(b) - rank(a))[0] || null;
}

/** Linux `lspci` lines → an Intel Arc or AMD card seen even without its drivers (NVIDIA is read with nvidia-smi). */
export function parseLspci(out) {
  const lines = String(out || "")
    .split("\n")
    .filter((l) => /(vga|3d|display)/i.test(l));
  const card = (vendor, re) => {
    const line = lines.find((l) => re.test(l));
    return line
      ? { vendor, name: line.split(": ").pop().trim(), vramGB: 0 }
      : null;
  };
  return (
    card("intel", /intel.*\barc\b/i) ||
    card("amd", /\[AMD\/ATI\]|advanced micro devices|\bradeon\b/i)
  );
}

/** The profile for a platform and card. ROCm PyTorch exists only on Linux; Intel's built-in graphics don't count. */
export function profileOf({ platform, arch, gpu, rocm = false }) {
  if (gpu?.vendor === "nvidia") return "cuda";
  if (platform === "darwin" && arch === "arm64") return "mps";
  if (gpu?.vendor === "amd" && platform === "linux" && rocm) return "rocm";
  if (gpu?.vendor === "intel" && /arc/i.test(gpu.name)) return "xpu";
  return "cpu";
}

const runOut = (run, cmd, args) => {
  const r = run(cmd, args, { encoding: "utf8", timeout: 15000 });
  return r.status === 0 ? String(r.stdout || "") : "";
};

/** Probe this computer: { platform, arch, ramGB, gpu, profile }. `run` is injectable for tests. */
export function detectHardware({
  run = spawnSync,
  platform = process.platform,
  arch = process.arch,
  ramGB = os.totalmem() / 2 ** 30,
} = {}) {
  let gpu = parseNvidiaSmi(
    runOut(run, "nvidia-smi", [
      "--query-gpu=name,memory.total",
      "--format=csv,noheader,nounits",
    ]),
  );
  let rocm = false;
  if (!gpu && platform === "darwin" && arch === "arm64")
    gpu = { vendor: "apple", name: "Apple Silicon", vramGB: ramGB }; // one memory for both
  if (!gpu && platform === "linux") {
    gpu = parseRocmSmi(
      runOut(run, "rocm-smi", [
        "--showmeminfo",
        "vram",
        "--showproductname",
        "--json",
      ]),
    );
    rocm = Boolean(gpu);
    gpu ||= parseLspci(runOut(run, "lspci", []));
  }
  if (!gpu && platform === "win32")
    gpu = parseWinVideo(
      runOut(run, "powershell", [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json",
      ]),
    );
  return {
    platform,
    arch,
    ramGB,
    gpu,
    profile: profileOf({ platform, arch, gpu, rocm }),
  };
}

/** The PyTorch 2.6 build for a profile: `uv pip install` arguments after `--python <py>`. */
export function torchPackages(
  profile,
  { platform = process.platform, arch = process.arch } = {},
) {
  const pins = (tag) => [
    `torch==2.6.0${tag}`,
    `torchaudio==2.6.0${tag}`,
    `torchvision==0.21.0${tag}`, // pinned too, so ComfyUI's unpinned torchvision can't swap in another torch
  ];
  const index = (name) => [
    "--index-url",
    `https://download.pytorch.org/whl/${name}`,
  ];
  if (profile === "cuda") return [...pins("+cu124"), ...index("cu124")];
  if (profile === "rocm") return [...pins("+rocm6.2.4"), ...index("rocm6.2.4")]; // Linux only
  if (profile === "xpu") return [...pins("+xpu"), ...index("xpu")];
  if (profile === "mps") return pins(""); // the macOS wheels on PyPI include Metal (MPS)
  // ~0.2 GB instead of a ~2.5 GB GPU build; the cpu index has +cpu wheels only for x64 Windows and Linux
  if (arch === "x64" && (platform === "win32" || platform === "linux"))
    return [...pins("+cpu"), ...index("cpu")];
  return pins("");
}

/** What to do about this computer's graphics, for doctor. */
export function hardwareHint({ gpu, profile }) {
  if (profile === "cuda")
    return "Less than 8 GB: a smaller writer, and images are slower (README.md, Hardware and platforms)";
  if (profile !== "cpu")
    return "Prepared, not yet tested on this kind of card: tell us how it goes (github.com/Reh1t/reel-pipeline/issues/18)";
  return gpu
    ? "No PyTorch build uses this card here: videos use the scene catalog and the library (README.md, Hardware and platforms)"
    : "No graphics card for images: videos use the scene catalog and the library (README.md, Hardware and platforms)";
}

/** One line for doctor and setup. */
export function describeHardware({ gpu, profile, ramGB }) {
  const card = gpu
    ? `${gpu.name}${gpu.vramGB ? `, ${gpu.vramGB.toFixed(1)} GB` : ""}`
    : "no graphics card found";
  const note = {
    cuda: "NVIDIA: the tested setup",
    rocm: "AMD with ROCm: prepared, not yet tested",
    mps: "Apple Silicon: prepared, not yet tested",
    xpu: "Intel Arc: prepared, experimental",
    cpu: "processor only: prepared, no generated images",
  }[profile];
  return `${card} · ${Math.round(ramGB)} GB RAM · ${note}`;
}
