import React from "react";
import { C, FONT } from "../theme";
import { Arrow, Btn, Card, Check, Frame, Reveal, Tag, useScene } from "../ui";
import { interpolate } from "remotion";

export const Approve: React.FC<{ headline: string }> = ({ headline }) => {
  const { p, r } = useScene();
  const press = r(0.5, 0.53) * (1 - r(0.56, 0.6));
  const approved = p > 0.53;
  const secs = Math.round(interpolate(p, [0.05, 0.53], [60, 41], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const bar = interpolate(p, [0.05, 0.53], [1, 0.68], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const cx = interpolate(p, [0.3, 0.5], [320, 150], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const cy = interpolate(p, [0.3, 0.5], [220, 50], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <Frame headline={headline}>
      <Reveal at={0.05}>
        <Card tone="accent" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Tag color={C.accentHi}>Approval needed</Tag>
            <span style={{ fontSize: 36, color: secs < 45 ? C.warn : C.fg }}>expires in 0:{String(secs).padStart(2, "0")}</span>
          </div>
          <div style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.25 }}>The agent wants to buy 1 Up claim for $0.32.</div>
          <div style={{ fontSize: 36, color: C.fg2 }}>You are the human in the loop.</div>
          <div style={{ height: 10, background: C.s3 }}><div style={{ height: 10, width: `${bar * 100}%`, background: C.accent }} /></div>
          <div style={{ display: "flex", gap: 24, alignItems: "center" }}>
            <div style={{ position: "relative" }}>
              <Btn press={press}>{approved ? "Approving..." : "Approve"}</Btn>
              <Arrow x={cx} y={cy} scale={1 - 0.15 * press} />
            </div>
            <Btn primary={false}>Reject</Btn>
          </div>
        </Card>
      </Reveal>
      <Reveal at={0.66} style={{ display: "flex" }}>
        <Card tone="up" style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 44, fontWeight: 600, color: C.up }}><Check size={48} />Bought. See the transaction on HashScan</div>
          <div style={{ fontSize: 30, fontFamily: FONT, wordBreak: "break-all", color: C.fg2 }}>0xe7a36fcdb55da912fb2ad406e6cdb2916ff45501c3de635fa2f8e3e8a3c21c9</div>
          <div style={{ fontSize: 32, color: C.fg }}>HCS message 1121 · on Hedera</div>
        </Card>
      </Reveal>
    </Frame>
  );
};
