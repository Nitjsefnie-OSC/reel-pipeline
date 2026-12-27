import { measureText } from "@remotion/layout-utils";
import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { INTER_FONT } from "../fonts";
import { FONT_FACES } from "../fontManifest";
import { EASE, prog } from "../kit/motion";
import { isLightHex } from "../theme";
import {
  activeWord,
  chunkPages,
  isRtl,
  pageAt,
  scriptFont,
  timedWords,
  uncoveredChars,
} from "./karaoke";
import type { ShotWord } from "./types";

export type KaraokeParams = {
  font: string; // "" = the script's font (Inter, Noto Nastaliq Urdu, Noto Naskh Arabic)
  size: number; // px at a 1080 px wide frame
  color: string;
  highlight: string; // the word being spoken
  box: boolean;
  position: string; // bottom | middle | top
  wordsPerLine: number;
};

// Centre of the caption as a share of frame height: "bottom" sits at 70%, above the Reels/Shorts caption and button area.
const CENTER_Y: Record<string, number> = {
  bottom: 0.7,
  middle: 0.5,
  top: 0.27,
};
const SIDE = 0.1; // of frame width, each side: clear of the right-hand action buttons
const WEIGHT = "800";

/** The shot's voice line as captions, two lines at most, the spoken word lit; Urdu and Arabic read right to left. */
export const KaraokeCaption: React.FC<{
  p: KaraokeParams;
  say: string;
  words?: ShotWord[];
  durationInFrames: number;
}> = ({ p, say, words, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const text = words?.length ? words.map((w) => w.text).join(" ") : say;
  const rtl = isRtl(text);
  const script = scriptFont(text);
  const families = [p.font || INTER_FONT, ...(script ? [script] : [])];
  const missing = uncoveredChars(text, families, FONT_FACES);
  if (missing.length)
    throw new Error(
      `caption.karaoke: no vendored font (${families.join(", ")}) has ${missing.map((c) => `"${c}" U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}`).join(", ")}; add the font under public/fonts (scripts/fonts/vendor-fonts.mjs)`,
    );
  const fontFamily = families.map((f) => `"${f}"`).join(", ");
  const perLine = Math.max(1, Math.round(p.wordsPerLine));
  const pages = useMemo(
    () =>
      chunkPages(
        timedWords(say, words, fps, durationInFrames),
        perLine,
        2,
        durationInFrames,
      ),
    [say, words, fps, durationInFrames, perLine],
  );
  const maxWidth = width * (1 - 2 * SIDE) - (p.box ? width * 0.06 : 0);
  // One size for the whole shot: the widest line fits, so captions never jump in size between pages.
  const fontSize = useMemo(() => {
    const wanted = (Math.max(8, p.size) * width) / 1080;
    const widest = Math.max(
      1,
      ...pages.flatMap((pg) =>
        pg.lines.map(
          (l) =>
            measureText({
              text: l.map((w) => w.text).join(" "),
              fontFamily,
              fontSize: wanted,
              fontWeight: WEIGHT,
            }).width * 1.12, // the word gaps and the lit word's pop
        ),
      ),
    );
    return Math.min(wanted, (wanted * maxWidth) / widest);
  }, [pages, fontFamily, p.size, width, maxWidth]);

  const page = pageAt(pages, frame);
  if (!page) return null;
  const lit = activeWord(page.lines.flat(), frame);
  const enter = prog(frame, page.from, 5, EASE.out);
  const nastaliq = script === "Noto Nastaliq Urdu" && !p.font;
  return (
    <AbsoluteFill>
      <div
        dir={rtl ? "rtl" : "ltr"}
        style={{
          position: "absolute",
          left: width * SIDE,
          right: width * SIDE,
          top: height * (CENTER_Y[p.position] ?? CENTER_Y.bottom),
          transform: `translateY(calc(-50% + ${(1 - enter) * fontSize * 0.25}px))`,
          opacity: enter,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: fontSize * (nastaliq ? 0.45 : 0.12),
            padding: p.box ? `${fontSize * 0.3}px ${width * 0.03}px` : 0,
            borderRadius: fontSize * 0.35,
            backgroundColor: p.box ? "rgba(28, 28, 30, 0.82)" : "transparent",
            fontFamily,
            fontWeight: WEIGHT,
            fontSize,
            lineHeight: nastaliq ? 1.9 : 1.15, // Nastaliq stacks letters diagonally and needs the room
            // light words over a photo need the shadow; dark words on paper would only blur
            textShadow:
              p.box || !isLightHex(p.color)
                ? undefined
                : "0 3px 14px rgba(0, 0, 0, 0.65)",
          }}
        >
          {page.lines.map((line, i) => (
            <div key={i} style={{ display: "flex", gap: fontSize * 0.28 }}>
              {line.map((w, j) => {
                const on = w === lit;
                return (
                  <span
                    key={j}
                    style={{
                      color: on ? p.highlight : p.color,
                      display: "inline-block",
                      scale: on
                        ? `${1 + 0.06 * (1 - prog(frame, w.start, 6, EASE.out))}`
                        : "1",
                    }}
                  >
                    {w.text}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
