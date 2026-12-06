import React from "react";
import { Easing, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { C, FONT } from "../theme";
import { CONTRACT_URL, TOPIC_URL, TX_URL } from "../proof";
import { Frame, ramp, useScene } from "../ui";

const IMG_W = 1568;
const IMG_H = 755;
const VW = 1720; // viewport width
const BAR_H = 104;
const CARD_H = 790;
const VH = CARD_H - BAR_H;

type Key = { t: number; fx: number; fy: number; z: number };
type Ring = { x: number; y: number; w: number; h: number; at: number };
type Cap = { from: number; to: number; text: string };
type ShotDef = { src: string; url: string; keys: Key[]; rings: Ring[]; caps: Cap[] };

const io = Easing.inOut(Easing.cubic);
const cam = (q: number, ks: Key[], f: "fx" | "fy" | "z") =>
  interpolate(q, ks.map((k) => k.t), ks.map((k) => k[f]), { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: io });

/** One framed browser card; q is the shot's own progress 0..1. */
const Shot: React.FC<{ def: ShotDef; q: number; opacity: number }> = ({ def, q, opacity }) => {
  const frame = useCurrentFrame();
  const z = cam(q, def.keys, "z");
  const S = (VW / IMG_W) * z;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const tx = clamp(VW / 2 - cam(q, def.keys, "fx") * S, VW - IMG_W * S, 0);
  const ty = clamp(VH / 2 - cam(q, def.keys, "fy") * S, VH - IMG_H * S, 0);
  const cap = def.caps.find((c) => q >= c.from && q < c.to);
  return (
    <div style={{ position: "absolute", inset: 0, opacity, display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ height: 64, fontSize: 48, fontWeight: 600, color: C.fg, display: "flex", alignItems: "center", gap: 18 }}>
        <span style={{ width: 16, height: 16, background: C.accent }} />
        {cap ? <span style={{ opacity: ramp(q, cap.from, cap.from + 0.04) }}>{cap.text}</span> : null}
      </div>
      <div style={{ height: CARD_H, background: C.s1, border: `1px dashed ${C.line2}`, display: "flex", flexDirection: "column" }}>
        <div style={{ height: BAR_H, boxSizing: "border-box", padding: "0 24px", display: "flex", alignItems: "center", background: C.s2, borderBottom: `1px dashed ${C.line}` }}>
          <div style={{ fontFamily: FONT, fontSize: 28, letterSpacing: "-0.04em", color: C.fg2, wordBreak: "break-all", lineHeight: 1.25 }}>{def.url}</div>
        </div>
        <div style={{ position: "relative", width: VW, height: VH, overflow: "hidden", background: "#fff" }}>
          <div style={{ position: "absolute", left: 0, top: 0, width: IMG_W, height: IMG_H, transformOrigin: "0 0", translate: `${tx}px ${ty}px`, scale: S }}>
            <Img src={staticFile(def.src)} style={{ width: IMG_W, height: IMG_H, display: "block" }} />
            {def.rings.map((r, i) => {
              const v = ramp(q, r.at, r.at + 0.05);
              const pulse = 0.6 + 0.4 * Math.sin(frame / 6 + i);
              const pad = 4 + (1 - v) * 14;
              return (
                <div key={i} style={{ position: "absolute", left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, border: "3px solid #d2582b", borderRadius: 2, opacity: v, boxShadow: `0 0 ${10 * pulse}px 2px rgba(210,88,43,${0.7 * pulse})` }} />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

const txShot: ShotDef = {
  src: "proof/hashscan-transaction.jpg",
  url: TX_URL,
  keys: [
    { t: 0, fx: 784, fy: 377, z: 1 },
    { t: 0.1, fx: 300, fy: 195, z: 2.4 },
    { t: 0.4, fx: 330, fy: 195, z: 2.4 },
    { t: 0.5, fx: 1000, fy: 270, z: 2.2 },
    { t: 0.62, fx: 1130, fy: 350, z: 2.3 },
    { t: 1, fx: 1150, fy: 360, z: 2.4 },
  ],
  rings: [
    { x: 121, y: 164, w: 51, h: 20, at: 0.12 },
    { x: 1053, y: 209, w: 68, h: 18, at: 0.45 },
    { x: 1053, y: 377, w: 148, h: 25, at: 0.66 },
  ],
  caps: [
    { from: 0, to: 0.55, text: "Transaction succeeded on Hedera testnet" },
    { from: 0.55, to: 1.01, text: "USDC out, Up claim in" },
  ],
};

const msgShot: ShotDef = {
  src: "proof/hashscan-messages.jpg",
  url: TOPIC_URL,
  keys: [
    { t: 0, fx: 784, fy: 377, z: 1 },
    { t: 0.3, fx: 784, fy: 280, z: 1.15 },
    { t: 1, fx: 784, fy: 285, z: 1.25 },
  ],
  rings: [{ x: 40, y: 232, w: 1488, h: 94, at: 0.3 }],
  caps: [{ from: 0, to: 1.01, text: "Agent decisions anchored on HCS" }],
};

const contractShot: ShotDef = {
  src: "proof/hashscan-contract.jpg",
  url: CONTRACT_URL,
  keys: [
    { t: 0, fx: 784, fy: 377, z: 1 },
    { t: 0.3, fx: 300, fy: 250, z: 2.6 },
    { t: 1, fx: 310, fy: 248, z: 2.8 },
  ],
  rings: [
    { x: 240, y: 165, w: 42, h: 16, at: 0.25 },
    { x: 297, y: 318, w: 43, h: 14, at: 0.5 },
  ],
  caps: [{ from: 0, to: 1.01, text: "Contract verified: full match" }],
};

export const ProofTx: React.FC = () => {
  const { p } = useScene();
  return (
    <Frame>
      <div style={{ position: "relative", flex: 1 }}>
        <Shot def={txShot} q={p} opacity={1} />
      </div>
    </Frame>
  );
};

export const ProofHcs: React.FC = () => {
  const { p, r } = useScene();
  const split = 0.5;
  const swap = r(split - 0.03, split + 0.02);
  return (
    <Frame>
      <div style={{ position: "relative", flex: 1 }}>
        <Shot def={msgShot} q={Math.min(1, p / split)} opacity={1 - swap} />
        <Shot def={contractShot} q={Math.max(0, (p - split) / (1 - split))} opacity={swap} />
      </div>
    </Frame>
  );
};
