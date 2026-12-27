// config.js — 全定数・バランスの唯一の正(契約。変更禁止)
export const TILE = 48;
export const COLS = 20;
export const ROWS = 12;

export const CONFIG = {
  startGold: 150,
  startLives: 20,
  sellRefund: 0.7,
  maxLevel: 5,
  damageGrowth: 1.5,
  rangeGrowth: 8,
  rateGrowth: 1.1,
  waveHpGrowth: 0.35,
  // wave18以降に乗る指数スケーリング。線形成長だけだと熟練度の無限成長に
  // 追いつかれて永遠に稼げてしまうため、必ず終わるように指数で圧力をかける。
  waveExpStart: 18,
  waveExpGrowth: 1.13,

  // アンロック進行: 値は「必要なステージクリア数」。0は最初から解放。
  // 段階的開放でチュートリアル化+進行の手応えを作る。

};

// タイル座標のwaypoint(0-indexed)。最後がゴール
export const WAYPOINTS = [
  [0, 2], [8, 2], [8, 5], [4, 5], [4, 8], [12, 8], [12, 5], [16, 5], [16, 10], [19, 10],
];

export const TOWER_TYPES = {
  circle:   { name: 'サークル', color: '#4dd8ff', cost: 50,  range: 110, damage: 8,  rate: 2.2,  splash: 0,  slowMs: 0,    projSpeed: 320 },
  triangle: { name: 'トライアングル', color: '#ff9a3c', cost: 80,  range: 95,  damage: 14, rate: 0.9,  splash: 48, slowMs: 0,    projSpeed: 260 },
  square:   { name: 'スクエア', color: '#52e07a', cost: 70,  range: 100, damage: 4,  rate: 1.2,  splash: 0,  slowMs: 1500, projSpeed: 300 },
  pentagon: { name: 'ペンタゴン', color: '#c77dff', cost: 120, range: 190, damage: 40, rate: 0.45, splash: 0,  slowMs: 0,    projSpeed: 520 },
  hexagon:  { name: 'ヘキサゴン', color: '#ffe14d', cost: 100, range: 120, damage: 10, rate: 1.0,  splash: 0,  slowMs: 0,    projSpeed: 0 },
  star:     { name: 'スター', color: '#ff7ab8', cost: 110, range: 105, damage: 7,  rate: 1.4,  splash: 0,  slowMs: 0,    projSpeed: 360 },
  machinegun: { name: 'マシンガン', color: '#ff9f43', cost: 60,  range: 95,  damage: 3,  rate: 6.2,  splash: 0,  slowMs: 0,    projSpeed: 420 },
  support:  { name: 'サポート', color: '#e8f4ff', cost: 90,  range: 100, damage: 0,  rate: 0,    splash: 0,  slowMs: 0,    projSpeed: 0 },
};

// supportのバフ: 攻速+15%+lv*3%、射程+8%+lv*2%(範囲=range px)
export const SUPPORT_BUFF = { speedBase: 0.15, speedPerLevel: 0.03, rangeBase: 0.08, rangePerLevel: 0.02 };

// クリティカル
export const CRIT_MULT = 2;

