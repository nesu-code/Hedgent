import React from "react";
import { C } from "../theme";
import { Card, Frame, Reveal } from "../ui";

const Box: React.FC<{ children: React.ReactNode; color?: string }> = ({ children, color = C.fg }) => (
  <div style={{ padding: "18px 36px", border: `1px dashed ${C.line2}`, background: C.s2, fontSize: 52, fontWeight: 600, color }}>{children}</div>
);

const facts = [
  { at: 0.14, span: 2, t: "Claims are native Hedera tokens" },
  { at: 0.5, span: 2, t: "Contracts verified on Sourcify" },
  { at: 0.64, span: 2, t: "3-of-N publisher quorum, anyone can relay" },
  { at: 0.76, span: 3, t: "Decisions anchored on HCS topic 0.0.11748945" },
  { at: 0.86, span: 3, t: "Data bought over x402 payments" },
];

export const Hedera: React.FC<{ headline: string }> = ({ headline }) => (
  <Frame headline={headline}>
    <Reveal at={0.28} style={{ display: "flex", alignItems: "center", gap: 28, justifyContent: "center", padding: "10px 0" }}>
      <Box color={C.up}>1 Up</Box><span style={{ fontSize: 56 }}>+</span><Box color={C.down}>1 Down</Box>
      <span style={{ fontSize: 56 }}>=</span><Box>$1 USDC locked</Box>
    </Reveal>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 24, flex: 1 }}>
      {facts.map((f) => (
        <Reveal key={f.t} at={f.at} style={{ gridColumn: `span ${f.span}`, display: "flex" }}>
          <Card style={{ flex: 1, display: "flex", alignItems: "center", fontSize: 38, fontWeight: 600, lineHeight: 1.25 }}>{f.t}</Card>
        </Reveal>
      ))}
    </div>
  </Frame>
);
