import React from "react";
import { C } from "../theme";
import { Card, Frame, Num, PayoffChart, Reveal, useScene } from "../ui";

type St = "done" | "active" | "locked";

const Step: React.FC<{ n: string; title: string; sum: string; state: St }> = ({ n, title, sum, state }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 20, padding: "18px 22px", height: 132, boxSizing: "border-box", background: C.s1, border: state === "active" ? `2px solid ${C.accent}` : `1px dashed ${C.line}`, opacity: state === "locked" ? 0.5 : 1 }}>
    <Num n={n} state={state} />
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <div style={{ fontSize: 32, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: 28, color: state === "done" ? C.fg : C.muted }}>{sum}</div>
    </div>
  </div>
);

const Pick: React.FC<{ title: string; sub: string; right?: string; on: number; tone?: "up" }> = ({ title, sub, right, on, tone }) => (
  <div style={{ flex: "none", height: 200, boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 10, padding: "22px 28px", background: on > 0.5 ? (tone === "up" ? C.upSoft : C.accentSoft) : C.s2, border: on > 0.5 ? `2px solid ${tone === "up" ? C.up : C.accent}` : `1px dashed ${C.line2}`, color: tone === "up" && on > 0.5 ? C.up : C.fg }}>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 40, fontWeight: 600 }}><span>{title}</span><span>{right}</span></div>
    <div style={{ fontSize: 28, color: C.fg2 }}>{sub}</div>
  </div>
);

export const Try: React.FC<{ headline: string }> = ({ headline }) => {
  const { p, r } = useScene();
  const stage = p < 0.3 ? 1 : p < 0.55 ? 2 : p < 0.72 ? 3 : 4;
  const st = (n: number): St => (stage > n ? "done" : stage === n ? "active" : "locked");
  const panel = (lo: number, hi: number) => Math.min(r(lo, lo + 0.04), 1 - r(hi - 0.03, hi));
  const pick1 = r(0.14, 0.17);
  const pick2 = r(0.4, 0.43);
  const amt = r(0.62, 0.65);
  return (
    <Frame headline={headline}>
      <div style={{ display: "flex", gap: 32, flex: 1 }}>
        <div style={{ width: 640, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
            {[1, 2, 3, 4].map((n) => (
              <div key={n} style={{ height: 8, background: stage > n ? C.up : stage === n ? C.accent : C.s3 }} />
            ))}
          </div>
          <Step n="1" title="Pick a price" sum={stage > 1 ? "USD/IDR 18,410" : "What do you worry about?"} state={st(1)} />
          <Step n="2" title="Up or Down" sum={stage > 2 ? "Up" : "Which way hurts?"} state={st(2)} />
          <Step n="3" title="How much" sum={stage > 3 ? "Cover $50" : "Pick an amount"} state={st(3)} />
          <Step n="4" title="See the deal" sum={stage > 3 ? "You pay $2.55" : "Fee and payoff"} state={st(4)} />
        </div>
        <div style={{ flex: 1, position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", gap: 20, opacity: panel(0.02, 0.3) }}>
            <Pick title="USD/IDR" right="Rp 18,410" sub="Will the rupiah weaken?" on={pick1} />
            <Pick title="HBAR/USD" right="$0.0488" sub="Will HBAR move?" on={0} />
            <Pick title="BTC/USD" right="$45,102" sub="Will bitcoin move?" on={0} />
          </div>
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", gap: 20, opacity: panel(0.3, 0.55) }}>
            <Pick title="Up" right="↑" sub="USD/IDR goes up. For you: the rupiah slips." on={pick2} tone="up" />
            <Pick title="Down" right="↓" sub="USD/IDR goes down." on={0} />
          </div>
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", gap: 20, opacity: Math.min(r(0.55, 0.6), 1) }}>
            <div style={{ display: "flex", gap: 16 }}>
              {["$10", "$50", "$100"].map((a) => (
                <div key={a} style={{ flex: 1, height: 88, display: "grid", placeItems: "center", fontSize: 40, fontWeight: 600, background: a === "$50" && amt > 0.5 ? C.accentSoft : C.s2, border: a === "$50" && amt > 0.5 ? `2px solid ${C.accent}` : `1px dashed ${C.line2}` }}>{a}</div>
              ))}
            </div>
            <Reveal at={0.72} style={{ flex: 1, display: "flex" }}>
              <Card active style={{ flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
                <div style={{ fontSize: 36, color: C.fg2 }}>Cover $50 against USD/IDR going up</div>
                <div style={{ display: "flex", gap: 24 }}>
                  <div style={{ flex: 1 }}><div style={{ fontSize: 28, color: C.muted }}>You pay</div><div style={{ fontSize: 56, fontWeight: 600 }}>$2.55</div></div>
                  <div style={{ flex: 1.4 }}><div style={{ fontSize: 28, color: C.muted }}>Best case</div><div style={{ fontSize: 56, fontWeight: 600, color: C.up }}>+$5.45 <span style={{ fontSize: 32 }}>(3.1x)</span></div></div>
                  <div style={{ flex: 1 }}><div style={{ fontSize: 28, color: C.muted }}>Worst case</div><div style={{ fontSize: 56, fontWeight: 600, color: C.down }}>-$2.55</div></div>
                </div>
                <PayoffChart t={r(0.76, 0.92)} width={980} height={330} />
              </Card>
            </Reveal>
          </div>
        </div>
      </div>
    </Frame>
  );
};
