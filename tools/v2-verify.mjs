// v2 統合検証: 実モジュールを使った end-to-end シミュレーション
// 使い方: node tools/v2-verify.mjs
import { createPath, startWave, updateEngine } from '../js/engine.js';
import * as tw from '../js/towers.js';
import { WAYPOINTS, CONFIG, TOWER_TYPES } from '../js/config.js';

const path = createPath(WAYPOINTS);
const pathTiles = new Set();
for (let i = 0; i < WAYPOINTS.length - 1; i++) {
  const [ax, ay] = WAYPOINTS[i];
  const [bx, by] = WAYPOINTS[i + 1];
  const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
  let x = ax, y = ay;
  pathTiles.add(`${x},${y}`);
  while (x !== bx || y !== by) { x += dx; y += dy; pathTiles.add(`${x},${y}`); }
}

function makeState() {
  let id = 1;
  return {
    gold: 10000, lives: 20, wave: 0, score: 0,
    enemies: [], towers: [], projectiles: [], particles: [], bolts: [],
    placingType: null, selected: null, mergeSource: null,
    phase: 'build', speed: 1, occupied: new Set(), spawnQueue: [], spawnTimer: 0,
    pathTiles, nextTowerId: () => id++,
  };
}

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

// --- 1. 新タワー配置 ---
{
  const s = makeState();
  check('hexagon配置', tw.placeTower(s, 'hexagon', 3, 3));
  check('star配置', tw.placeTower(s, 'star', 7, 3));
}

// --- 2. behaviors のレベル段階 ---
if (typeof tw.behaviors === 'function') {
  const c1 = tw.behaviors('circle', 1), c5 = tw.behaviors('circle', 5);
  check('circle shots 1→3', c1.shots === 1 && c5.shots === 3, `lv1=${c1.shots} lv5=${c5.shots}`);
  const h1 = tw.behaviors('hexagon', 1), h5 = tw.behaviors('hexagon', 5);
  check('hexagon chains lv1=2 lv5=6', h1.chains === 2 && h5.chains === 6, `lv1=${h1.chains} lv5=${h5.chains}`);
  const p2 = tw.behaviors('pentagon', 2), p3 = tw.behaviors('pentagon', 3), p5 = tw.behaviors('pentagon', 5);
  check('pentagon pierce 0/2/3', p2.pierce === 0 && p3.pierce === 2 && p5.pierce === 3, `${p2.pierce}/${p3.pierce}/${p5.pierce}`);
  const s3 = tw.behaviors('star', 3);
  check('star shots lv3=3', s3.shots === 3, `shots=${s3.shots}`);
  const sq2 = tw.behaviors('square', 2), sq3 = tw.behaviors('square', 3);
  check('square slowPower 0.4→0.5', sq2.slowPower === 0.4 && sq3.slowPower === 0.5, `${sq2.slowPower}/${sq3.slowPower}`);
} else {
  check('behaviors export 存在', false, 'towers.js に behaviors がありません');
}

// --- 3. end-to-end: 全種タワー混成で wave1-3 完走 ---
{
  const s = makeState();
  const placements = [
    ['circle', 3, 3], ['triangle', 7, 3], ['square', 9, 4], ['pentagon', 4, 6],
    ['hexagon', 9, 6], ['star', 13, 6],
  ];
  for (const [t, x, y] of placements) tw.placeTower(s, t, x, y);
  // 全タワーをLv3に(合成相当の挙動確認のため強制レベルアップ)
  for (const tower of s.towers) tower.level = 3;

  let crashed = null;
  let boltsSeen = 0;
  let wavesCleared = 0;
  try {
    for (let w = 1; w <= 3; w++) {
      s.wave = w;
      startWave(s, path);
      let ticks = 0;
      while (s.phase === 'wave' && ticks < 40000) {
        updateEngine(s, path, 16.67);
        tw.updateTowers(s, 16.67);
        boltsSeen = Math.max(boltsSeen, s.bolts.length);
        ticks++;
      }
      if (s.lives > 0) wavesCleared++;
    }
  } catch (e) {
    crashed = e;
  }
  check('wave1-3 無クラッシュ完走', !crashed && wavesCleared === 3, crashed ? String(crashed).slice(0, 120) : `lives=${s.lives} score=${s.score}`);
  check('敵キルが発生した', s.score > 0, `score=${s.score}`);
}

// --- 3b. bolts検証はhexagon単独シナリオで(混成だと他タワーが先に倒しきるため) ---
{
  const s = makeState();
  tw.placeTower(s, 'hexagon', 7, 3);
  s.wave = 1;
  startWave(s, path);
  let boltsSeen = 0;
  let ticks = 0;
  while (s.phase === 'wave' && ticks < 40000) {
    updateEngine(s, path, 16.67);
    tw.updateTowers(s, 16.67);
    boltsSeen = Math.max(boltsSeen, s.bolts.length);
    ticks++;
  }
  check('bolts(チェイン雷)が生成された', boltsSeen > 0, `max bolts=${boltsSeen}, hexagon kills=${s.towers[0].kills}`);
}

// --- 4. サマリ ---
const fails = results.filter((r) => !r.pass);
console.log(`\n=== ${results.length - fails.length}/${results.length} PASS ${fails.length === 0 ? '— 全部クリア!' : '— FAILあり'} ===`);
process.exit(fails.length === 0 ? 0 : 1);
