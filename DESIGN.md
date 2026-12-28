# shape-defense — 設計書(完璧設計・回帰防止の要)

## 目的
ブラウザで即プレビューできるタワーディフェンス。図形キャラ。敵がジグザグ+直線パスを進み、ゴール到達前に倒す。複数タワー種・合成・強化あり。

## 方式比較(決定済み)
- 採用: **Vanilla JS + Canvas + ES modules、依存ゼロ、ビルドなし**。静的サーバーで即プレビュー。
- 却下: ゲームエンジン系(Phaser等)=依存と学習コスト。単一HTMLファイル=400行超で破綻。

## 完成条件(検証可能)
1. タワーをショップから選んで配置できる(占有・パス上は不可)
2. wave開始で敵がパスに沿って進む(ジグザグ区間あり)
3. タワーが射程内の敵に自動発射、killでゴールド加算
4. 敵がゴール到達でライフ減、0でgame over表示
5. 同種同レベル2体の合成で上位タワー化、ゴールドで直接強化も可能
6. waveが進むほど敵が強化(HP/速度/数)
7. ブラウザプレビューで実際に遊べる

## やらないこと
音、セーブ、スマホレイアウト、スプライト画像、ネットワーク対戦、ビルドツール

## 試験範囲
node での構文チェック + ブラウザプレビューでの目視確認(配置→wave→kill→合成→強化→リーク→game over)

---

## マップ/パス
- グリッド 20列 x 12行、タイル 48px → canvas 960x576 + UIパネル
- パスは waypoint 配列で定義(タイル座標)。直線+ジグザグ混合:
  `(0,2)→(8,2)→(8,5)→(4,5)→(4,8)→(12,8)→(12,5)→(16,5)→(16,10)→(19,10)` がゴール
- 敵はパス距離 dist を持ち、`posAt(dist)` で補間。targeting は「最も進んだ敵」優先

## ゲーム状態(共有シングルトン、main.jsが生成)
```js
state = {
  gold, lives, wave, score,
  enemies: [],   // {type,x,y,dist,hp,maxHp,speed,slowUntil,reward,alive}
  towers: [],    // {id,type,level,tx,ty,x,y,cooldown,kills}
  projectiles: [],// {x,y,target,speed,damage,splash,slowMs,kind,color}
  particles: [], // {x,y,vx,vy,life,color,size}
  placingType,   // null | tower type key (配置モード)
  selected,      // null | tower 参照
  mergeSource,   // null | tower 参照 (合成の1体目)
  phase,         // 'build' | 'wave' | 'over'
  speed,         // 1 | 2
  occupied: Set  // "tx,ty" 文字列
}
```

## タワー種(config.jsのTOWER_TYPES)
| key | 色 | 役割 | cost | range | damage | rate/s | 特殊 |
|---|---|---|---|---|---|---|---|
| circle | 水色 | 速射単体 | 50 | 110 | 8 | 2.2 | なし |
| triangle | 橙 | 範囲爆発 | 80 | 95 | 14 | 0.9 | splash 48px |
| square | 緑 | 減速 | 70 | 100 | 4 | 1.2 | slow 1.5s(40%) |
| pentagon | 紫 | 長射程狙撃 | 120 | 190 | 40 | 0.45 | なし |

## 強化/合成
- 強化(upgrade): cost = base * level。damage x1.5、range +8、rate x1.1 per level。最大Lv5
- 合成(merge): 同type同levelの2体 → 片方が level+1(もう片方は消滅、goldは返らない)。合成でしかLv5を超えない…ではなく両方ともLv上限5、シンプルに統一
- 売却: 投下goldの70%返却

## 敵(ENEMY_TYPES)
| key | 形状 | hp | speed(px/s) | reward |
|---|---|---|---|---|
| circle | 円 | 基準x1.0 | 55 | 6 |
| triangle | 三角 | x0.6 | 85 | 7 |
| square | 四角 | x2.2 | 38 | 12 |
| diamond | 菱形 | x1.4 | 65 | 10 |
wave構成: wave n で hp係数 = 1 + (n-1)*0.35、体数 = 5 + n*2、混合比率を wave で変化。10wave毎に square 比率UP。

## 経済
初期 gold 150、lives 20。wave clear bonus = 20 + wave*4。

## モジュール契約(各ファイルの公開API — 厳密に守る)

