// v6 統合検証: ステージ制・育成・スキル・新タワーの end-to-end
// 使い方: node tools/v6-verify.mjs
import { createPath, startWave, updateEngine, waveComposition } from '../js/engine.js';
import * as tw from '../js/towers.js';
import { WAYPOINTS, CONFIG, ENEMY_TYPES, SKILLS } from '../js/config.js';
import * as meta from '../js/meta.js';
import { getStage, stageCount } from '../js/stages.js';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

function makeState() {
  let id = 1;
  return {
    gold: 10000, lives: 50, wave: 0, score: 0,
    enemies: [], towers: [], projectiles: [], particles: [], bolts: [],
    floatTexts: [], hitEvents: [],
    phase: 'build', speed: 1, occupied: new Set(), spawnQueue: [], spawnTimer: 0,
    nextTowerId: () => id++,
  };
}

function tilesFor(waypoints) {
  const tiles = new Set();
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [ax, ay] = waypoints[i];
    const [bx, by] = waypoints[i + 1];
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    let x = ax, y = ay;
    tiles.add(`${x},${y}`);
    while (x !== bx || y !== by) { x += dx; y += dy; tiles.add(`${x},${y}`); }
  }
  return tiles;
}

// === 1. 100ステージ生成の健全性 ===
{
  const total = stageCount();
  check('stageCount = 100', total === 100, `got ${total}`);
  let allValid = true;
  let invalidDetail = '';
  for (let n = 1; n <= 100; n++) {
    const st = getStage(n);
    const wps = st.waypoints;
    const [sx] = wps[0];
    const [ex] = wps[wps.length - 1];
    const tiles = tilesFor(wps);
    // 長さ: セグメント合計
    let len = 0;
    for (let i = 0; i < wps.length - 1; i++) {
      len += Math.abs(wps[i + 1][0] - wps[i][0]) + Math.abs(wps[i + 1][1] - wps[i][1]);
    }
    if (sx !== 0 || ex !== 19) { allValid = false; invalidDetail = `s${n}: 端点不正 sx=${sx} ex=${ex}`; break; }
    if (len < 24) { allValid = false; invalidDetail = `s${n}: 短すぎ len=${len}`; break; }
    // 自己交差: タイル数とセグメント長+1が一致するはず(重複なし)
    if (tiles.size !== len + 1) { allValid = false; invalidDetail = `s${n}: 交差あり tiles=${tiles.size} len+1=${len + 1}`; break; }
    // hpMult設計値
    if (Math.abs(st.hpMult - (1 + 0.12 * (n - 1))) > 0.001) { allValid = false; invalidDetail = `s${n}: hpMult=${st.hpMult}`; break; }
  }
  check('100ステージ全件valid(端点・長さ・交差なし・hpMult)', allValid, invalidDetail);

  // 決定性
  const a = JSON.stringify(getStage(42).waypoints);
  const b = JSON.stringify(getStage(42).waypoints);
  check('getStage(42) は決定的', a === b);

  // 多様性: 少なくとも15種類の異なるレイアウトがあること
  const uniq = new Set();
  for (let n = 1; n <= 100; n++) uniq.add(JSON.stringify(getStage(n).waypoints));
  check('レイアウトに多様性(15種以上)', uniq.size >= 15, `${uniq.size}種`);
}

// === 2. ステージ難易度の戦闘適用 ===
{
  const st5 = getStage(5);
  const path = createPath(st5.waypoints);
  const s = makeState();
  s.stage = st5;
  s.pathTiles = tilesFor(st5.waypoints);
  s.wave = 1;
  startWave(s, path);
  // spawnまで時間を進める
  let enemy = null;
  for (let i = 0; i < 200 && !enemy; i++) {
    updateEngine(s, path, 100);
    enemy = s.enemies[0];
  }
  check('stage5の敵HPがhpMult倍', !!enemy && enemy.maxHp > 30, enemy ? `maxHp=${enemy.maxHp} (基礎26 × ${st5.hpMult})` : 'no enemy');
}

