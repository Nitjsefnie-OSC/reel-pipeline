import React from "react";
import { AbsoluteFill } from "remotion";
import { DISPLAY_FONT, INTER_FONT } from "../fonts";
import { Shot3D } from "../kit/motion/Shot3D";
import { useFormat } from "../kit/motion/theme";
import type { ProductAssembleSceneData } from "../types";

const STAGE_BG = "#F4F4F5";
const STAGE_INK = "#0B0D12";

/**
 * A Blender-rendered parts-assemble clip (pipeline/blender/parts_assemble.py), full frame.
 * Before the build has rendered it, reviewers see a light stage with the words and a note.
 */
export const ProductAssembleScene: React.FC<{
  readonly scene: ProductAssembleSceneData;
}> = ({ scene }) => {
  const { s } = useFormat();
  if (scene.clip && typeof scene.last === "number") {
    return (
      <AbsoluteFill style={{ background: STAGE_BG }}>
        <Shot3D
          src={scene.clip}
          first={scene.first ?? 0}
          last={scene.last}
          fps={scene.fps ?? 30}
        />
      </AbsoluteFill>
    );
  }
  const words = (scene.words || []).filter((w) => w.trim());
  return (
    <AbsoluteFill
      style={{
        background: STAGE_BG,
        color: STAGE_INK,
        alignItems: "center",
        justifyContent: "center",
        padding: "8%",
        textAlign: "center",
        fontFamily: INTER_FONT,
      }}
    >
      {words.length ? (
        <div
          style={{
            fontFamily: DISPLAY_FONT,
            fontWeight: 800,
            fontSize: s(64),
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
          }}
        >
          {words.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      ) : null}
      <div
        style={{
          marginTop: s(36),
          fontSize: s(28),
          opacity: 0.58,
          maxWidth: 980,
        }}
      >
        {scene.previewNote
          ? "3D parts-assemble clip: Blender renders the moving shot at build time."
          : "3D parts-assemble clip has not been rendered yet."}
      </div>
    </AbsoluteFill>
  );
};