### js/config.js (うちが書く)
`export const CONFIG, TOWER_TYPES, ENEMY_TYPES, WAYPOINTS, TILE, COLS, ROWS`

### js/engine.js (Agent A)
```js
export function createPath(waypoints)  // → {points:[{x,y}px], posAt(dist)→{x,y}, length}
export function waveComposition(n)     // → [{type,delayMs}] spawnスケジュール
export function startWave(state, path) // phaseを'wave'に、spawn予約をセット
export function updateEngine(state, path, dtMs) // 最初に state.timeMs = (state.timeMs??0)+dtMs すること(game clock。slow判定は state.timeMs < enemy.slowUntil で速度40%)
// spawn処理、敵移動、!aliveな敵の除去、リーク処理(lives減)、wave終了検知→phase'build'+ボーナス(20+wave*4)、返り値不要
```

### js/towers.js (Agent B)
```js
export function canPlace(state, tx, ty, pathTiles) // bool
export function placeTower(state, type, tx, ty)    // bool(成功でgold減・towers追加)
export function upgradeCost(tower)                 // number (0=不可)
export function upgradeTower(state, tower)         // bool
export function canMerge(a, b)                     // bool
export function mergeTowers(state, a, b)           // bool(aがLv+1、b消滅)
export function sellTower(state, tower)            // void
export function towerStats(type, level)            // {damage,range,rate,splash,slowMs}
export function updateTowers(state, dtMs)          // 照準(最も進んだ敵)・発射・projectile移動・着弾(damage/splash/slow)・killでgold/score・particles追加
```

### js/ui.js (Agent C)
```js
export function initUI(state, canvas, actions)
// actions = {startWave, toggleSpeed, upgrade, merge, sell, placeTower(type,tx,ty), canPlace(tx,ty)}
// DOM: HUD(gold/lives/wave/score)、ショップ4種、start wave/速度ボタン、選択時パネル(強化/合成/売却)
// mouse: hoverハイライト・click配置・click選択・合成モード遷移。UIのDOMは index.html の #ui に生成
export function render(state, ctx, path)
// 全描画: タイル・パス・タワー(種別図形+Lvピップ)・敵(HP bar)・projectiles・particles・射程プレビュー・game over画面
// hover状態はui.js内部で管理(main.jsは渡さない)。ui.jsは towers.js / config.js を直接importしてよい
```

### js/main.js (うちが書く)
canvas/state/path生成、モジュールglue、RAFループ(dtMs固定step、speed倍率)、game over判定

## 回帰防止ルール(全エージェントへ)
- 契約APIの変更禁止。困ったら adapter を書くのは main.js 側
- 仕様に無い機能を足さない
- 実装前に DESIGN.md を読め。契約違反は統合時に必ず壊れる

---

# v2 拡張: タワーバリエーション + レベル段階攻撃 + エフェクト強化

## 目的
タワーの攻撃バリエーション(チェイン・範囲・多段)を増やし、レベルで攻撃方法が段階的に解放・派手になる成長感を出す。

## 方式比較(決定)
- 採用: **能力パラメータ方式** — `behaviors(type, level)` が {shots, pierce, chains, splashBonus, slowPower, auraXxx} を返し、戦闘ロジックはそれを解釈。レベル段階はconfigで一元管理
- 却下: 全type分岐のハードコード地獄(拡張のたびに戦闘関数が肥大)

## 新タワー2種
| key | 色 | 役割 | cost | range | damage | rate/s | 特殊 |
|---|---|---|---|---|---|---|---|
| hexagon | 黄 | チェイン雷 | 100 | 120 | 10 | 1.0 | 即着。隣接敵へ90px以内で連鎖、連鎖数=1+level、減衰x0.7 |
| star | ピンク | マルチショット | 110 | 105 | 7 | 1.4 | 同時発射数=level(最大5)、別々の敵を優先 |

## 既存タワーのレベル段階解放
- circle: Lv3で2連射、Lv5で3連射(同一target+微小ばらつき)
- triangle: Lv毎にsplash+10px、Lv3+で爆発に火花particles増量、Lv5で着弾点に1秒延焼dot(小)
- square: Lv3で減速40%→50%、Lv5でslowが小splash(32px)化
- pentagon: Lv3で貫通2体、Lv5で貫通3体(直線上、hit済みは再ヒットしない)
- hexagon: 連鎖数=1+level(Lv5で6連鎖)、Lv3+で減衰0.7→0.8
- star: 発射数=level本

