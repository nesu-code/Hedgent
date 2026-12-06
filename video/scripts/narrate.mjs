// Generates public/narration/<id>.mp3 for every item in narration.json using the
// ElevenLabs CLI (`elevenlabs`, logged in via OAuth), then measures each file with
// ffprobe and writes public/narration/manifest.json ({ id: seconds }).
//
//   npm run narrate                 skips files that already exist
//   npm run narrate -- --force      regenerate everything
//
// ELEVENLABS_VOICE_ID is required (no default voice).
// ELEVENLABS_MODEL_ID is passed as --model-id (default eleven_v4).
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public", "narration");
const voiceId = process.env.ELEVENLABS_VOICE_ID;
const modelId = process.env.ELEVENLABS_MODEL_ID || "eleven_v4";
const force = process.argv.includes("--force");
const ffprobe = process.env.FFPROBE || (existsSync("/opt/homebrew/bin/ffprobe") ? "/opt/homebrew/bin/ffprobe" : "ffprobe");

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (!voiceId) {
  fail("Set ELEVENLABS_VOICE_ID to the voice you want, for example: ELEVENLABS_VOICE_ID=<id> npm run narrate");
}
if (spawnSync("elevenlabs", ["--version"], { stdio: "ignore" }).error) {
  fail("The `elevenlabs` CLI was not found on PATH. Install it and log in, then run `npm run narrate` again.");
}
if (spawnSync(ffprobe, ["-version"], { stdio: "ignore" }).error) {
  fail(`ffprobe not found (${ffprobe}). Install ffmpeg or set FFPROBE to its path.`);
}

const items = JSON.parse(readFileSync(join(root, "narration.json"), "utf8"));
mkdirSync(outDir, { recursive: true });

const synth = (id, text) =>
  new Promise((resolve, reject) => {
    const file = join(outDir, `${id}.mp3`);
    const tmp = `${file}.part`;
    const args = ["text-to-speech", "convert", "--voice-id", voiceId, "--text", text, "--format", "raw", "--model-id", modelId];
    const child = spawn("elevenlabs", args, { stdio: ["ignore", "pipe", "pipe"] });
    const sink = createWriteStream(tmp);
    let err = "";
    child.stdout.pipe(sink);
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      sink.end(() => {
        if (code !== 0 || statSync(tmp).size < 1000) {
          rmSync(tmp, { force: true });
          reject(new Error(`elevenlabs exited with ${code} for "${id}": ${err.trim().slice(0, 400)}`));
        } else {
          rmSync(file, { force: true });
          writeFileSync(file, readFileSync(tmp));
          rmSync(tmp, { force: true });
          resolve(file);
        }
      });
    });
  });

const duration = (file) => {
  const r = spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { encoding: "utf8" });
  const sec = parseFloat(r.stdout);
  if (!Number.isFinite(sec)) fail(`ffprobe could not read ${file}`);
  return Math.round(sec * 1000) / 1000;
};

const manifest = {};
for (const { id, text } of items) {
  const file = join(outDir, `${id}.mp3`);
  if (force || !existsSync(file)) {
    console.log(`narrating ${id} (voice ${voiceId})`);
    await synth(id, text).catch((e) => fail(e.message));
  } else {
    console.log(`keeping ${id} (exists)`);
  }
  manifest[id] = duration(file);
}
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("wrote manifest.json", manifest);
