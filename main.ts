import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function options(args: string[]) {
  let input = '/input';
  let output = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!value || value.startsWith('--') || (flag !== '--input' && flag !== '--output')) {
      throw new Error('Usage: node main.ts [--input <file|dir>] [--output <dir>]');
    }
    if (flag === '--input') input = value;
    else output = value;
  }
  const inputPath = resolve(input);
  return { inputPath: statSync(inputPath).isDirectory() ? join(inputPath, 'snapshot.json') : inputPath, outDir: resolve(output) };
}

const root = fileURLToPath(new URL('.', import.meta.url));
const { inputPath, outDir } = options(process.argv.slice(2));
const { board, dashboard } = buildRadar(parseSnapshot(readFileSync(inputPath, 'utf8')));
mkdirSync(outDir, { recursive: true });
if (realpathSync(outDir) === realpathSync(root)) throw new Error('Choose an output directory separate from the source tree.');
for (const directory of ['dashboard', 'screenshots']) {
  cpSync(join(root, directory), join(outDir, directory), { recursive: true });
}
// Dossier counts every screenshot. Refresh the generated image set on reruns
// so a renamed capture from an older build cannot become an extra cover.
const outputShots = join(outDir, 'screenshots');
const sourceShots = new Set(readdirSync(join(root, 'screenshots')));
for (const entry of readdirSync(outputShots, { withFileTypes: true })) {
  if (entry.isFile() && /\.(?:jpe?g|png)$/i.test(entry.name) && !sourceShots.has(entry.name)) {
    unlinkSync(join(outputShots, entry.name));
  }
}
writeFileSync(join(outDir, 'board.json'), JSON.stringify(board) + '\n');
writeFileSync(join(outDir, 'data.js'), 'window.RADAR_DATA = ' + JSON.stringify(dashboard) + ';\n');
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
}));
console.log(`Ranked ${board.rows.length} of ${dashboard.accounting.total} protocols. Output at ${outDir}`);