## エフェクトのレベル比例
- kill particles数 = 4+2*level、サイズも微増
- チェイン雷は state.bolts に {x1,y1,x2,y2,life,width,color}、太さ=1+level*0.5
- Lv3+の発射時にマズルフラッシュparticles
- state.rings(将来のaura用)は今回は作らない — やらないこと

## state追加(main.js)
`state.bolts = []` のみ追加。towers.jsが生成・寿命管理、ui.jsが描画。

## projectile拡張(後方互換)
{pierce: 残貫通数, hitIds: Set(敵参照), spread考慮の軌道} — 既存項目は不変

## 完成条件
1. hexagon/starがショップに並び購入・機能する(ショップはTOWER_TYPES自動列挙済み)
2. 全6種でレベルに応じた攻撃挙動の解放が設計通り動く
3. kill/boltエフェクトがレベルで派手になる
4. nodeシムで wave1-5 + Lv5構成が無クラッシュで完走
5. ブラウザで実機確認

## やらないこと
新敵種、音、auraタワー(rings)、セーブ、既存数値バランスの全面調整

## モジュール分担
- config.js: TOWER_TYPESにhexagon/star追加 + BEHAVIOR系定数(うち or Agent A)
- towers.js: behaviors() + 戦闘ロジック全面拡張(Agent A)
- ui.js: hexagon/star形状、bolts描画、レベル比例エフェクト描画(Agent B)
- main.js: state.bolts追加(うち)

---

# v5 製品化仕様(v3/v4 統合ジャンプ)

## 目的
メタ進行・演出・製品UXを備えた「遊べる製品」。localStorage永続化で次回プレイに成長が引き継がれる。

## 完成条件(検証可能)
1. タワー種ごとのマスタリーXP(キル+配置使用で加算)がlocalStorageに永続化され、次回配置時に基礎レベルへ反映
2. メタショップ: 生涯スコア(DP)で永続パーク購入(初期gold+/lives+/コスト減/XP+)
3. 10wave毎にボス出現(大型、HPバー、リーク5ダメ)
4. タイトル画面・ポーズ・リロードなしリスタート・waveプレビュー・game over統計・ハイスコア保存
5. ダメージ数字・画面シェイク・waveバナー・音(WebAudio合成、ミュート可)
6. nodeシム全PASS + ヘッドレスブラウザ撮影で主要画面確認
7. 既存v2戦闘挙動の非回帰

## やらないこと
サーバー/アカウント、課金、マルチ、SE以外の楽曲、新タワー種、新敵種(ボス以外)

## 方式比較(決定)
- 採用: meta/fx/audio は新規独立ファイル。戦闘(towers.js)はほぼ不変で、kill/配置の計測はmain.jsが tower.kills の差分とwave終了フックで集計(戦闘契約を汚さない)
- 却下: ui.js を機能別に完全分割(リスク大。既存構造を活かし1エージェントが責任持つ)

## 位相(phase)体系 — 拡張
'title' | 'build' | 'wave' | 'paused' | 'over'。paused は直前phaseを state.resumePhase に保持。title は起動時。

## state 追加(main.js)
```
floatTexts: []   // {x,y,vy,life,maxLife,text,color,size}
hitEvents: []    // towers.jsがpush(存在すれば): {x,y,amount}  — fxが消費してfloatText化
shakeMag: 0      // leak時に8、ボス撃破で12
meta: null       // mainがset。マスタリー/パーク/ハイスコア/DP
resumePhase: 'build'
waveBanner: 0    // wave開始演出タイマー(ms)
killsSnapshot: {} // main内部用
```

## マスタリー設計
- XP: キル+2、wave終了時に配置していた種ごと+5、合成実行+3
- masteryLevel = floor(sqrt(xp/25))、表示上限なし
- 配置時レベル = 1 + floor(masteryLevel/3)、上限3
- meta.mastery = {circle:xp,...}、localStorage key "shape-defense-meta-v1"

## メタショップ(DP=生涯スコア累積。消費で減)
| key | 効果 | cost | max rank |
|---|---|---|---|
| gold | 初期gold+25/rank | 400x(rank+1) | 4 |
| lives | 初期lives+3/rank | 350x(rank+1) | 3 |
| discount | タワーコスト-4%/rank | 500x(rank+1) | 5 |
| xp | マスタリーXP+10%/rank | 700x(rank+1) | 3 |

