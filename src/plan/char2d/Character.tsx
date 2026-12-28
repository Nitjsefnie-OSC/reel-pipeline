import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import {
  blinking,
  charParams,
  hash01,
  poseAt,
  skeleton,
  type Body,
  type CharParams,
  type Expression,
  type Pt,
} from "./rig";

export type CharStyle = "stickman" | "doodle" | "silhouette";

const SAME: Body = { torso: 1, arm: 1, leg: 1 };

/** One rig, three looks: line weight, head size, proportions, fill and wobble. */
const LOOK: Record<
  CharStyle,
  { headR: number; line: number; torso: number; wobble: number; body: Body }
> = {
  stickman: { headR: 25, line: 9, torso: 9, wobble: 0, body: SAME },
  // the doodle: a big round head (about a third of the figure), a filled bean body, short legs
  doodle: {
    headR: 33,
    line: 6,
    torso: 6,
    wobble: 1,
    body: { torso: 0.85, arm: 0.75, leg: 0.66 },
  },
  silhouette: { headR: 16, line: 14, torso: 0, wobble: 0, body: SAME },
};

const f = (n: number) => n.toFixed(1);

/** A line through the points; the doodle look bows each segment a little and re-draws it every 4 frames (boil). */
const strokePath = (pts: Pt[], wobble: number, seed: number): string => {
  let d = `M${f(pts[0].x)},${f(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!wobble) {
      d += ` L${f(b.x)},${f(b.y)}`;
      continue;
    }
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const bow = (hash01(seed + i * 7.3) - 0.5) * len * 0.12 * wobble;
    const cx = (a.x + b.x) / 2 + (-(b.y - a.y) / len) * bow;
    const cy = (a.y + b.y) / 2 + ((b.x - a.x) / len) * bow;
    d += ` Q${f(cx)},${f(cy)} ${f(b.x)},${f(b.y)}`;
  }
  return d;
};

/** A slightly uneven circle (doodle head): 8 points, smoothed through their midpoints. */
const wobblyCircle = (r: number, seed: number): string => {
  const pts = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const rr = r * (1 + (hash01(seed + i) - 0.5) * 0.07);
    return { x: Math.cos(a) * rr, y: Math.sin(a) * rr };
  });
  const mid = (i: number) => {
    const a = pts[i % 8];
    const b = pts[(i + 1) % 8];
    return `${f((a.x + b.x) / 2)},${f((a.y + b.y) / 2)}`;
  };
  let d = `M${mid(0)}`;
  for (let i = 1; i <= 8; i++)
    d += ` Q${f(pts[i % 8].x)},${f(pts[i % 8].y)} ${mid(i)}`;
  return `${d} Z`;
};

/** Brow tilt (inner end up is positive) and lift, per expression. */
const BROW: Record<Expression, [number, number]> = {
  neutral: [0, 0],
  happy: [0, 0.06],
  sad: [0.16, 0],
  surprised: [0, 0.14],
  angry: [-0.18, -0.04],
};

const Face: React.FC<{
  r: number;
  ink: string;
  expression: Expression;
  open: number; // 0..1 while talking, else -1
  blink: boolean;
  brows: boolean;
}> = ({ r, ink, expression, open, blink, brows }) => {
  const fx = r * 0.2; // features turn toward the facing side
  const eyeR = r * (expression === "surprised" ? 0.12 : 0.095);
  const w = r * 0.22;
  const my = r * 0.4;
  const [tilt, lift] = BROW[expression];
  const showBrows = brows || expression === "angry" || expression === "sad";
  const mouth =
    open >= 0
      ? null
      : expression === "happy"
        ? `M${-w},${my - 2} Q0,${my + w * 1.2} ${w},${my - 2}`
        : expression === "sad"
          ? `M${-w},${my + 4} Q0,${my - w * 0.9} ${w},${my + 4}`
          : expression === "angry"
            ? `M${-w * 0.8},${my + 2} Q0,${my - w * 0.4} ${w * 0.8},${my + 2}`
            : expression === "surprised"
              ? null
              : `M${-w * 0.8},${my} L${w * 0.8},${my}`;
  return (
    <g transform={`translate(${f(fx)},0)`} stroke={ink} fill={ink}>
      {[-1, 1].map((side) => (
        <ellipse
          key={side}
          cx={side * r * 0.34}
          cy={-r * 0.08}
          rx={eyeR}
          ry={blink ? eyeR * 0.15 : eyeR}
          stroke="none"
        />
      ))}
      {showBrows &&
        [-1, 1].map((side) => {
          const y = -r * (0.42 + lift);
          const x0 = side * r * 0.16; // inner end
          const x1 = side * r * 0.5;
          return (
            <line
              key={side}
              x1={x0}
              y1={y - tilt * r}
              x2={x1}
              y2={y + tilt * r * 0.3}
              strokeWidth={r * 0.1}
              strokeLinecap="round"
            />
          );
        })}
      {mouth && (
        <path
          d={mouth}
          fill="none"
          strokeWidth={r * 0.1}
          strokeLinecap="round"
        />
      )}
      {open >= 0 && (
        <ellipse cx={0} cy={my} rx={r * 0.17} ry={r * (0.04 + 0.15 * open)} />
      )}
      {open < 0 && expression === "surprised" && (
        <ellipse
          cx={0}
          cy={my}
          rx={r * 0.12}
          ry={r * 0.16}
          fill="none"
          strokeWidth={r * 0.1}
        />
      )}
    </g>
  );
};

/** The unit vector across the body (toward the facing side), perpendicular to the spine. */
const across = (s: ReturnType<typeof skeleton>): Pt => {
  const ux = s.neck.x - s.hip.x;
  const uy = s.neck.y - s.hip.y;
  const len = Math.hypot(ux, uy) || 1;
  return { x: -uy / len, y: ux / len };
};

/** A silhouette torso: shoulders, a narrower waist, then the hips, along the spine. */
const torsoShape = (s: ReturnType<typeof skeleton>): string => {
  const n = across(s);
  const at = (k: number) => ({
    x: s.hip.x + (s.neck.x - s.hip.x) * k,
    y: s.hip.y + (s.neck.y - s.hip.y) * k,
  });
  const p = (o: Pt, w: number) => `${f(o.x + n.x * w)},${f(o.y + n.y * w)}`;
  const top = at(0.95);
  const waist = at(0.45);
  return `M${p(top, 16)} L${p(waist, 11)} L${p(s.hip, 13)} L${p(s.hip, -13)} L${p(waist, -11)} L${p(top, -16)} Z`;
};

/** The doodle's body: a filled oval along the spine, from the hip to just under the head. */
const Bean: React.FC<{
  s: ReturnType<typeof skeleton>;
  ink: string;
  fill: string;
  line: number;
}> = ({ s, ink, fill, line }) => {
  const dx = s.neck.x - s.hip.x;
  const dy = s.neck.y - s.hip.y;
  const len = Math.hypot(dx, dy);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return (
    <ellipse
      cx={s.hip.x + dx * 0.5}
      cy={s.hip.y + dy * 0.5}
      rx={len * 0.3}
      ry={len * 0.58}
      transform={`rotate(${f(deg)},${f(s.hip.x + dx * 0.5)},${f(s.hip.y + dy * 0.5)})`}
      fill={fill}
      stroke={ink}
      strokeWidth={line}
    />
  );
};

/** Robe, scarf or cap over a silhouette: plain shapes in the figure's own colour, no faces, no features. */
const Garments: React.FC<{
  s: ReturnType<typeof skeleton>;
  r: number;
  c: CharParams;
}> = ({ s, r, c }) => {
  // the hem follows the feet but never wider than 30 each side, so a stride is not a tent
  const hemX = (s.footF.x + s.footB.x) / 2;
  const hemW = Math.min(30, Math.abs(s.footF.x - s.footB.x) / 2 + 12);
  const hemY = Math.max(s.footF.y, s.footB.y) - 4;
  return (
    <g fill={c.color} stroke="none">
      {c.outfit === "robe" && (
        <path
          d={`M${f(s.shoulder.x - 19)},${f(s.shoulder.y)} L${f(s.shoulder.x + 19)},${f(s.shoulder.y)} L${f(hemX + hemW)},${f(hemY)} L${f(hemX - hemW)},${f(hemY)} Z`}
        />
      )}
      {c.headwear === "scarf" && (
        <path
          d={`M${f(s.head.x - r * 1.2)},${f(s.head.y)} A${r * 1.2},${r * 1.25} 0 0 1 ${f(s.head.x + r * 1.2)},${f(s.head.y)} Q${f(s.head.x + r * 1.15)},${f(s.head.y + r)} ${f(s.head.x + r * 0.8)},${f(s.head.y + r * 1.2)} Q${f(s.shoulder.x + 20)},${f(s.shoulder.y - 2)} ${f(s.shoulder.x + 23)},${f(s.shoulder.y + 14)} L${f(s.shoulder.x - 23)},${f(s.shoulder.y + 14)} Q${f(s.shoulder.x - 20)},${f(s.shoulder.y - 2)} ${f(s.head.x - r * 0.8)},${f(s.head.y + r * 1.2)} Q${f(s.head.x - r * 1.15)},${f(s.head.y + r)} ${f(s.head.x - r * 1.2)},${f(s.head.y)} Z`}
        />
      )}
      {c.headwear === "cap" && (
        <ellipse
          cx={s.head.x}
          cy={s.head.y - r * 0.55}
          rx={r * 0.85}
          ry={r * 0.55}
        />
      )}
    </g>
  );
};

/** One figure in its own units (feet at 0,0, facing right); `seed` varies the doodle wobble and the blink. */
export const Figure: React.FC<{
  look: CharStyle;
  c: CharParams;
  t: number; // seconds into the shot
  frame: number;
  seed?: number;
}> = ({ look, c, t, frame, seed = 0 }) => {
  const L = LOOK[look];
  const silhouette = look === "silhouette";
  const { angles, pose } = poseAt(c.pose, c.poses, t);
  const s = skeleton(angles, L.headR, Math.sin(t * 1.8 + seed), L.body);
  const boil = L.wobble ? Math.floor(frame / 4) * 31 + seed * 101 : 0;
  const line = (pts: Pt[], k: number, w = L.line) => (
    <path
      d={strokePath(pts, L.wobble, boil + k * 13)}
      fill="none"
      stroke={c.color}
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
  // silhouettes taper (upper limb wider than lower); line looks keep one stroke so the joints stay clean
  const n = across(s);
  // the doodle's arms start at the edge of its bean body, not on the spine
  const armOff = look === "doodle" ? 13 : 0;
  const side = (p: Pt, off: number): Pt => ({
    x: p.x + n.x * off,
    y: p.y + n.y * off,
  });
  const limb = (a: Pt, b: Pt, e: Pt, k: number, w: number, off: number) => {
    if (!silhouette) {
      const o = Math.abs(off) === 11 ? Math.sign(off) * armOff : 0;
      return line([side(a, o), side(b, o), side(e, o)], k);
    }
    // the limb hangs from the shoulder or hip joint, not the spine
    const [a2, b2, e2] = [a, b, e].map((p) => side(p, off));
    return (
      <>
        {line([a2, b2], k, L.line * w)}
        {line([b2, e2], k + 20, L.line * w * 0.75)}
      </>
    );
  };
  const talking = c.talking || pose === "talk";
  // a mouth that opens and closes in an uneven rhythm, not a metronome
  const open = talking
    ? Math.max(0, Math.sin(t * 15) * 0.6 + Math.sin(t * 6.3 + seed) * 0.4)
    : -1;
  const blink = blinking(frame, seed);
  return (
    <g>
      {limb(s.shoulder, s.elbowB, s.handB, 1, 0.8, -11)}
      {limb(s.hip, s.kneeB, s.footB, 2, 1.15, -6)}
      {limb(s.hip, s.kneeF, s.footF, 3, 1.15, 6)}
      {silhouette ? (
        <>
          <path
            d={torsoShape(s)}
            fill={c.color}
            stroke={c.color}
            strokeWidth={8}
            strokeLinejoin="round"
          />
          {line([s.neck, s.head], 6, 12)}
          <Garments s={s} r={L.headR} c={c} />
        </>
      ) : look === "doodle" ? (
        <Bean s={s} ink={c.color} fill={c.fill} line={L.line} />
      ) : (
        line([s.hip, s.neck], 4, L.torso)
      )}
      {limb(s.shoulder, s.elbowF, s.handF, 5, 0.8, 11)}
      {look === "doodle" &&
        [side(s.handB, -armOff), side(s.handF, armOff)].map((h, i) => (
          <circle key={i} cx={h.x} cy={h.y} r={L.line * 0.75} fill={c.color} />
        ))}
      <g transform={`translate(${f(s.head.x)},${f(s.head.y)})`}>
        {L.wobble ? (
          <path
            d={wobblyCircle(L.headR, boil)}
            fill={c.fill}
            stroke={c.color}
            strokeWidth={L.line}
          />
        ) : (
          <circle
            r={L.headR}
            fill={silhouette ? c.color : c.fill}
            stroke={c.color}
            strokeWidth={silhouette ? 0 : L.line}
          />
        )}
        {!silhouette && (
          <g transform={`rotate(${f(s.headTilt * 0.5)})`}>
            <Face
              r={L.headR}
              ink={c.color}
              expression={c.expression}
              open={open}
              blink={blink}
              brows={look === "doodle"}
            />
          </g>
        )}
      </g>
    </g>
  );
};

/** Unit height of a standing figure; `scale: 1` makes it 40% of the canvas height. */
const UNIT = 200;

/** A character layer: params from the plan, placed by x/y (fractions of the canvas, y = where the feet stand). */
export const CharacterLayer: React.FC<{
  look: CharStyle;
  params: Record<string, unknown>;
  width: number;
  height: number;
}> = ({ look, params, width, height }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const c = charParams(params);
  const k = (c.scale * 0.4 * height) / UNIT;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: "absolute", inset: 0, overflow: "visible" }}
    >
      <g
        transform={`translate(${f(c.x * width)},${f(c.y * height)}) scale(${c.facing === "left" ? -k : k},${k})`}
      >
        <Figure
          look={look}
          c={c}
          t={frame / fps}
          frame={frame}
          seed={Math.round(c.x * 997)}
        />
      </g>
    </svg>
  );
};
