// pwa-verify.mjs — PWA 構成の検証(依存ゼロ)
// 使い方: node tools/pwa-verify.mjs
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (name) => console.log(`  ok  ${name}`);
const ng = (name, why) => { fails.push(name); console.log(`  NG  ${name}: ${why}`); };

// 1. manifest.webmanifest が妥当な JSON で必須項目を持つ
let manifest = null;
try {
  manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  ok('manifest: JSON parse');
} catch (e) {
  ng('manifest: JSON parse', e.message);
}
if (manifest) {
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) {
    manifest[k] !== undefined ? ok(`manifest.${k}`) : ng(`manifest.${k}`, 'missing');
  }
  manifest.display === 'standalone' ? ok('display=standalone') : ng('display', manifest.display);
  for (const icon of manifest.icons ?? []) {
    const p = join(ROOT, icon.src);
    if (!existsSync(p)) { ng(`icon ${icon.src}`, 'file missing'); continue; }
    const buf = readFileSync(p);
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    const [sw, sh] = icon.sizes.split('x').map(Number);
    w === sw && h === sh ? ok(`icon ${icon.src} ${w}x${h}`) : ng(`icon ${icon.src}`, `declared ${icon.sizes} actual ${w}x${h}`);
  }
}

// 2. sw.js が構文OKで precache 一覧が実ファイルと一致
const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
try {
  new Function(swSrc);
  ok('sw.js: syntax');
} catch (e) {
  ng('sw.js: syntax', e.message);
}
const listed = [...swSrc.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter((p) => p && !p.includes('/sw.js'));
const assetListMatch = swSrc.match(/const ASSETS = \[([\s\S]*?)\];/);
const precached = assetListMatch
  ? [...assetListMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  : [];
precached.length ? ok(`precache ${precached.length} files`) : ng('precache', 'ASSETS not found');
for (const rel of precached) {
  const p = rel === './' ? 'index.html' : rel.replace(/^\.\//, '');
  existsSync(join(ROOT, p)) ? ok(`precache exists: ${rel}`) : ng(`precache ${rel}`, 'file missing');
}
// ランタイムに要るファイルが precache に入っているか(試験専用は除外)
const NEED = ['index.html', 'style.css', 'manifest.webmanifest',
  ...readdirSync(join(ROOT, 'js')).filter((f) => f !== 'test-boot.js').map((f) => `js/${f}`),
  ...readdirSync(join(ROOT, 'icons')).map((f) => `icons/${f}`)];
for (const rel of NEED) {
  precached.includes(`./${rel}`) || rel === 'index.html' && precached.includes('./')
    ? ok(`runtime precached: ${rel}`)
    : ng(`runtime precached: ${rel}`, 'not in ASSETS');
}

// 3. index.html に PWA 必要要素がある
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
[
  ['manifest link', /rel="manifest" href="manifest\.webmanifest"/],
  ['theme-color', /name="theme-color"/],
  ['apple-touch-icon', /rel="apple-touch-icon"/],
  ['sw registration', /serviceWorker.*register\('\.\/sw\.js'\)/s],
].forEach(([name, re]) => (re.test(html) ? ok(`index.html: ${name}`) : ng(`index.html: ${name}`, 'not found')));

console.log(fails.length ? `\nTOTAL FAIL ${fails.length}` : '\nTOTAL PASS');
process.exit(fails.length ? 1 : 0);
