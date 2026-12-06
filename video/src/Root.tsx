import { CalculateMetadataFunction, Composition, staticFile } from "remotion";
import { HedgentDemo } from "./HedgentDemo";
import { buildTiming, DemoProps, FPS, Manifest, totalFrames } from "./timing";

const defaults: DemoProps = { scenes: buildTiming(null) };

// Reads public/narration/manifest.json (written by `npm run narrate`).
// Missing or broken manifest: silent render with estimated durations.
const calculateMetadata: CalculateMetadataFunction<DemoProps> = async () => {
  let manifest: Manifest | null = null;
  try {
    const res = await fetch(staticFile("narration/manifest.json"));
    if (res.ok) manifest = (await res.json()) as Manifest;
  } catch {
    manifest = null;
  }
  const scenes = buildTiming(manifest);
  return { durationInFrames: totalFrames(scenes), props: { scenes } };
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="HedgentDemo"
    component={HedgentDemo}
    durationInFrames={totalFrames(defaults.scenes)}
    fps={FPS}
    width={1920}
    height={1080}
    defaultProps={defaults}
    calculateMetadata={calculateMetadata}
  />
);
