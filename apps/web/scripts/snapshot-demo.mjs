#!/usr/bin/env node
// Record the read-only Hedgent API as static JSON under public/demo/, for the hosted site to fall back on.
// Usage: pnpm --filter @hedgent/web snapshot   (SNAPSHOT_API=http://localhost:3001 by default)
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.SNAPSHOT_API ?? 'http://localhost:3001').replace(/\/$/, '');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'demo');
const MAX_POINTS = 400;

async function get(path) {
  const res = await fetch(API + path);
  if (!res.ok) return null;
  return res.json();
}

/** Keep at most MAX_POINTS evenly spaced readings, always including the first and last. */
function thin(points) {
  if (points.length <= MAX_POINTS) return points;
  const out = [];
  for (let i = 0; i < MAX_POINTS; i++) out.push(points[Math.round((i * (points.length - 1)) / (MAX_POINTS - 1))]);
  return out;
}

const files = {}; // api path (lowercase) -> file name
const skipped = [];
async function save(path, name, data) {
  await writeFile(join(OUT, name), JSON.stringify(data));
  files[path.toLowerCase()] = name;
}
async function capture(path, name, transform = (d) => d) {
  const data = await get(path);
  if (data === null) return skipped.push(path), null;
  await save(path, name, transform(data));
  return data;
}

await mkdir(OUT, { recursive: true });
for (const f of await readdir(OUT)) await rm(join(OUT, f));

const marketsBody = await capture('/v1/markets', 'markets.json');
if (!marketsBody) throw new Error(`Cannot read ${API}/v1/markets. Is the server running?`);
const markets = marketsBody.markets;

const index = await capture('/v1/index', 'index-latest.json');
const hashes = new Set([index?.evidenceHash, ...markets.map((m) => m.index?.evidenceHash)].filter(Boolean));
for (const h of hashes) await capture(`/v1/index/evidence/${h}`, `evidence-${h.toLowerCase()}.json`);

const series = [...new Set(markets.map((m) => m.seriesId))];
for (const id of series) {
  await capture(`/v1/index/history/${id}`, `history-${id}.json`, (d) => ({ ...d, points: thin(d.points ?? []) }));
  await capture(`/v1/proof/${id}`, `proof-${id}.json`);
}
await capture('/v1/runway', 'runway.json');
await capture('/v1/books', 'books.json');
await capture('/v1/agents', 'agents.json');
for (const m of markets) {
  await capture(`/v1/markets/${m.address}/trades`, `trades-${m.address.toLowerCase()}.json`);
  await capture(`/v1/book/${m.address}`, `book-${m.address.toLowerCase()}.json`);
  if (m.version === 3) await capture(`/v1/settlement/${m.address}`, `settlement-${m.address.toLowerCase()}.json`);
}

await writeFile(join(OUT, 'index.json'), JSON.stringify({ capturedAt: Math.floor(Date.now() / 1000), source: 'GET /v1 (read-only)', files }, null, 1));
console.log(`Wrote ${Object.keys(files).length} files to ${OUT}`);
if (skipped.length) console.log(`No data (skipped): ${skipped.join(', ')}`);
