import React from "react";
import { Sequence, staticFile } from "remotion";
import { Audio } from "@remotion/media";
import { Frame, SceneLen } from "./ui";
import { DemoProps, INTRO, items, TAIL } from "./timing";
import { Hook } from "./scenes/Hook";
import { Product } from "./scenes/Product";
import { Try } from "./scenes/Try";
import { Agent } from "./scenes/Agent";
import { Acts } from "./scenes/Acts";
import { ProofHcs, ProofTx } from "./scenes/Proof";
import { Hedera } from "./scenes/Hedera";
import { Agents } from "./scenes/Agents";
import { Close } from "./scenes/Close";

const scenes: Record<string, React.FC<{ headline: string }>> = {
  hook: Hook, product: Product, try: Try, agent: Agent, acts: Acts, proof_tx: ProofTx, proof_hcs: ProofHcs, hedera: Hedera, agents: Agents, close: Close,
};

export const HedgentDemo: React.FC<DemoProps> = ({ scenes: timing }) => {
  let start = INTRO;
  return (
    <>
      <Sequence name="Intro" durationInFrames={INTRO}><Frame /></Sequence>
      {timing.map((t, i) => {
        const from = start;
        start += t.frames;
        const Scene = scenes[t.id];
        const last = i === timing.length - 1;
        return (
          <Sequence key={t.id} name={t.id} from={from} durationInFrames={t.frames + (last ? TAIL : 0)}>
            <SceneLen.Provider value={t.frames}><Scene headline={items[i].onScreen} /></SceneLen.Provider>
            {t.audio ? <Audio src={staticFile(`narration/${t.id}.mp3`)} /> : null}
          </Sequence>
        );
      })}
    </>
  );
};
