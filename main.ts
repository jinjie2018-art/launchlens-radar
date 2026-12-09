// LaunchLens — a token launch radar for make.fun's token-radar-01 bounty.
//
// Reads the sealed DefiLlama snapshot, prices every protocol that records no
// token of its own with the calibrated model in lib/model.ts, and writes the
// entry: board.json (the ranked board), data.js (the dashboard's data), the
// dashboard/ and screenshots/ copies, and dossier.json from the vendored
// make.fun library. Standard library only; no network; deterministic — two
// runs over the same snapshot write the same bytes.
//
// Run locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-kit/input/snapshot.json
// In the grader's container the snapshot is at /input and the output at /output.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

function flagValue(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at !== -1 && at + 1 < args.length) return args[at + 1]!;
  const glued = args.find((a) => a.startsWith(`--${name}=`));
  return glued === undefined ? fallback : glued.slice(name.length + 3);
}

const inputPath = flagValue('input', '/input');
const snapshotFile = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(snapshotFile)) {
  process.stderr.write(`launchlens: no snapshot at ${snapshotFile} — pass --input <snapshot.json|dir>\n`);
  process.exit(2);
}
const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotFile, 'utf8'));
const built = buildBoard(snapshot);
const issue = boardIssue(built.rows, snapshot);
if (issue !== null) {
  process.stderr.write(`launchlens: refusing to write a board the gate would refuse: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: built.rows })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(snapshot, built));

function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyTree(join(root, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyTree(join(root, 'screenshots'), join(outDir, 'screenshots'));
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`launchlens: screenshots/ holds ${shots.length} images — the entry needs 3 or 4\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`launchlens: bad screenshot name ${name}\n`);
    process.exit(1);
  }
}

// Written last, from the finished output, exactly as the scorer rebuilds it.
const dossier = buildDossier(outDir, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(outDir, 'dossier.json'), dossier);

process.stdout.write(
  `launchlens: ${snapshot.protocols.length} protocols read, ${built.candidateCount} pre-token candidates ranked, ` +
    `${snapshot.watchlist.length} watchlist protocols covered, ${built.liveSetAside} already trading set aside\n` +
    `launchlens: wrote board.json (${built.rows.length} rows), data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json to ${outDir}\n`,
);