## ボス
wave%10===0 の構成末尾に1体。type 'boss'。ENEMY_TYPES追加: hp x9相当(係数はwave適用後)、speed 26、reward 80+wave*10、size 26、色#ff3131、四角。リーク時lives-5。ボス生存中は画面上部に大HPバー。

## 音(WebAudio合成・audio.js)
sfx名: shoot/kill/leak/wavestart/boss/gameover/win-wave/merge/upgrade/place/error/click。oscillator中心、killは短い噪声。音量小、ミュートtoggleはlocalStorage保存。

## モジュール契約
### js/meta.js(Agent A・新規)
```
export const PERKS
export function loadMeta() // localStorage読込+デフォルト。{"mastery":{},"dp":0,"perks":{},"best":{wave:0,score:0},"muted":false}
export function saveMeta(meta)
export function masteryLevel(xp)
export function towerStartLevel(meta, type)  // 1-3
export function xpMultiplier(meta)
export function perkCost(key, rank)
export function buyPerk(meta, key)  // bool
export function applyPerksToStart(meta)  // {goldBonus, livesBonus, discountRate}
export function recordKillXp(meta, type)     // xpMultiplier適用して加算
export function recordDeployXp(meta, types)  // 種ごと+5*mult
export function recordMergeXp(meta, type)
export function addDp(meta, amount)
export function updateBest(meta, wave, score)  // bool(更新したか)
```

### js/audio.js(Agent B・新規)
```
export function initAudio()  // 初回ユーザー操作でAudioContext
export function sfx(name, opts)
export function setMuted(b), isMuted()  // meta.mutedと連携はmainの責務
```

### js/fx.js(Agent B・新規)
```
export function updateFx(state, dtMs)  // floatTexts更新+hitEvents消費→floatText変換(damage数値丸め)+shakeMag減衰+waveBanner減衰
export function shake(state, mag)
export function burst(state, x, y, color, n)  // particlesへの祝爆発
```

### js/engine.js(うち)
waveComposition で wave%10===0 の末尾に {type:'boss', delayMs:1500}。ENEMY_TYPES.boss 追加(config)。boss は hp係数をエンジンで個別対応。

### js/towers.js(うちが最小編集)
applyDamage直撃時に state.hitEvents?.push({x,y,amount:Math.round(amount)})。Lv割引は placeTower が state.discountRate を見る(なければ0)。配置レベルは placeTower が state.startLevelFor?.(type) を見る(関数があれば)。

### js/ui.js(Agent C・全面拡張)
- タイトルオーバーレイ(DOM): ゲーム名・スタートボタン・メタショップボタン・ハイスコア表示
- メタショップモーダル(DOM): パーク4種・rank・cost・購入ボタン・DP残高
- ポーズ: ボタン+Pauseキー。'paused'中は画面にPAUSED表示
- game over画面: 統計(wave/score/キル数/マスタリーXP増分)+「もう一度」(リロードではなくstateリセットでtitleへ) 
- waveプレビュー: 次wave構成をアイコン列でHUD下に表示(startWave前)
- ボス大HPバー: boss生存中キャンバス上部
- floatTexts描画、shakeMag分だけキャンバス全体をランダムオフセット描画、waveBanner中は「WAVE n」を大きくフェード
- ミュートトグルボタン
- 既存のショップ/配置/合成/売却UIは非回帰

### js/main.js(うち)
- phase遷移title→build。リセット関数(state初期化+meta引継ぎ+perk適用)
- フレームごと: tower.kills差分でrecordKillXp、wave終了時recordDeployXp+addDp(waveボーナス分相当)、合成時recordMergeXp(actions.merge成功フック)
- 敵リーク時に shake+ sfx、ボスキルで burst
- updateFx呼出、sfx呼出し配線

## 検証方針
- meta.js/audio.js/fx.jsはnodeシムで単体検証(Agent内)
- 統合: tools/v5-verify.mjs(うち)でマスタリー加算・配置レベル・ボスwave・リスタートを検証
- ヘッドレス撮影: タイトル/ショップ/ゲーム中/gameover画面

---

# v6 拡張: ステージ制・育成・スキル (2025-12-25 追加設計)

## 要件の解釈と仕様化

