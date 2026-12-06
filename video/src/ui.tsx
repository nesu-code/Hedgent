import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { C, FONT } from "./theme";

export const SceneLen = React.createContext<number>(1);

const ease = Easing.bezier(0.16, 1, 0.3, 1);

export const ramp = (v: number, from: number, to: number) =>
  interpolate(v, [from, to], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: ease,
  });

/** Scene-relative progress 0..1 and a ramp helper in progress units. */
export const useScene = () => {
  const frame = useCurrentFrame();
  const durationInFrames = React.useContext(SceneLen);
  const p = frame / durationInFrames;
  const r = (a: number, b?: number) => ramp(p, a, b ?? a + 0.05);
  return { frame, p, r, d: durationInFrames };
};

export const Wordmark: React.FC<{ size: number }> = ({ size }) => (
  <span style={{ fontSize: size, fontWeight: 500, letterSpacing: "-0.02em", color: C.fg }}>
    hedgent<span style={{ color: C.accent }}>.</span>
  </span>
);

export const Tag: React.FC<{ children: React.ReactNode; color?: string }> = ({ children, color = C.fg2 }) => (
  <span style={{ border: `1px dashed ${C.line2}`, padding: "2px 12px", fontSize: 28, color, letterSpacing: "0.06em", textTransform: "uppercase", fontWeight: 600 }}>
    {children}
  </span>
);

/** Background, brand chrome and the scene fade. */
export const Frame: React.FC<{ headline?: string; last?: boolean; children?: React.ReactNode }> = ({ headline, last, children }) => {
  const frame = useCurrentFrame();
  const durationInFrames = React.useContext(SceneLen);
  const fadeIn = ramp(frame, 0, 10);
  const fadeOut = last ? 1 : 1 - ramp(frame, durationInFrames - 8, durationInFrames);
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: FONT, color: C.fg }}>
      <div style={{ position: "absolute", left: 60, top: 0, bottom: 0, borderLeft: `1px dashed ${C.line}`, opacity: 0.5 }} />
      <div style={{ position: "absolute", right: 60, top: 0, bottom: 0, borderLeft: `1px dashed ${C.line}`, opacity: 0.5 }} />
      <div style={{ position: "absolute", left: 100, right: 100, top: 36, height: 64, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Wordmark size={44} />
        <Tag>Testnet</Tag>
      </div>
      <div style={{ position: "absolute", left: 100, right: 100, top: 128, bottom: 80, display: "flex", flexDirection: "column", gap: 32, opacity: Math.min(fadeIn, fadeOut) }}>
        {headline ? (
          <div style={{ fontSize: 64, fontWeight: 500, letterSpacing: "-0.02em", lineHeight: 1.1, opacity: ramp(frame, 2, 16), translate: `0px ${(1 - ramp(frame, 2, 16)) * 20}px` }}>
            {headline}
          </div>
        ) : null}
        {children}
      </div>
    </AbsoluteFill>
  );
};

export const Reveal: React.FC<{ at: number; children: React.ReactNode; style?: React.CSSProperties; dy?: number }> = ({ at, children, style, dy = 24 }) => {
  const { r } = useScene();
  const v = r(at, at + 0.06);
  return <div style={{ ...style, opacity: v, translate: `0px ${(1 - v) * dy}px` }}>{children}</div>;
};

export const Card: React.FC<{ children: React.ReactNode; style?: React.CSSProperties; active?: boolean; tone?: "up" | "down" | "accent" }> = ({ children, style, active, tone }) => {
  const border = tone === "up" ? `2px solid ${C.up}` : tone === "down" ? `2px solid ${C.down}` : active || tone === "accent" ? `2px solid ${C.accent}` : `1px dashed ${C.line}`;
  const bg = tone === "up" ? C.upSoft : active || tone === "accent" ? C.accentSoft : C.s1;
  return <div style={{ background: bg, border, padding: 28, ...style }}>{children}</div>;
};

