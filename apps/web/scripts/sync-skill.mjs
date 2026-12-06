// Copies skills/hedgent to apps/web/public so the site serves it.
// Relative links are rewritten for the served copies; the repo originals keep repo-relative links.
// Set SKILL_SITE_ORIGIN (for example https://hedgent.example) to make /skill-references links absolute.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const src = join(root, 'skills/hedgent');
const pub = join(root, 'apps/web/public');
const origin = (process.env.SKILL_SITE_ORIGIN ?? '').replace(/\/$/, '');
const GH = 'https://github.com/nesu-code/Hedgent/blob/main';

const rewrite = (text) =>
  text
    // repo docs and files above the skill folder -> GitHub
    .replaceAll(/\]\((?:\.\.\/){2,3}([^)#]+?)(#[^)]*)?\)/g, (_, p, h = '') => `](${GH}/${p}${h})`)
    // sibling reference files
    .replaceAll(/\]\((?:references\/)([^)]+)\)/g, `](${origin}/skill-references/$1)`)
    .replaceAll(/\]\((?!https?:|\/|#)([a-z-]+\.md)(#[^)]*)?\)/g, (_, f, h = '') => `](${origin}/skill-references/${f}${h})`);

const main = rewrite(readFileSync(join(src, 'SKILL.md'), 'utf8'));
for (const out of ['skills.md', 'skill.md', '.well-known/skills/default/skill.md']) {
  const file = join(pub, out);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, main);
}

const refDir = join(pub, 'skill-references');
rmSync(refDir, { recursive: true, force: true });
mkdirSync(refDir, { recursive: true });
for (const f of readdirSync(join(src, 'references'))) {
  writeFileSync(join(refDir, f), rewrite(readFileSync(join(src, 'references', f), 'utf8')));
}
console.log(`skill synced to ${pub} (${origin || 'root-relative links'})`);