### 1. ステージシステム
- **100ステージ**。選択画面から選んで挑戦、クリアで次をアンロック
- ステージは**シード固定の手続き生成**: `getStage(n)` (1-100) は常に同じレイアウトを返す(再現性=検証可能性)
- パス生成: mulberry32シードPRNG。3 archetype: `zigzag`(横断多め) / `serpentine`(縦うねり) / `spinal`(中央長回し)。stage番号でarchetype決定 `n % 3`
- 生成制約: 左端スタート→右端ゴール、自己交差なし、最低長タイル24以上、4-way単色パス。失敗時はシード+1でリトライ(決定的)
- **難易度**: `hpMult = 1 + 0.12*(n-1)`、`rewardMult = 1 + 0.05*(n-1)`、`waveCount = min(20, 8 + floor(n/4))`、boss wave は従来通り10の倍数
- ステージクリア = 全wave完走(lives>0で終了)

### 2. 育成システム(キャラ育成画面)
- **GP(育成ポイント)**: 生涯総キル数10ごとに1GP。`gpEarned = floor(totalKills/10)`、使用可能 = earned - 割振済み合計
- 割振先: タワー種×3ステータス(dmg/range/speed)。1pt = そのタワーの該当ステータス **+2%**。**無料で振り直し可**(減らせば戻る)
- 育成画面はタワー種ごとの行: 熟練Lv・XPバー・割振+/-・スキル一覧

### 3. 熟練度の効果拡張
- マスタリーレベル(mlv)ごとに自動で: **ダメージ+3%、射程+1.5%、攻撃速度+2%**(全タワー共通)
- 配置時初期レベル+は従来通り(mlv3ごと、cap3)

### 4. スキル(熟練度5ごと解放: mlv 5/10/15/20)
`config.js` の `SKILLS[type]` にデータ定義 `{mlv, id, name, desc}`。効果は towers.js が実装:

| tower | mlv5 | mlv10 | mlv15 | mlv20 |
|---|---|---|---|---|
| circle | crit+10% | 2連射化早期(常時+1発) | crit威力×2.5 | 撃破時に隣接敵へ30%漏れダメ |
| triangle | splash+15px | burn最初から付与 | splashダメ100%化 | 着弾点に5s炎床 |
| square | slow+10% | slow範囲常時化 | 凍結(1%確率で1s停止) | slow中の敵被ダメ+20% |
| pentagon | 貫通+1 | 弾速+50%・射程+20% | 貫通減衰なし | 直線上の全敵に貫通衝撃波 |
| hexagon | 連鎖+1 | 減衰なし | 連鎖が戻る(往復) | 雷撃が15%で気絶1s |
| star | 発射数+1 | 全弾が同一対象にも乗る | 弾が誘導化 | 発射数+2 |
| machinegun | crit+15% | 連射で熱量蓄積→最大時攻速+50% | 弾が貫通1 | 常時2射線 |
| support | 効果+25% | 範囲+30% | 範囲内タワーのcrit+10% | 範囲内タワーのキルでgold+1 |

### 5. 新タワー2種
- **machinegun**(60G、オレンジ`#ff9f43`、横長バレット=rect描画): damage 3 / rate 0.16s / range 95。低威力高連射
- **support**(90G、白`#e8f4ff`、ring/cross描画): 攻撃しない。半径100pxの味方タワーに **攻速+15%+level*3%、射程+8%+level*2%**。合成・強化は通常通り

### 6. クリティカル
- tower.critChance(ベース0、スキル等で加算)、発生で `damage * critMult(基本2)`、floatTextを黄色大きめで

### 7. 永続化(ブラウザセーブ)
- 既存 `shape-defense-meta-v1` を **v2スキーマへ移行**(loadMeta内でマージ、後方互換):
```
meta = {
  mastery: {type: xp}, dp, perks, best, muted,   // v1既存
  stages: {cleared: 0, best: {n: {wave,score}}},  // 新
  gp: {alloc: {type: {dmg,range,speed}}},         // 新(totalKillsは別途)
  totalKills: 0,                                   // 新
}
```
- 全mutationでsaveMeta済み。ブラウザを閉じても残る(localStorage)

## モジュール契約(v6)

### stages.js (新規)
```js
export function getStage(n)      // -> {n, name, archetype, waypoints, waveCount, hpMult, rewardMult}
export function stageCount()     // -> 100
```
waypoints は tile座標配列 [[x,y],...]。nodeで動くこと(DOM依存なし)