export const Arrow: React.FC<{ x: number; y: number; scale?: number }> = ({ x, y, scale = 1 }) => (
  <svg width={56} height={56} viewBox="0 0 24 24" style={{ position: "absolute", left: 0, top: 0, translate: `${x}px ${y}px`, scale, filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.6))" }}>
    <path d="M4 2 L4 19 L8.5 15 L11.5 22 L14.5 20.7 L11.6 14 L17.5 14 Z" fill="#fff" stroke="#000" strokeWidth={1.2} />
  </svg>
);

export const Check: React.FC<{ size?: number; color?: string }> = ({ size = 36, color = C.up }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="square">
    <path d="M4 12.5 L10 18 L20 6.5" />
  </svg>
);

export const Num: React.FC<{ n: string; state: "done" | "active" | "locked" }> = ({ n, state }) => (
  <span style={{ flex: "none", width: 52, height: 52, display: "grid", placeItems: "center", fontSize: 30, fontWeight: 600, border: state === "active" ? `1px solid ${C.accent}` : `1px dashed ${C.line2}`, background: state === "active" ? C.accent : "transparent", color: state === "active" ? "#0f0f0f" : state === "done" ? C.up : C.muted }}>
    {state === "done" ? <Check size={30} /> : n}
  </span>
);

export const Btn: React.FC<{ children: React.ReactNode; press?: number; primary?: boolean; style?: React.CSSProperties }> = ({ children, press = 0, primary = true, style }) => (
  <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 12, padding: "0 40px", height: 88, fontSize: 36, fontWeight: 600, background: primary ? C.accent : "transparent", color: primary ? "#0f0f0f" : C.fg, border: primary ? `1px solid ${C.accent}` : `1px dashed ${C.line2}`, scale: 1 - 0.05 * press, filter: `brightness(${1 - 0.25 * press})`, ...style }}>
    {children}
  </div>
);

type Pt = [number, number];
export const pathUpTo = (pts: Pt[], t: number) => {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = lens.reduce((a, b) => a + b, 0);
  let left = t * total;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  let end: Pt = pts[0];
  for (let i = 0; i < lens.length; i++) {
    const frac = Math.min(1, left / lens[i]);
    end = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * frac, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * frac];
    d += ` L${end[0]} ${end[1]}`;
    left -= lens[i];
    if (left <= 0) break;
  }
  return { d, end };
};

/** Payoff of an Up claim: flat at -$2.55, rising, capped at +$5.45. */
export const PayoffChart: React.FC<{ t: number; width: number; height: number }> = ({ t, width, height }) => {
  const padL = 24;
  const padR = 24;
  const top = 50;
  const bottom = height - 50;
  const zeroY = top + (bottom - top) * (5.45 / 8);
  const x = (f: number) => padL + (width - padL - padR) * f;
  const pts: Pt[] = [[x(0), bottom], [x(0.4), bottom], [x(0.75), top], [x(1), top]];
  const { d, end } = pathUpTo(pts, t);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <line x1={padL} x2={width - padR} y1={zeroY} y2={zeroY} stroke={C.line2} strokeDasharray="8 8" strokeWidth={2} />
      <text x={x(1)} y={zeroY - 10} fontSize={28} fill={C.muted} textAnchor="end" fontFamily={FONT}>break-even</text>
      <path d={d} fill="none" stroke={C.accentHi} strokeWidth={5} />
      <circle cx={end[0]} cy={end[1]} r={10} fill={C.accentHi} />
      <text x={x(0)} y={bottom - 12} fontSize={28} fill={C.down} fontFamily={FONT} opacity={ramp(t, 0.05, 0.2)}>-$2.55 worst</text>
      <text x={x(1)} y={top - 14} fontSize={28} fill={C.up} textAnchor="end" fontFamily={FONT} opacity={ramp(t, 0.8, 0.95)}>+$5.45 best</text>
    </svg>
  );
};
