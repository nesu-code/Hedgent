import React from "react";
import { C } from "../theme";
import { Card, Frame, Reveal } from "../ui";

const Box: React.FC<{ children: React.ReactNode; color?: string }> = ({ children, color = C.fg }) => (
  <div style={{ padding: "18px 36px", border: `1px dashed ${C.line2}`, background: C.s2, fontSize: 52, fontWeight: 600, color }}>{children}</div>
);

const facts = [
  { at: 0.12, t: "Claims are native Hedera tokens" },
  { at: 0.5, t: "Every claim is backed by USDC in the contract" },
  { at: 0.7, t: "Settlement by a publisher quorum, anyone can relay" },
];

export const Hedera: React.FC<{ headline: string }> = ({ headline }) => (
  <Frame headline={headline}>
    <Reveal at={0.3} style={{ display: "flex", alignItems: "center", gap: 28, justifyContent: "center", padding: "10px 0" }}>
      <Box color={C.up}>1 Up</Box><span style={{ fontSize: 56 }}>+</span><Box color={C.down}>1 Down</Box>
      <span style={{ fontSize: 56 }}>=</span><Box>$1 USDC locked</Box>
    </Reveal>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 24 }}>
      {facts.map((f) => (
        <Reveal key={f.t} at={f.at} style={{ display: "flex" }}>
          <Card style={{ flex: 1, display: "flex", alignItems: "center", fontSize: 44, fontWeight: 600, lineHeight: 1.25, minHeight: 300 }}>{f.t}</Card>
        </Reveal>
      ))}
    </div>
  </Frame>
);