### meta.js 拡張(後方互換)
```js
export function totalKillsInc(meta, n)   // 加算+save
export function gpAvailable(meta)        // floor(totalKills/10) - 割振合計
export function allocPoint(meta, type, stat, delta) // +/-1。範囲外ならfalse、成功でsave+true
export function statBonuses(meta, type)  // -> {dmgMult, rangeMult, speedMult} 熟練+割振の合計
export function skillUnlocks(meta, type) // -> 解放済みskill id配列(mlv5/10/15/20)
export function recordStageClear(meta, n, wave, score) // cleared更新+save
export function isStageUnlocked(meta, n) // n <= cleared+1
```

### config.js 追加
`TOWER_TYPES.machinegun`, `TOWER_TYPES.support`, `SKILLS`, `CRIT_MULT = 2`

### towers.js 拡張
- `towerStats(type, level, bonuses?)` — 第3引数で {dmgMult,rangeMult,speedMult} を乗算(mainが渡す)
- 配置時 `tower.critChance = 0`、buff計算は毎フレーム support aura から動的適用(重複加算しないようフレーム先頭でリセット)
- support は updateTowers で射撃しない。aura可視化はui
- スキル効果は `state.skillLookup(type)` -> Set<id> 経由(mainが提供、node検証では省略可=スキルなし)

### engine.js 拡張
- `startWave(state, path)` は `state.stage` の hpMult/rewardMult を敵に乗算
- waveCount 到達でクリア: `state.stageCleared = true`、phase 'build'のままにせず 'stagewin' に遷移(新phase)
- wave 構成は waveCount まで。以降スポーンなし

### main.js(うちが書く)
- 画面遷移: title → stageselect → game(build/wave) → stagewin/gameover → stageselect or title
- state.stage = getStage(currentN)、path はステージごとに再生成、pathTiles も再計算
- statBonuses を towerStats 呼出に橋渡し(state.bonusesFor(type))
- skillLookup 提供、totalKills 加算(trackKills内)

### ui.js 拡張
- ステージ選択画面: 10x10グリッド、lock/クリア状態、選択でゲーム開始
- 育成画面: タワー行リスト、+/-ボタン、スキル表示、GP残量
- machinegun/support のショップ+描画(rect/ringシェイプ)
- support aura の薄い円表示、stagewin画面、クリティカルのfloatText大きめ表示
- `actions.selectStage(n)`, `actions.openGrowth()`, `actions.allocPoint(type,stat,delta)` 追加

## 完成条件(v6)
1. 100ステージ生成が全件valid(パス自己交差なし・左端→右端)
2. ステージ選択→クリア→次アンロックの流れが動く
3. 育成画面で割振→ダメージ等に反映(機械検証)
4. mlv5でスキル解放、効果が戦闘に出る(critical等を機械検証)
5. machinegun/support が配置・機能する
6. セーブがブラウザ再起動後も残る(localStorage永続)
7. v2/v5ハーネスが回帰なし(必要なら契約変更分だけ更新)

## やらないこと
- ステージの手作業デザイン(生成で作る)
- 課金・通信・ランキング
- スキルの個別UIツリー(育成画面のリスト表示で十分)
- 敵の新種追加(v5の3種のまま)

---

## PWA化(2026-12-27・スマホで気軽に遊ぶ第1段、最終目標APK)

### 目的
スマホのブラウザから「ホーム画面に追加」でアプリのように起動・オフラインで遊べるようにする。
最終目標はAPK(自分のスマホへのサイドロード)。PWAはその土台。

### 方式比較(決定済み)
- 採用: **manifest + Service Worker + 静的アセット全同梱のPWA** → 後段でCapacitorでAPK化(案B)
- 却下: TWA(Bubblewrap)=ホスティング常時依存・assetlinks要・オフライン弱い / 自作最小WebView=雛形の自前保守

### 構成
- `manifest.webmanifest` — display: standalone、パスは全て相対(`./`)でGH Pagesサブパス/CF Pagesルート両対応
- `sw.js` — precache(ローカル全ファイル) + Google Fontsはstale-while-revalidate
- `icons/` — node生成PNG(180/192/512、maskable安全域内に収める)
- index.html — manifest/theme-color/apple-touch-icon/SW登録の追記のみ
- `tools/gen-icons.mjs` — アイコン生成器(zlib自前PNG、依存ゼロ)
- `tools/pwa-verify.mjs` — PWA検証(manifest妥当・precache=実ファイル・SW構文・登録有無)

