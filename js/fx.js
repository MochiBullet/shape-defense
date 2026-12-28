// fx.js — ダメージ数字・画面シェイク・祝爆発パーティクル(依存ゼロ)

export function updateFx(state, dtMs) {
  if (!Array.isArray(state.floatTexts)) state.floatTexts = [];

  // 既存の浮遊テキストを更新(新規分はこのフレームでは減らさない)
  // ポートレート回転表示では盤面-x方向が視覚の「上」なので、ドリフト軸をxにする
  const rot = typeof document !== 'undefined' && !!document.body && document.body.classList.contains('rot-board');
  for (let i = state.floatTexts.length - 1; i >= 0; i--) {
    const text = state.floatTexts[i];
    text.life -= dtMs;
    if (rot) text.x += text.vy * dtMs / 1000;
    else text.y += text.vy * dtMs / 1000;
    if (text.life <= 0) state.floatTexts.splice(i, 1);
  }

  // towers.js などが積んだ hitEvents を全件消費して floatText 化
  if (Array.isArray(state.hitEvents)) {
    for (const hit of state.hitEvents) {
      state.floatTexts.push({
        x: hit.x,
        y: hit.y,
        vy: hit.crit ? -55 : -40,
        life: hit.crit ? 900 : 700,
        maxLife: hit.crit ? 900 : 700,
        text: hit.crit ? `${hit.amount}!` : String(hit.amount),
        color: hit.crit ? '#ffd75e' : '#ffffff',
        size: hit.crit ? 16 : 11,
        crit: !!hit.crit,
      });
    }
    state.hitEvents.length = 0;
  }

  state.shakeMag = Math.max(0, (state.shakeMag ?? 0) - dtMs * 0.02);

  // waveBanner は ms タイマーなので実時間で減衰
  if (state.waveBanner !== undefined) {
    state.waveBanner = Math.max(0, state.waveBanner - dtMs);
  }
}

export function shake(state, mag) {
  state.shakeMag = Math.max(state.shakeMag ?? 0, mag);
}

export function burst(state, x, y, color, n) {
  if (!Array.isArray(state.particles)) state.particles = [];

  for (let i = 0; i < n; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 80;
    state.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 500 + Math.random() * 300,
      color,
      size: 3 + Math.random() * 2,
    });
  }
}
