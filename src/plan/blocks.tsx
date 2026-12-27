import React from "react";
import { AbsoluteFill } from "remotion";
import catalog from "../../scripts/studio/scene-catalog.json";
import { BRANDING } from "../branding";
import { ReelComposition } from "../Composition";
import { REEL_FPS } from "../theme";
import type { ResolvedScene } from "../types";
import { legacyBlockIds, lookupBlock } from "./registry";
import type { PlanAspect } from "./types";

/** What every block gets: its layer's params and asset, the shot's voice line, and the shot's size. */
export type BlockProps = {
  params: Record<string, unknown>;
  asset: string;
  say: string;
  durationInFrames: number;
  width: number;
  height: number;
  aspect: PlanAspect;
};

/** The studio's own top-level look for a fresh project (topLevel() in scripts/studio/compose.mjs), minus voice, music and brand. */
const STUDIO_LOOK = {
  aesthetic: "cloud-os",
  theme: "studio-light",
  autoContrast: false,
  pacing: "balanced",
  showHeader: false,
  showCaptions: false,
  fullBleed: true,
  backdrop: "clean",
  camera: "none",
  // eslint-disable-next-line @remotion/non-pure-animation -- the Reel's scene transition, not a CSS one
  transition: "none",
  sfx: false, // a plan asks for its sound itself
} as const;

const warned = new Set<string>();
const warnOnce = (message: string) => {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(`PlanFilm: ${message}`);
};

/**
 * A storyboard scene (an imported `legacy.<scene>` layer: params hold the scene's fields, `screen` its content),
 * drawn by the Reel composition as a one-scene video in the studio's look: same backdrop, camera and scene component.
 * shortcut: no compose.mjs pass (asset renaming, example timing, footage, 3D model fields, polish), no header,
 * captions, voice or sound effects; opaque (a layer under it doesn't show); 1:1 and 4:5 get the 9:16 layout;
 * scene animations are timed for 30 fps. Upgrade when plans render real projects (issue #339).
 */
const LegacyBlock =
  (type: string): React.FC<BlockProps> =>
  ({ params, say, durationInFrames, aspect }) => {
    if (aspect !== "9:16" && aspect !== "16:9")
      warnOnce(
        `legacy blocks have no ${aspect} layout yet, using 9:16 (may crop)`,
      );
    const screen = (params.screen ?? {}) as Record<string, unknown>;
    const scene = {
      ...screen,
      type,
      say,
      seconds: durationInFrames / REEL_FPS, // the Reel counts frames at REEL_FPS: same frame count as the shot
      audio: "",
    } as ResolvedScene;
    return (
      <ReelComposition
        branding={BRANDING}
        script={{
          ...STUDIO_LOOK,
          aspect: aspect === "16:9" ? "16:9" : "9:16",
          scenes: [scene],
        }}
      />
    );
  };

export const BLOCKS: Readonly<Record<string, React.FC<BlockProps>>> =
  Object.fromEntries(
    legacyBlockIds(catalog).map((id) => [
      id,
      LegacyBlock(id.slice("legacy.".length)),
    ]),
  );

/** A block that can't be drawn: a visible marker with the reason, never a crash. */
const Placeholder: React.FC<{ readonly text: string }> = ({ text }) => {
  warnOnce(`${text}, showing a placeholder`);
  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "center",
        padding: 48,
        textAlign: "center",
        background:
          "repeating-linear-gradient(45deg, #1C1C1E 0 24px, #2C2C2E 24px 48px)",
        color: "#FFFFFF",
        fontFamily: "monospace",
        fontSize: 48,
      }}
    >
      {text}
    </AbsoluteFill>
  );
};

/** A block that throws while drawing (e.g. a legacy scene without the footage compose.mjs would add) shows a placeholder. */
class BlockBoundary extends React.Component<
  { readonly id: string; readonly children: React.ReactNode },
  { error: string | null }
> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  render() {
    return this.state.error === null ? (
      this.props.children
    ) : (
      <Placeholder
        text={`block ${this.props.id} failed: ${this.state.error}`}
      />
    );
  }
}

export const Block: React.FC<BlockProps & { readonly id: string }> = ({
  id,
  ...props
}) => {
  const Component = lookupBlock(BLOCKS, id);
  return Component ? (
    // keyed on the layer, so an edited layer (in the Studio) gets a fresh try
    <BlockBoundary
      key={JSON.stringify([id, props.params, props.asset])}
      id={id}
    >
      <Component {...props} />
    </BlockBoundary>
  ) : (
    <Placeholder text={`unknown block: ${id}`} />
  );
};
