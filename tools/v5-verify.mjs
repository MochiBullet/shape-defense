// v5 統合検証: メタ進行 + ボス + パーク適用の end-to-end
// 使い方: node tools/v5-verify.mjs
import { createPath, startWave, updateEngine, waveComposition } from '../js/engine.js';
import * as tw from '../js/towers.js';
import { WAYPOINTS, CONFIG, ENEMY_TYPES } from '../js/config.js';
import * as meta from '../js/meta.js';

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
    floatTexts: [], hitEvents: [],
    phase: 'build', speed: 1, occupied: new Set(), spawnQueue: [], spawnTimer: 0,
    pathTiles, nextTowerId: () => id++,
  };
}

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

// --- 1. メタ進行フロー ---
{
  const m = meta.loadMeta();
  m.mastery = {}; m.dp = 0; m.perks = {};
  // キルXPを貯める(xp=225で masteryLevel 3 → startLevel 2 になるはず)
  for (let i = 0; i < 113; i++) meta.recordKillXp(m, 'circle'); // 113*2=226xp
  const xp = m.mastery.circle;
  const mlv = meta.masteryLevel(xp);
  const sl = meta.towerStartLevel(m, 'circle');
  check('killXP加算→masteryLevel 3', mlv === 3, `xp=${xp} mlv=${mlv}`);
  check('startLevel 2 になる', sl === 2, `sl=${sl}`);
  check('未使用タワーはstartLevel 1', meta.towerStartLevel(m, 'star') === 1);
}

// --- 2. パーク適用 ---
{
  const m = meta.loadMeta();
  m.perks = { gold: 2, lives: 1, discount: 5 };
  const p = meta.applyPerksToStart(m);
  check('perk gold+50', p.goldBonus === 50, `goldBonus=${p.goldBonus}`);
  check('perk lives+3', p.livesBonus === 3);
  check('perk discount 20%', Math.abs(p.discountRate - 0.2) < 0.001, `${p.discountRate}`);
}

// --- 3. 割引配置 + startLevelFor 配置 ---
{
  const s = makeState();
  s.discountRate = 0.2;
  s.startLevelFor = () => 2;
  const goldBefore = s.gold;
  tw.placeTower(s, 'circle', 3, 3); // 50 * 0.8 = 40
  check('割引配置 50→40G', goldBefore - s.gold === 40, `cost=${goldBefore - s.gold}`);
  check('配置レベル2で開始', s.towers[0].level === 2, `lv=${s.towers[0].level}`);
}

// --- 4. hitEvents がダメージで発行される ---
{
  const s = makeState();
  tw.placeTower(s, 'circle', 7, 3);
  s.wave = 1;
  startWave(s, path);
  let ticks = 0;
  let hitEventsTotal = 0;
  while (s.phase === 'wave' && ticks < 30000) {
    updateEngine(s, path, 16.67);
    tw.updateTowers(s, 16.67);
    hitEventsTotal += s.hitEvents.length;
    s.hitEvents.length = 0; // fx相当の消費
    ticks++;
  }
  check('hitEvents発行された', hitEventsTotal > 0, `total=${hitEventsTotal}`);
}

// --- 5. ボス: wave10構成 + リーク5ダメ ---
{
  check('wave10にボス1体', waveComposition(10).filter((c) => c.type === 'boss').length === 1);
  const s = makeState();
  s.lives = 20;
  s.wave = 10;
  startWave(s, path);
  // タワーなしで完走 → ボス含め全リーク
  let ticks = 0;
  while (s.phase === 'wave' && ticks < 60000) {
    updateEngine(s, path, 16.67);
    ticks++;
  }
  // 通常敵25体×1 + ボス×5 = 30ダメージ → lives -10
  check('ボスリーク5ダメ込みでlives計算', s.lives === 20 - 30, `lives=${s.lives} (期待 -10)`);
}

// --- 6. ボス撃破でreward 80+wave*10 ---
{
  const s = makeState();
  // パス直上に無敵ペンタゴンを大量配置してボスを倒させる、は重いので直接敵を作って検証
  const base = ENEMY_TYPES.boss;
  s.wave = 10;
  startWave(s, path);
  // spawn全部流してbossを探す
  let ticks = 0;
  let boss = null;
  while (ticks < 4000 && !boss) {
    updateEngine(s, path, 100);
    boss = s.enemies.find((e) => e.type === 'boss');
    ticks++;
  }
  check('ボススポーンする', !!boss);
  if (boss) {
    check('ボスreward = 80+100', boss.reward === 180, `reward=${boss.reward}`);
    check('ボスleakDamage=5', boss.leakDamage === 5);
  }
}

const fails = results.filter((r) => !r.pass);
console.log(`\n=== ${results.length - fails.length}/${results.length} PASS ${fails.length === 0 ? '— 全部クリア!' : '— FAILあり'} ===`);
process.exit(fails.length === 0 ? 0 : 1);
