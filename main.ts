// Token Radar entrypoint (Node 22, standard library only, deterministic output).
// Reads /input/snapshot.json (or --input), computes implied token launch valuations and concrete
// farming plans via lib/model.ts, writes /output/board.json and /output/data.js, copies dashboard/
// and screenshots/ to /output, and writes /output/dossier.json via vendor/makefun-board.ts.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot, serializeDataScript, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const PLAIN_IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readArg(name: string, fallback: string): string {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const prefix = `${flag}=`;
  const eq = process.argv.find((a) => a.startsWith(prefix));
  return eq === undefined ? fallback : eq.slice(prefix.length);
}

function copyDirectoryTree(srcDir: string, dstDir: string, relPrefix = ''): string[] {
  if (!existsSync(srcDir)) return [];
  mkdirSync(dstDir, { recursive: true });
  const names = readdirSync(srcDir).sort(byCodeUnit);
  const copied: string[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const srcPath = join(srcDir, name);
    const dstPath = join(dstDir, name);
    const st = statSync(srcPath);
    const rel = relPrefix ? `${relPrefix}/${name}` : name;
    if (st.isDirectory()) {
      copied.push(...copyDirectoryTree(srcPath, dstPath, rel));
    } else if (st.isFile()) {
      copyFileSync(srcPath, dstPath);
      copied.push(rel);
    }
  }
  return copied;
}

function assertZeroNetworkDashboard(dashDir: string, files: string[]): void {
  const urlRe = /https?:\/\//i;
  for (const rel of files) {
    if (!/\.(?:html|css|js|mjs|svg)$/i.test(rel)) continue;
    const text = readFileSync(join(dashDir, rel), 'utf8');
    if (urlRe.test(text)) {
      throw new Error(`dashboard/${rel} contains a network URL (http:// or https://)`);
    }
  }
}

const inputArg = readArg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: missing snapshot at ${inputFile}\n`);
  process.exit(2);
}

const outputDir = readArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const skipDossier = process.argv.includes('--skip-dossier');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const boardError = validateBoard(board, snapshot);
if (boardError !== null) {
  process.stderr.write(`token-radar: board validation failed: ${boardError}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });

// Write gate-compliant board.json (keep full deterministic rows with required keys)
const boardJsonRows = board.map((r) => ({
  slug: r.slug,
  name: r.name,
  rank: r.rank,
  implied_value_usd: r.implied_value_usd,
  farm_steps: r.farm_steps,
  category: r.category,
  chains: r.chains,
  tvl_usd: r.tvl_usd,
  change_7d: r.change_7d,
  listed_at: r.listed_at,
  in_watchlist: r.in_watchlist,
  tier: r.tier,
  token_status: r.token_status,
}));

writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ as_of: snapshot.as_of, rows: boardJsonRows })}\n`);
writeFileSync(join(outputDir, 'data.js'), serializeDataScript(radar));

const dashOut = join(outputDir, 'dashboard');
const dashCopied = copyDirectoryTree(join(ROOT_DIR, 'dashboard'), dashOut);
assertZeroNetworkDashboard(dashOut, dashCopied);
const shotCopied = copyDirectoryTree(join(ROOT_DIR, 'screenshots'), join(outputDir, 'screenshots'));

let dossierInfo = ' (skipped dossier)';
if (!skipDossier) {
  if (shotCopied.length < 3 || shotCopied.length > 4) {
    process.stderr.write(`token-radar: expected 3-4 screenshots in screenshots/, found ${shotCopied.length}\n`);
    process.exit(1);
  }
  for (const name of shotCopied) {
    if (!PLAIN_IMAGE_NAME.test(name)) {
      process.stderr.write(`token-radar: invalid screenshot filename ${name}\n`);
      process.exit(1);
    }
  }
  const dossierBytes = buildDossier(outputDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: DASHBOARD_CAPS,
  });
  writeFileSync(join(outputDir, 'dossier.json'), dossierBytes);
  const parsed = JSON.parse(Buffer.from(dossierBytes).toString('utf8')) as { text: string; images: unknown[] };
  const textBytes = Buffer.byteLength(parsed.text, 'utf8');
  dossierInfo = `, dossier.json (${dossierBytes.length} bytes, source text ${textBytes}/${TEXT_MAX_BYTES} bytes, ${parsed.images.length} images)`;
}

process.stdout.write(
  `token-radar: ${radar.counts.total_protocols} snapshot protocols -> ${board.length} ranked (${radar.counts.watchlist_covered}/${radar.counts.watchlist_total} watchlist, ${radar.counts.early_stage_discovered} early <$50M, ${radar.counts.above_floor_discovered} above-floor, ${radar.counts.versioned_discovered} versioned; ${radar.counts.traded_set_aside} traded peers set aside, ${radar.counts.excluded_infrastructure} wrappers/CEX excluded)\n` +
    `token-radar: wrote board.json, data.js, dashboard/ (${dashCopied.length} files), screenshots/ (${shotCopied.length} files)${dossierInfo}\n`,
);
