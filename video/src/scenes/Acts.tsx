import React from "react";
import { C } from "../theme";
import { Card, Check, Frame, Reveal, Tag } from "../ui";
import { Row } from "./Agent";
import { useScene } from "../ui";

const Chip: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span style={{ border: `1px dashed ${C.line2}`, padding: "8px 22px", fontSize: 34, color: C.fg, background: C.s2 }}>{children}</span>
);

export const Acts: React.FC<{ headline: string }> = ({ headline }) => {
  const { r } = useScene();
  const tick = (a: number) => r(a + 0.04, a + 0.07);
  return (
    <Frame headline={headline}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Row at={0.1} done={tick(0.1)} title="Safety rules checked" />
        <Row at={0.22} done={tick(0.22)} title="Order is inside its limits" />
        <Row at={0.34} done={tick(0.34)} title="Order filled on Hedera" tag="Auto" />
      </div>
      <Reveal at={0.48} style={{ display: "flex" }}>
        <Card tone="up" style={{ flex: 1, display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 52, fontWeight: 600, color: C.up }}><Check size={56} />Bought 1 Up claim for $0.32</div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <Reveal at={0.58}><Chip>Max order $1.50</Chip></Reveal>
            <Reveal at={0.64}><Chip>Budget $5</Chip></Reveal>
            <Reveal at={0.7}><Chip>Safety rules checked</Chip></Reveal>
          </div>
          <Reveal at={0.82} style={{ fontSize: 30, color: C.muted, display: "flex", gap: 14, alignItems: "center" }}>
            <Tag color={C.warn}>Optional</Tag>Bigger orders can wait for a human
          </Reveal>
        </Card>
      </Reveal>
    </Frame>
  );
};