### 完成条件
1. HTTPS配信下で installable 要件(manifest+SW+icon)を満たす
2. ホーム画面追加→standalone起動
3. オフラインで起動・プレイ・セーブ継続
4. v2/v5/v6ハーネス回帰なし

### やらないこと
- APK本体(次段)、Playストア公開、push通知・ネイティブ機能、ゲーム構造の変更
- セーブのエクスポート/インポート(既知の制限: iOSのSafariセーブはホーム画面版に引き継がれない。WebKitの仕様)

### 試験範囲
node検証(manifest妥当・precache一覧=実ファイル・SW構文・登録有無) + 実機での追加/オフライン確認(もっちゃん)

### 受け入れ条件(Codex設計レビュー2026-12-27)
- ホーム画面版で必須資産の保存が完了した後は、通信なしのコールド起動からプレイ・保存・次回ロードまで成功する
- 新版の取得に失敗しても、導入済みの版で同じ操作ができる(壊れた更新で起動不能にならない)
- 更新は全タブ終了後に切り替わる(skipWaitingしない・activateで接頭辞付き自前キャッシュのみ掃除)
- 運用ルール: 資産(HTML/CSS/JS/アイコン等)を変えるリリースでは必ず sw.js の CACHE 版を上げる。上げないとインストール済み端末に旧資産が残り続ける
- バックグラウンド進行は仕様(60秒キャップ付き実時間追いつき、main.js L400-402)

---

## ポートレート回転モード（スマホ縦持ち最適化 / 2026-12 追記）

### 目的
スマホ縦持ち時、盤面(960x576)は画面幅キャップで小さすぎる（390px幅→タイル19.5px）。
「縦長になってもいい」との指示により、縦持ちのまま盤面を大きくする。

### 方式の選択
| 案 | 内容 | 判定 |
|---|---|---|
| A. 盤面90°回転（採用） | CSS rotate で盤面の長辺を縦に → タイル1.67倍・敵は上→下に進行 | ゲーム論理を一切変えず最大の効果 |
| B. 横持ち強制 | landscape を促す | 「縦でもいい」意向と不整合 |
| C. 盤面グリッドを縦型に再設計 | 20x12 → 縦長セル配置 | ステージ生成全変更。範囲外 |

### 実装
- **回転条件**: `matchMedia('(orientation: portrait) and (max-width: 980px)')` → JS が `body.rot-board` を付与（CSS と同じ式・change で同期）。横持ち・PC は従来どおり。
- **#stage**: 回転後の外形を持つボックスにする（aspect 576/960、height 駆動 `min(100vw*1.6667, 96svh)`、overflow:hidden）。canvas は絶対中央配置で rotate(90deg) — 盤面の左端(x=0,スポーン側)が上になる。
- **入力**: `canvasPoint` が rot-board 時に逆変換（bx = 視覚y/k, by = 576 - 視覚x/k, k = rect.width/576）。
- **canvas 内テキスト**: `drawTextRot` ヘルパ — 回転時は translate(x,y) + rotate(-90°) で正立描画。対象: floatTexts / BOSSバー / WAVE / PAUSED / GAME OVER。
- **floatText のドリフト**: 回転時は -x 方向に流す（見た目上へ流れる）。
- **DOM オーバーレイ**: title/gameOver/stageSelect/stageWin は回転時 #stage 全体(footprint)を覆う。growth/metaShop は元々 position:fixed inset:0 で無関係。

### 完成の条件
- 縦持ちスマホで盤面が見かけ上約1.67倍・タップ位置が正しい・canvas内文字が正立・オーバーレイが盤面を覆う・横持ちとPCは従来どおり・全ハーネスパス

### やらないこと
- ゲーム盤の論理変更（セル数・経路生成）
- 横持ち(landscape)の最適化
- ショップUIの別レイアウト化（現行グリッドのまま）

### 試験
- tools/pwa-verify.mjs（manifest/precache/SW構文）
- tools v2/v5/v6 ハーネス回帰
- node --check で構文検証
- 実機確認は利用者（縦持ちで盤面サイズ・タップ・テキスト正立）
