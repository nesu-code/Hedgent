import React from "react";
import { C, FONT } from "../theme";
import { Arrow, Btn, Card, Frame, Reveal, useScene } from "../ui";
import { interpolate } from "remotion";

const cards = [
  { at: 0.12, t: "MCP server", s: "read-only tools: markets, prices, quotes" },
  { at: 0.3, t: "Agent Skill", s: "skills/hedgent/SKILL.md" },
  { at: 0.48, t: "REST API", s: "GET /v1/markets" },
];

export const Agents: React.FC<{ headline: string }> = ({ headline }) => {
  const { p, r } = useScene();
  const press = r(0.8, 0.83) * (1 - r(0.86, 0.9));
  const copied = p > 0.83;
  const cx = interpolate(p, [0.66, 0.8], [420, 330], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const cy = interpolate(p, [0.66, 0.8], [200, 40], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <Frame headline={headline}>
      <div style={{ display: "flex", gap: 28 }}>
        {cards.map((c) => (
          <Reveal key={c.t} at={c.at} style={{ flex: 1, display: "flex" }}>
            <Card style={{ flex: 1, display: "flex", flexDirection: "column", gap: 20, height: 330, boxSizing: "border-box" }}>
              <div style={{ fontSize: 48, fontWeight: 600 }}>{c.t}</div>
              <div style={{ fontSize: 30, fontFamily: FONT, color: C.accentHi, lineHeight: 1.35 }}>{c.s}</div>
            </Card>
          </Reveal>
        ))}
      </div>
      <Reveal at={0.62} style={{ display: "flex", justifyContent: "center", paddingTop: 30 }}>
        <div style={{ position: "relative" }}>
          <Btn press={press} style={{ height: 112, fontSize: 44, padding: "0 64px", background: copied ? C.up : C.accent, borderColor: copied ? C.up : C.accent }}>
            {copied ? "Copied" : "Copy prompt for your agent"}
          </Btn>
          <Arrow x={cx} y={cy} scale={1 - 0.15 * press} />
        </div>
      </Reveal>
    </Frame>
  );
};
