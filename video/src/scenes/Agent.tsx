import React from "react";
import { C } from "../theme";
import { Btn, Card, Check, Frame, Reveal, Tag, useScene } from "../ui";

const Row: React.FC<{ at: number; done: number; title: string; tag?: string; extra?: React.ReactNode }> = ({ at, done, title, tag, extra }) => {
  const { r } = useScene();
  const v = r(at, at + 0.05);
  return (
    <div style={{ opacity: v, translate: `0px ${(1 - v) * 20}px`, background: C.s1, border: `1px dashed ${C.line}`, padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 34 }}>
        <span style={{ width: 40, height: 40, display: "grid", placeItems: "center", opacity: done }}><Check size={40} /></span>
        <span style={{ flex: 1 }}>{title}</span>
        {tag ? <Tag color={C.accentHi}>{tag}</Tag> : null}
      </div>
      {extra}
    </div>
  );
};

export const Agent: React.FC<{ headline: string }> = ({ headline }) => {
  const { r } = useScene();
  const tick = (a: number) => r(a + 0.04, a + 0.07);
  return (
    <Frame headline={headline}>
      <div style={{ display: "flex", gap: 32, flex: 1 }}>
        <div style={{ width: 520, display: "flex", flexDirection: "column", gap: 24 }}>
          <Card style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ fontSize: 28, color: C.muted }}>Agent</div>
            <div style={{ fontSize: 40, fontWeight: 600 }}>Protect my USD/IDR budget</div>
            <Btn press={r(0.08, 0.1) * (1 - r(0.12, 0.14))} style={{ alignSelf: "flex-start" }}>Run agent</Btn>
          </Card>
          <Reveal at={0.2}><Card><div style={{ fontSize: 28, color: C.muted }}>Data paid</div><div style={{ fontSize: 56, fontWeight: 600 }}>$0.01</div></Card></Reveal>
          <Reveal at={0.52}><Card><div style={{ fontSize: 28, color: C.muted }}>Written to Hedera</div><div style={{ fontSize: 56, fontWeight: 600 }}>#1149</div></Card></Reveal>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
          <Row at={0.16} done={tick(0.16)} title="Paid $0.01 for price data over x402" tag="x402" />
          <Row at={0.3} done={tick(0.3)} title="The model chose Up and explained why" extra={
            <div style={{ fontSize: 28, color: C.fg2, lineHeight: 1.35, opacity: r(0.34, 0.4) }}>
              LONG edge 2.0% of fair, within normal insurance cost; ~6.9d to expiry; hedging declared exposure with room toward upper band.
            </div>} />
          <Row at={0.5} done={tick(0.5)} title="Decision written to Hedera (message #1149)" tag="HCS" />
          <Row at={0.65} done={tick(0.65)} title="Safety rules checked" />
          <Row at={0.8} done={tick(0.8)} title="Order waiting for you" />
        </div>
      </div>
    </Frame>
  );
};