// スキル定義: 熟練Lv5/10/15/20で解放。効果ロジックはtowers.js
export const SKILLS = {
  circle: [
    { mlv: 5, id: 'c_crit', name: '急所狙い', desc: 'クリティカル率+10%' },
    { mlv: 10, id: 'c_extra', name: '連装砲', desc: '発射数+1' },
    { mlv: 15, id: 'c_critdmg', name: '弱点看破', desc: 'クリティカル威力×2.5' },
    { mlv: 20, id: 'c_spill', name: '爆散', desc: '撃破時に90px内の敵へ30%ダメージ' },
  ],
  triangle: [
    { mlv: 5, id: 't_splash', name: '拡散弾頭', desc: 'splash+15px' },
    { mlv: 10, id: 't_burn', name: '早期焼夷', desc: '延焼を常時付与' },
    { mlv: 15, id: 't_fullsplash', name: '均等爆圧', desc: 'splashダメージ100%化' },
    { mlv: 20, id: 't_firezone', name: '炎床', desc: '着弾点に5秒の炎床(未実装枠)' },
  ],
  square: [
    { mlv: 5, id: 'sq_slow', name: '強力磁場', desc: 'slow効果+10%' },
    { mlv: 10, id: 'sq_area', name: '広域磁場', desc: 'slow範囲化を常時化' },
    { mlv: 15, id: 'sq_freeze', name: '凍結', desc: '1%で1秒停止' },
    { mlv: 20, id: 'sq_brittle', name: '脆化', desc: 'slow中の敵の被ダメ+20%' },
  ],
  pentagon: [
    { mlv: 5, id: 'p_pierce', name: '鋭利な刃', desc: '貫通+1' },
    { mlv: 10, id: 'p_velocity', name: '高速回転', desc: '弾速+50%・射程+20%' },
    { mlv: 15, id: 'p_fullpen', name: '均一貫通', desc: '貫通時の減衰なし' },
    { mlv: 20, id: 'p_shockwave', name: '衝撃波', desc: '直線上の全敵に25%ダメージ' },
  ],
  hexagon: [
    { mlv: 5, id: 'h_chain', name: '増幅回路', desc: '連鎖+1' },
    { mlv: 10, id: 'h_nodecay', name: '超伝導', desc: '連鎖の減衰なし' },
    { mlv: 15, id: 'h_bounce', name: '往復雷撃', desc: '連鎖が逆戻りする(ヒット数1.5倍)' },
    { mlv: 20, id: 'h_stun', name: '感電', desc: '雷撃15%で1秒気絶' },
  ],
  star: [
    { mlv: 5, id: 's_shot', name: '六芒', desc: '発射数+1' },
    { mlv: 10, id: 's_focus', name: '集中射撃', desc: '全弾が同一対象に乗る' },
    { mlv: 15, id: 's_homing', name: '誘導星芒', desc: '弾がわずかに誘導' },
    { mlv: 20, id: 's_shot2', name: '八芒', desc: '発射数+2' },
  ],
  machinegun: [
    { mlv: 5, id: 'm_crit', name: '乱射急所', desc: 'クリティカル率+15%' },
    { mlv: 10, id: 'm_heat', name: 'オーバーヒート', desc: '連射で熱蓄積、最大で攻速+50%' },
    { mlv: 15, id: 'm_pierce', name: '徹甲弾', desc: '弾が1体貫通' },
    { mlv: 20, id: 'm_dual', name: 'デュアルバレル', desc: '常時2射線' },
  ],
  support: [
    { mlv: 5, id: 'sp_power', name: '増幅波', desc: 'バフ効果+25%' },
    { mlv: 10, id: 'sp_wide', name: '拡散波', desc: 'バフ範囲+30%' },
    { mlv: 15, id: 'sp_crit', name: '闘気付与', desc: '範囲内の味方crit+10%' },
    { mlv: 20, id: 'sp_greed', name: '金運波', desc: '範囲内タワーのキルでgold+1' },
  ],
};


// レベル段階解放のパラメータ正テーブル(behaviors()の材料)
export const BEHAVIOR = {
  chainRange: 90,        // hexagon の連鎖探索半径px
  chainFalloff: 0.7,     // 基本減衰
  chainFalloffL3: 0.8,   // Lv3+の減衰
  squareSlowPower: 0.4,  // 基本の速度倍率
  squareSlowPowerL3: 0.5,
  squareSplashL5: 32,    // Lv5 slow splash
  pierceL3: 2,           // pentagon Lv3 貫通
  pierceL5: 3,
  circleShotsL3: 2,
  circleShotsL5: 3,
  burnDpsL5: 4,          // triangle Lv5 延焼dps
  burnMsL5: 1000,
  boltBaseWidth: 1.5,
  splashPerLevel: 10,  // triangle等のsplashがレベル毎に広がるpx
};

export const ENEMY_TYPES = {
  circle:   { hp: 1.0, speed: 55, reward: 6,  color: '#ff5d5d', size: 13 },
  triangle: { hp: 0.6, speed: 85, reward: 7,  color: '#ffe066', size: 12 },
  square:   { hp: 2.2, speed: 38, reward: 12, color: '#5d8bff', size: 15 },
  diamond:  { hp: 1.4, speed: 65, reward: 10, color: '#ff7ae0', size: 13 },
  boss:     { hp: 9.0, speed: 26, reward: 80, color: '#ff3131', size: 26, leakDamage: 5 },
};

// タワー解放条件(クリア済みステージ数)
export const TOWER_UNLOCK = {
  circle: 0,
  triangle: 0,
  square: 1,
  machinegun: 3,
  pentagon: 5,
  hexagon: 8,
  support: 12,
  star: 16,
};

// 機能解放条件
export const FEATURE_UNLOCK = {
  growth: 2,
  metashop: 4,
  endless: 10,
};