// === 3. stagewin 遷移 ===
{
  const st1 = getStage(1);
  const path = createPath(st1.waypoints);
  const s = makeState();
  s.stage = st1;
  s.pathTiles = tilesFor(st1.waypoints);
  s.lives = 999; // リークで死なないように
  // waveCountまで一気に回す
  let ticks = 0;
  let guard = 0;
  while (s.phase !== 'stagewin' && guard < 40) {
    if (s.phase === 'build') {
      s.wave += 1;
      startWave(s, path);
    }
    updateEngine(s, path, 100);
    ticks++;
    if (ticks % 600 === 0) guard++;
    if (ticks > 300000) break;
  }
  check('waveCount到達でstagewin', s.phase === 'stagewin', `phase=${s.phase} wave=${s.wave}/${st1.waveCount}`);
  check('stageClearedフラグ', s.stageCleared === true);
}

// === 4. 育成フロー end-to-end ===
{
  const m = meta.loadMeta();
  m.totalKills = 0; m.gp = { alloc: {} }; m.mastery = {};
  meta.totalKillsInc(m, 120);
  check('120キルでGP12', meta.gpEarned(m) === 12, `earned=${meta.gpEarned(m)}`);
  const ok = meta.allocPoint(m, 'circle', 'dmg', 1);
  check('割振できる', ok === true);
  const bonus = meta.statBonuses(m, 'circle');
  check('dmg1ptで+2%', Math.abs(bonus.dmgMult - 1.02) < 0.001, `dmgMult=${bonus.dmgMult}`);
}

// === 5. 熟練ステータス反映(戦闘) ===
{
  const m = meta.loadMeta();
  m.mastery = { circle: 900 }; // mlv6 → dmg+18%, range+9%, speed+12%
  m.gp = { alloc: {} }; // 前テストの割振をクリア(テスト分離)
  const bonus = meta.statBonuses(m, 'circle');
  check('mlv6でdmg+18%', Math.abs(bonus.dmgMult - 1.18) < 0.001, `${bonus.dmgMult}`);
  const base = tw.towerStats('circle', 1);
  const buffed = tw.towerStats('circle', 1, bonus);
  check('towerStatsにbonusesが乗る(dmg)', buffed.damage > base.damage, `${base.damage}→${buffed.damage}`);
  check('towerStatsにbonusesが乗る(range)', buffed.range > base.range, `${base.range}→${buffed.range}`);
}

// === 6. 新タワー(machinegun/support) ===
{
  const s = makeState();
  s.pathTiles = tilesFor(WAYPOINTS);
  const placed = tw.placeTower(s, 'machinegun', 3, 3);
  check('machinegun配置できる', placed === true);
  const placedSup = tw.placeTower(s, 'support', 5, 3);
  check('support配置できる', placedSup === true);

  // machinegunが高速連射する
  const s2 = makeState();
  s2.pathTiles = tilesFor(WAYPOINTS);
  const path = createPath(WAYPOINTS);
  tw.placeTower(s2, 'machinegun', 7, 3);
  s2.wave = 1;
  startWave(s2, path);
  let maxProj = 0;
  let ticks = 0;
  while (s2.phase === 'wave' && ticks < 8000) {
    updateEngine(s2, path, 16.67);
    tw.updateTowers(s2, 16.67);
    s2.hitEvents.length = 0;
    maxProj = Math.max(maxProj, s2.projectiles.length);
    ticks++;
    if (s2.enemies.length === 0 && ticks > 2000) break;
  }
  check('machinegunが発射した(同時弾数>=1)', maxProj >= 1, `maxProj=${maxProj}`);
}

// === 7. supportバフ ===
{
  const s = makeState();
  s.pathTiles = tilesFor(WAYPOINTS);
  const path = createPath(WAYPOINTS);
  // supportをcircleの隣に置いて攻速上がるか
  tw.placeTower(s, 'circle', 7, 3);
  tw.placeTower(s, 'support', 7, 4);
  const circle = s.towers.find((t) => t.type === 'circle');
  tw.updateTowers(s, 16.67); // バフ適用フレーム
  check('supportバフで攻速up', (circle.buffSpeedMult ?? 1) > 1, `buffSpeedMult=${circle.buffSpeedMult}`);
  check('supportバフで射程up', (circle.buffRangeMult ?? 1) > 1, `buffRangeMult=${circle.buffRangeMult}`);
}

const fails = results.filter((r) => !r.pass);
console.log(`\n=== ${results.length - fails.length}/${results.length} PASS ${fails.length === 0 ? '— 全部クリア!' : '— FAILあり'} ===`);
process.exit(fails.length === 0 ? 0 : 1);
