import React from "react";
import { C } from "../theme";
import { Card, Frame, Reveal } from "../ui";

const items = [
  { at: 0.12, k: "1", title: "Pay a small fee now", sub: "$2.55 to cover $50", color: C.fg },
  { at: 0.3, k: "2", title: "Price moves against you", sub: "You get paid, up to +$5.45", color: C.up },
  { at: 0.5, k: "3", title: "The fee is the most you lose", sub: "Worst case -$2.55", color: C.down },
  { at: 0.7, k: "4", title: "Nobody is liquidated", sub: "Claims are fully backed by USDC", color: C.fg },
];

export const Product: React.FC<{ headline: string }> = ({ headline }) => (
  <Frame headline={headline}>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr", gap: 28, flex: 1 }}>
      {items.map((it) => (
        <Reveal key={it.k} at={it.at} style={{ display: "flex" }}>
          <Card style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18 }}>
            <div style={{ fontSize: 28, color: C.accentHi, fontWeight: 600 }}>0{it.k}</div>
            <div style={{ fontSize: 48, fontWeight: 600, lineHeight: 1.15 }}>{it.title}</div>
            <div style={{ fontSize: 36, color: it.color }}>{it.sub}</div>
          </Card>
        </Reveal>
      ))}
    </div>
  </Frame>
);
