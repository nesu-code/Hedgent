import React from "react";
import { interpolate } from "remotion";
import { C } from "../theme";
import { Card, Frame, Reveal, Tag, useScene } from "../ui";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

export const Hook: React.FC<{ headline: string }> = ({ headline }) => {
  const { p, r } = useScene();
  const bill = interpolate(p, [0.18, 0.4], [0, 14400], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <Frame headline={headline}>
      <div style={{ display: "flex", gap: 32, flex: 1, alignItems: "stretch" }}>
        <Card style={{ width: 760, display: "flex", flexDirection: "column", gap: 24, justifyContent: "center" }}>
          <Reveal at={0.08}><Tag>Your AI bill</Tag></Reveal>
          <Reveal at={0.12} style={{ fontSize: 44, color: C.fg2 }}>40 seats x $30 x 12</Reveal>
          <div style={{ fontSize: 124, fontWeight: 600, letterSpacing: "-0.03em", color: C.fg, opacity: r(0.16, 0.2) }}>${fmt(bill)}</div>
          <Reveal at={0.4} style={{ fontSize: 40, color: C.muted }}>a year, in dollars</Reveal>
        </Card>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 24, justifyContent: "center" }}>
          <Reveal at={0.45} style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 40 }}>
            <Tag>USD/IDR</Tag><span style={{ fontSize: 56, fontWeight: 600 }}>18,410</span>
            <span style={{ color: C.down, fontSize: 40 }}>rupiah slips</span>
          </Reveal>
          <Card style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ fontSize: 36, color: C.fg2 }}>At 18,400 per dollar</div>
            <div style={{ background: C.s3, height: 28, width: 760 * r(0.5, 0.62) }} />
            <div style={{ fontSize: 56, fontWeight: 600 }}>Rp 265 million</div>
          </Card>
          <Card tone="accent" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ fontSize: 36, color: C.fg2 }}>At 20,000 per dollar</div>
            <div style={{ background: C.accent, height: 28, width: 800 * r(0.62, 0.76) }} />
            <div style={{ fontSize: 56, fontWeight: 600 }}>Rp 288 million</div>
          </Card>
        </div>
      </div>
    </Frame>
  );
};
