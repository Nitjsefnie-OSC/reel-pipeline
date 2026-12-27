import { measureText } from "@remotion/layout-utils";
import React from "react";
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
  size: number; // px when the frame's short side is 1080 px
  color: string;
  highlight: string; // the word being spoken
  box: boolean;
  position: string; // bottom | middle | top
  wordsPerLine: number;
};

// Centre of the caption as a share of frame height: "bottom" sits at 70%, above the Reels/Shorts caption and button area.
const CENTER: Record<string, number> = { bottom: 0.7, middle: 0.5, top: 0.27 };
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
  const named = p.font
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  const families = [
    ...new Set([...named, ...(script ? [script] : []), INTER_FONT]),
  ];
  // Inter last (digits in an Urdu line); Latin letters and symbols (→ Ł ₹) may fall back, other scripts and emoji throw (a placeholder)
  const missing = uncoveredChars(text, families, FONT_FACES);
  const fatal = missing.filter((c) =>
    /\p{Extended_Pictographic}|[^\P{L}\p{Script=Latin}]/u.test(c),
  );
  if (frame === 0 && missing.length > fatal.length)
    console.warn(`caption.karaoke: a system font draws ${missing.join(" ")}`);
  if (fatal.length)
    throw new Error(
      `caption.karaoke: no vendored font (${families.join(", ")}) has ${fatal.join(" ")}; add one under public/fonts (scripts/fonts/vendor-fonts.mjs)`,
    );
  const fontFamily = families.map((f) => `"${f}"`).join(", ");
  const pages = chunkPages(
    timedWords(say, words, fps, durationInFrames),
    Math.max(1, Math.round(p.wordsPerLine)),
    2,
    durationInFrames,
  );
  const maxWidth = width * (1 - 2 * SIDE) - (p.box ? width * 0.06 : 0);
  // One size for the whole shot: the widest line fits, so captions never jump in size between pages.
  const wanted = (Math.max(8, p.size) * Math.min(width, height)) / 1080;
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
  const fontSize = Math.min(wanted, (wanted * maxWidth) / widest);

  const page = pageAt(pages, frame);
  if (!page) return null;
  const lit = activeWord(page.lines.flat(), frame);
  const enter = prog(frame, page.from, 5, EASE.out);
  const nastaliq = families.includes("Noto Nastaliq Urdu");
  return (
    <AbsoluteFill>
      <div
        dir={rtl ? "rtl" : "ltr"}
        style={{
          position: "absolute",
          left: width * SIDE,
          right: width * SIDE,
          top: height * (CENTER[p.position] ?? CENTER.bottom),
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
