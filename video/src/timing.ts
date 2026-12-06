import narration from "../narration.json";

export const FPS = 30;
export const INTRO = 15; // 0.5 s silent
export const TAIL = 30; // 1.0 s
export const PAD = 12; // 0.4 s after each line

export type Narration = { id: string; text: string; onScreen: string };
export type SceneTiming = { id: string; frames: number; audio: boolean };
export type DemoProps = { scenes: SceneTiming[] };
export type Manifest = Record<string, number>;

export const items = narration as Narration[];

export const estimateSeconds = (text: string) =>
  text.trim().split(/\s+/).length / 2.5;

export const buildTiming = (manifest: Manifest | null): SceneTiming[] =>
  items.map((n) => {
    const real = manifest?.[n.id];
    const sec = typeof real === "number" && real > 0 ? real : estimateSeconds(n.text);
    return {
      id: n.id,
      frames: Math.ceil(sec * FPS) + PAD,
      audio: typeof real === "number" && real > 0,
    };
  });

export const totalFrames = (scenes: SceneTiming[]) =>
  INTRO + scenes.reduce((a, s) => a + s.frames, 0) + TAIL;
