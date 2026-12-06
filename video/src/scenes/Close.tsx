import React from "react";
import { C } from "../theme";
import { Frame, Reveal, Tag, Wordmark } from "../ui";

export const Close: React.FC<{ headline: string }> = ({ headline }) => (
  <Frame last>
    <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 28, textAlign: "center" }}>
      <Reveal at={0.0}><Wordmark size={170} /></Reveal>
      <Reveal at={0.08} style={{ fontSize: 48 }}>Price protection for people and AI agents.</Reveal>
      <Reveal at={0.2} style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center", fontSize: 38, color: C.fg2 }}>
        <Tag color={C.warn}>{headline}</Tag>
        <span>The counterparty is ours today.</span>
        <span>The contracts are unaudited.</span>
      </Reveal>
      <Reveal at={0.45} style={{ fontSize: 68, fontWeight: 600, color: C.accentHi, marginTop: 10 }}>usehedgent.pages.dev</Reveal>
    </div>
  </Frame>
);
