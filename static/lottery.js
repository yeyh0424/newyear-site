/* 新年祝福 — 跨年幸运转盘（收款码报名 + 服务端加权抽奖，每人一次） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const statusEl = $("lotteryStatus");
  const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TOUCH = window.matchMedia && window.matchMedia("(hover: none)").matches;

  function toast(msg, ms) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2800);
  }

  /* 时间基准对齐：用服务端 Date 响应头校准客户端时钟，倒计时/窗口谓词/到点开放统一走 serverNow()，
     避免用户设备时钟偏差造成「页面显示已开放但服务端拦截」或反之（CF 边缘钟 NTP 校准）。 */
  let clockOffset = 0;
  function syncClock(r) {
    const d = r.headers.get("Date");
    if (d) { const t = Date.parse(d); if (!isNaN(t)) clockOffset = t - Date.now(); }
  }
  function serverNow() { return Date.now() + clockOffset; }
  let lastETag = null, pollETag = null;   // 轮询省流：条件 GET 的 If-None-Match

  function api(path, opts) {
    return fetch(path, opts).then(r => {
      syncClock(r);
      const et = r.headers.get("ETag"); if (et) lastETag = et;
      return r.json().then(j => ({ ok: r.ok, j }));
    }).then(({ ok, j }) => {
      if (!ok) throw new Error(j.error || "操作失败");
      return j;
    });
  }

  /* ---- 音效：WebAudio 合成（零外部资源），可静音，偏好持久化 ---- */
  let audioCtx = null;
  let muted = false;
  try { muted = localStorage.getItem("ny_lottery_muted") === "1"; } catch (e) {}
  function ac() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function blip(freq, dur, type, gain, when) {
    if (muted) return;
    const c = ac();
    if (!c) return;
    const t = c.currentTime + (when || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || "square";
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  function tickSound() { blip(1500 + Math.random() * 300, 0.03, "square", 0.045); }
  function winSound(amount) {
    const seq = amount >= 100 ? [523, 659, 784, 1047, 1319, 1568]
      : amount >= 50 ? [523, 659, 784, 1047] : [523, 659, 784];
    seq.forEach((f, i) => blip(f, 0.22, "triangle", 0.12, i * 0.11));
    if (amount >= 100) seq.forEach((f, i) => blip(f * 2, 0.3, "sine", 0.05, 0.66 + i * 0.09));
  }
  const soundBtn = $("soundBtn");
  function paintSoundBtn() {
    soundBtn.textContent = muted ? "🔇 音效关" : "🔊 音效开";
    soundBtn.setAttribute("aria-pressed", muted ? "false" : "true");
  }
  paintSoundBtn();
  soundBtn.addEventListener("click", () => {
    muted = !muted;
    try { localStorage.setItem("ny_lottery_muted", muted ? "1" : "0"); } catch (e) {}
    paintSoundBtn();
    if (!muted) blip(784, 0.12, "triangle", 0.1);
    toast(muted ? "音效已关闭" : "音效已开启 🔊");
  });

  /* ---- 转盘布局：100 格与概率一一对应（100×1 / 50×14 / 20×20 / 10×20 / 5×45），
     连续色带宽度＝概率；👑 金色细缝为 ¥100（1%） ---- */
  const BAND_SPEC = [[100, 1], [50, 6], [20, 23], [10, 25], [5, 45]];
  const SLOTS = [];
  for (const [amt, n] of BAND_SPEC) for (let i = 0; i < n; i++) SLOTS.push(amt);
  const N = SLOTS.length;
  const SEG = Math.PI * 2 / N;
  const canvas = $("wheelCanvas");
  const ctx = canvas.getContext("2d");
  const SIZE = 640, C = SIZE / 2;
  const R_FACE = 268, R_RIM = 302;
  let rotation = 0;           // 弧度，顺时针
  let spinning = false;
  let bulbPhase = 0;
  let winSlot = null, winGlow = 0;   // 落针后中奖格高光
  let spinSpeed = 0, spinBlur = 0;   // 帧间角速度 → 运动残影强度
  let hoverBand = null;              // 概率表联动的色带高亮 {start,n}

  const FACE = {
    100: { bg: "#f7c948", fg: "#8f1d22", tag: "👑" },
    50: { bg: "#e8b64c", fg: "#7e181d", tag: "" },
    20: { bg: "#b3242a", fg: "#ffe9b8", tag: "" },
    10: { bg: "#f7e7c3", fg: "#a0342c", tag: "" },
    5: { bg: "#9a2228", fg: "#f3d9a0", tag: "" },
  };

  /* 面盘预绘到离屏 canvas，旋转帧只 drawImage，省重绘 */
  const face = document.createElement("canvas");
  face.width = face.height = SIZE;
  (function paintFace() {
    const f = face.getContext("2d");
    f.translate(C, C);
    // 按奖金画连续色带（带宽＝概率），0 号格从正上方开始
    let start = 0;
    for (const [amt, n] of BAND_SPEC) {
      const a0 = -Math.PI / 2 + start * SEG;
      const st = FACE[amt];
      f.beginPath();
      f.moveTo(0, 0);
      f.arc(0, 0, R_FACE, a0, a0 + n * SEG);
      f.closePath();
      f.fillStyle = st.bg;
      f.fill();
      // 金额文字沿半径方向：大带每 5 格重复一枚，细缝单枚自动缩小
      const step = n >= 10 ? 5 : n;
      const labelR = R_FACE * 0.66;
      const font = Math.max(12, Math.min(44, step * SEG * labelR * 0.72));
      for (let j = Math.floor(step / 2); j < n; j += step) {
        f.save();
        f.rotate(a0 + (j + 0.5) * SEG);
        f.textAlign = "center";
        f.textBaseline = "middle";
        f.fillStyle = st.fg;
        f.font = "bold " + Math.round(font) + "px 'Microsoft JhengHei',sans-serif";
        f.fillText("¥" + amt, labelR, 0);
        f.restore();
      }
      if (st.tag) {
        f.save();
        f.rotate(a0 + n * SEG / 2);
        f.textAlign = "center";
        f.textBaseline = "middle";
        f.font = "14px 'Segoe UI Emoji',sans-serif";
        f.fillText(st.tag, R_FACE * 0.9, 0);
        f.restore();
      }
      start += n;
    }
    // 格分隔线：带内细线、带界金粗线（100 格刻度）
    const bounds = new Set();
    let acc = 0;
    for (const [, n] of BAND_SPEC) { bounds.add(acc); acc += n; }
    for (let i = 0; i < N; i++) {
      const a = -Math.PI / 2 + i * SEG;
      const major = bounds.has(i);
      f.beginPath();
      f.moveTo(Math.cos(a) * 74, Math.sin(a) * 74);
      f.lineTo(Math.cos(a) * R_FACE, Math.sin(a) * R_FACE);
      f.strokeStyle = major ? "rgba(247,201,72,.95)" : "rgba(126,24,29,.28)";
      f.lineWidth = major ? 3 : 1;
      f.stroke();
    }
    // 带界金铆钉
    for (const b of bounds) {
      const a = -Math.PI / 2 + b * SEG;
      f.beginPath();
      f.arc(Math.cos(a) * R_FACE * 0.965, Math.sin(a) * R_FACE * 0.965, 4.5, 0, Math.PI * 2);
      f.fillStyle = "#f7c948";
      f.fill();
      f.lineWidth = 1.5;
      f.strokeStyle = "rgba(126,24,29,.7)";
      f.stroke();
    }
    // 丝绸高光 + 边缘暗角（整盘统一光照）
    const sheen = f.createRadialGradient(-R_FACE * 0.38, -R_FACE * 0.42, R_FACE * 0.1, 0, 0, R_FACE);
    sheen.addColorStop(0, "rgba(255,255,255,.22)");
    sheen.addColorStop(0.55, "rgba(255,255,255,0)");
    sheen.addColorStop(1, "rgba(60,10,12,.24)");
    f.beginPath();
    f.arc(0, 0, R_FACE, 0, Math.PI * 2);
    f.fillStyle = sheen;
    f.fill();
    // 中心底盘
    f.beginPath();
    f.arc(0, 0, 74, 0, Math.PI * 2);
    f.fillStyle = "#7e181d";
    f.fill();
    f.lineWidth = 5;
    f.strokeStyle = "#f7c948";
    f.stroke();
  })();

  /* 外圈+灯泡预绘到两张离屏 rim（灯泡明暗两相），旋转帧只 drawImage，
     省去每帧 createRadialGradient 重建与 20 颗灯泡 arc（移动端高帧旋转省 CPU/GC） */
  const rims = [0, 1].map(phase => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = SIZE;
    const g = cv.getContext("2d");
    g.translate(C, C);
    g.beginPath();
    g.arc(0, 0, R_RIM, 0, Math.PI * 2);
    const rim = g.createRadialGradient(0, -60, 120, 0, 0, R_RIM);
    rim.addColorStop(0, "#f9d976");
    rim.addColorStop(0.8, "#d9a93c");
    rim.addColorStop(1, "#a8781c");
    g.fillStyle = rim;
    g.fill();
    const BULBS = 20;
    for (let i = 0; i < BULBS; i++) {
      const a = -Math.PI / 2 + (i + 0.5) * (Math.PI * 2 / BULBS);
      const x = Math.cos(a) * (R_FACE + (R_RIM - R_FACE) / 2 + 4);
      const y = Math.sin(a) * (R_FACE + (R_RIM - R_FACE) / 2 + 4);
      const lit = (i + phase) % 2 === 0;
      g.beginPath();
      g.arc(x, y, 8, 0, Math.PI * 2);
      g.fillStyle = lit ? "#fff6d8" : "#b8860b";
      g.fill();
      if (lit) {
        g.beginPath();
        g.arc(x, y, 13, 0, Math.PI * 2);
        g.fillStyle = "rgba(255,246,216,.28)";
        g.fill();
      }
    }
    return cv;
  });

  function draw() {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.translate(C, C);
    // 高速旋转时的外圈速度光晕（随减速消散）
    if (spinBlur > 0.05) {
      ctx.beginPath();
      ctx.arc(0, 0, R_RIM + 6, 0, Math.PI * 2);
      ctx.lineWidth = 12;
      ctx.strokeStyle = "rgba(247,201,72," + (spinBlur * 0.35).toFixed(3) + ")";
      ctx.stroke();
    }
    // 金色外圈+灯泡（离屏预绘两相，按 bulbPhase 取一张，省去每帧渐变重建）
    ctx.drawImage(rims[bulbPhase], -C, -C);
    // 面盘（随 rotation 旋转）
    ctx.save();
    ctx.rotate(rotation);
    // 运动残影：两帧拖尾面盘（速度越快越明显，reduce 跳过）
    if (spinBlur > 0.05 && !REDUCED) {
      for (const [back, alpha] of [[14, 0.28], [28, 0.14]]) {
        ctx.save();
        ctx.rotate(-spinSpeed * back);
        ctx.globalAlpha = alpha * spinBlur;
        ctx.drawImage(face, -C, -C);
        ctx.restore();
      }
    }
    ctx.drawImage(face, -C, -C);
    // 概率表联动：悬停/聚焦奖项行时高亮对应色带
    if (hoverBand) {
      const a0 = -Math.PI / 2 + hoverBand.start * SEG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R_FACE, a0, a0 + hoverBand.n * SEG);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,.25)";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(247,201,72,.95)";
      ctx.stroke();
    }
    // 中奖格高光（落针后脉冲，±1 格宽保证 👑 细缝也醒目）
    if (winSlot !== null && winGlow > 0) {
      const a0 = -Math.PI / 2 + (winSlot - 1) * SEG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R_FACE, a0, a0 + 3 * SEG);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,246,216," + (winGlow * 0.5).toFixed(3) + ")";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(247,201,72," + Math.min(1, winGlow + 0.3).toFixed(3) + ")";
      ctx.stroke();
    }
    // 👑 金色细缝星闪（与灯泡交替明暗，随盘转动）
    const ca = -Math.PI / 2 + 0.5 * SEG;
    ctx.save();
    ctx.translate(Math.cos(ca) * R_FACE * 0.8, Math.sin(ca) * R_FACE * 0.8);
    ctx.strokeStyle = "rgba(255,246,216," + (bulbPhase ? 0.35 : 0.9) + ")";
    ctx.lineWidth = 2;
    const sr = bulbPhase ? 6 : 9;
    ctx.beginPath();
    ctx.moveTo(-sr, 0); ctx.lineTo(sr, 0);
    ctx.moveTo(0, -sr); ctx.lineTo(0, sr);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    ctx.restore();
  }

  /* 灯泡慢闪（reduce 时静帧） */
  if (!REDUCED) {
    setInterval(() => { bulbPhase ^= 1; if (!spinning) draw(); }, 700);
  }
  draw();

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  /* 落针高光：中奖格脉冲 2.4s 后转常亮微光 + 指针落针弹跳 */
  function pulseWin(slot) {
    winSlot = slot;
    if (REDUCED) { winGlow = 0.5; draw(); return; }
    const pointerEl = document.querySelector(".wheel-pointer");
    pointerEl.classList.add("pointer-land");
    pointerEl.addEventListener("animationend", () => pointerEl.classList.remove("pointer-land"), { once: true });
    const t0 = performance.now(), DUR = 2400;
    (function pulse(now) {
      const t = (now - t0) / DUR;
      if (t >= 1) { winGlow = 0.3; draw(); return; }
      winGlow = 0.35 + 0.4 * Math.abs(Math.sin(t * Math.PI * 4));
      draw();
      requestAnimationFrame(pulse);
    })(t0);
  }

  /* 服务端定金额 → 在同额格中随机挑一格落针 */
  function spinTo(amount, done) {
    const candidates = [];
    for (let i = 0; i < N; i++) if (SLOTS[i] === amount) candidates.push(i);
    const slot = candidates[Math.floor(Math.random() * candidates.length)];
    // 格中心角（自正上方顺时针）；落针须满足 (中心 + rotation) ≡ 0 (mod 2π)
    const center = (slot + 0.5) * SEG;
    const jitter = (Math.random() - 0.5) * SEG * 0.6;
    const turns = 6 + Math.floor(Math.random() * 2);
    const start = rotation;
    let target = turns * Math.PI * 2 - center + jitter;
    while (target < start + Math.PI * 2 * 4) target += Math.PI * 2;
    winSlot = null;
    winGlow = 0;
    if (REDUCED) {
      rotation = target % (Math.PI * 2);
      pulseWin(slot);
      draw();
      done();
      return;
    }
    const DUR = 4600;
    spinning = true;
    const pointerEl = document.querySelector(".wheel-pointer");
    let lastIdx = -1, tickT = -1e9;
    function launch() {
      const from = rotation;
      const t0 = performance.now();
      let prevRot = from, prevNow = t0;
      (function frame(now) {
        const t = Math.min(1, (now - t0) / DUR);
        rotation = from + (target - from) * easeOutCubic(t);
        // 帧间角速度 → 残影强度（ease-out 减速自然消散）
        const dtms = Math.max(1, now - prevNow);
        spinSpeed = Math.max(0, (rotation - prevRot) / dtms);
        spinBlur = Math.min(1, spinSpeed / 0.02);
        prevRot = rotation; prevNow = now;
        bulbPhase = Math.floor(now / 120) % 2;
        // 指针拨弹：每掠过一格边界，指针被拨起后回落 + 一声轻响
        const idx = Math.floor(((((-rotation) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / SEG);
        if (idx !== lastIdx) { lastIdx = idx; tickT = now; tickSound(); }
        const flick = Math.max(0, 1 - (now - tickT) / 130);
        pointerEl.style.rotate = (-16 * flick) + "deg";
        draw();
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          spinning = false;
          spinSpeed = 0;
          spinBlur = 0;
          rotation = target % (Math.PI * 2);
          pointerEl.style.rotate = "0deg";
          pulseWin(slot);
          draw();
          // 留一拍给落针高光与指针弹跳，再弹庆祝窗
          setTimeout(done, 900);
        }
      })(t0);
    }
    // 起手蓄力：先轻轻回拉再弹射出去（配一声低鸣）
    const WIND = 0.16, WDUR = 260, w0 = performance.now();
    blip(196, 0.3, "sawtooth", 0.05);
    (function windup(now) {
      const t = Math.min(1, (now - w0) / WDUR);
      rotation = start - WIND * easeOutCubic(t);
      draw();
      if (t < 1) requestAnimationFrame(windup); else launch();
    })(w0);
  }

  /* 分级庆祝：¥100 金币雨+旋转光芒 / ¥50 加币 / 其余基础双币；金额滚动定格 */
  function showPrize(amount) {
    const modal = document.querySelector(".prize-modal");
    const burst = document.querySelector(".prize-burst");
    burst.textContent = "";
    modal.classList.remove("prize-jackpot", "prize-big-win");
    if (amount >= 100) {
      modal.classList.add("prize-jackpot");
      $("prizeTitle").textContent = "👑 鸿运当头 · 天选之人";
    } else if (amount >= 50) {
      modal.classList.add("prize-big-win");
      $("prizeTitle").textContent = "🎉 手气爆棚";
    } else {
      $("prizeTitle").textContent = "🧧 恭喜中奖";
    }
    if (!REDUCED) {
      const n = amount >= 100 ? 14 : amount >= 50 ? 8 : 0;
      for (let i = 0; i < n; i++) {
        const c = document.createElement("span");
        c.className = "coin-rain";
        c.textContent = i % 3 === 0 ? "✨" : "🪙";
        c.style.left = (4 + Math.random() * 92) + "%";
        c.style.setProperty("--dur", (1.6 + Math.random() * 1.6) + "s");
        c.style.setProperty("--delay", (Math.random() * 1.2) + "s");
        c.style.setProperty("--drift", (Math.random() * 60 - 30) + "px");
        c.style.fontSize = (16 + Math.random() * 12) + "px";
        burst.appendChild(c);
      }
    }
    $("prizeOverlay").hidden = false;
    countUp($("prizeBig"), amount);
    paintLuck(amount, "luckFill", "luckText");
    const pct = luckPct(amount);
    $("srAnnounce").textContent = "恭喜抽中 " + amount + " 元" + (pct !== null ? "，手气超过 " + pct + "% 的抽奖" : "");
    winSound(amount);
    if (navigator.vibrate) navigator.vibrate(amount >= 100 ? [60, 40, 60, 40, 120] : [50, 30, 50]);
  }

  /* 手气指数：按公示概率算百分位 P(更低)+P(同额)/2，诚实可复现 */
  function luckPct(amount) {
    if (!state || !state.prizes) return null;
    let below = 0, eq = 0;
    for (const p of state.prizes) {
      if (p.amount < amount) below += p.prob;
      else if (p.amount === amount) eq = p.prob;
    }
    return Math.round((below + eq / 2) * 1000) / 10;
  }
  function paintLuck(amount, fillId, textId) {
    const pct = luckPct(amount);
    if (pct === null) return;
    $(textId).textContent = "🍀 手气超过 " + pct + "% 的抽奖（按公示概率）";
    const fill = $(fillId);
    if (REDUCED) { fill.style.width = pct + "%"; return; }
    fill.style.width = "0%";
    requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = pct + "%"; }));
  }

  function countUp(el, amount) {
    if (REDUCED) { el.textContent = "¥" + amount; return; }
    const t0 = performance.now(), DUR = 900;
    (function step(now) {
      const t = Math.min(1, (now - t0) / DUR);
      el.textContent = "¥" + Math.round(amount * easeOutCubic(t));
      if (t < 1) requestAnimationFrame(step);
    })(t0);
  }

  /* 金额 → 色带区间（概率表联动高亮用） */
  function bandOf(amount) {
    let start = 0;
    for (const [amt, n] of BAND_SPEC) {
      if (amt === amount) return { start, n };
      start += n;
    }
    return null;
  }

  let state = null;

  /* 报名/抽奖双窗口 + 暂停（服务端同样拦截，这里只做呈现与提前锁定） */
  function notStarted() {
    return !!(state && state.startAt && serverNow() < Date.parse(state.startAt));
  }
  function signupClosed() {
    return !!(state && (state.paused || notStarted()
      || (state.deadline && serverNow() >= Date.parse(state.deadline))));
  }
  function spinNotStarted() {
    return !!(state && state.spinStartAt && serverNow() < Date.parse(state.spinStartAt));
  }
  function spinOver() {
    return !!(state && state.spinDeadline && serverNow() >= Date.parse(state.spinDeadline));
  }
  function spinBlocked() {
    return !!(state && (state.paused || spinNotStarted() || spinOver()));
  }
  // 风控⑫：本人因重复收款码被锁盘（原因仅站长可见，页面只提示联系站长）
  function locked() {
    return !!(state && state.me && state.me.locked);
  }

  function render() {
    const me = state.me;
    statusEl.textContent = "已有 " + state.entryCount + " 人报名 · " + state.spinCount + " 人已抽中奖金";
    // 报名/抽奖双窗口提示（两窗口独立，各自到点自动开关）
    const closed = signupClosed();
    const notice = $("lotteryNotice");
    if (locked()) {
      notice.textContent = "🔒 转盘已锁定：检测到您的收款码与其他帐号重复，多余码图已清除。每人限一份奖金，如有疑问请联系站长。";
      notice.hidden = false;
    } else if (state.paused) {
      notice.textContent = "⏸ 活动已暂停，请稍后再来";
      notice.hidden = false;
    } else if (notStarted()) {
      notice.textContent = "🕐 报名尚未开始，将于 " + state.startAt.slice(0, 16).replace("T", " ") + " 开放（北京时间），敬请期待！";
      notice.hidden = false;
    } else if (spinNotStarted()) {
      notice.textContent = "🕐 抽奖将于 " + state.spinStartAt.slice(0, 16).replace("T", " ") + " 开放（北京时间）"
        + (closed ? "；报名已截止" : "；报名进行中，可先上传收款码报名") + "，敬请期待！";
      notice.hidden = false;
    } else if (spinOver()) {
      notice.textContent = "⏰ 抽奖已截止，感谢参与！";
      notice.hidden = false;
    } else if (closed) {
      notice.textContent = "⏰ 报名已截止，感谢参与！已报名的朋友仍可抽奖。";
      notice.hidden = false;
    } else if (state.deadline) {
      notice.textContent = "⏳ 报名截止：" + state.deadline.slice(0, 16).replace("T", " ") + "（北京时间）";
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }
    // 中奖跑马灯（内容双份无缝循环，悬停暂停，reduce 静帧）
    const ticker = $("winnerTicker"), track = $("wtTrack");
    if (state.results.length) {
      track.textContent = "";
      const items = state.results.slice(0, 20);
      for (let copy = 0; copy < 2; copy++) {
        for (const r of items) {
          const sp = document.createElement("span");
          // 昵称哈希彩色头像点（同昵称跨会话颜色稳定）
          const dot = document.createElement("i");
          dot.className = "wt-dot";
          let h = 0;
          for (const ch of r.nickname) h = (h * 31 + ch.codePointAt(0)) >>> 0;
          dot.style.background = "hsl(" + (h % 360) + ", 62%, 46%)";
          dot.textContent = r.nickname.charAt(0);
          sp.appendChild(dot);
          sp.appendChild(document.createTextNode("🎉 " + r.nickname + " 抽中 ¥" + r.amount));
          track.appendChild(sp);
        }
      }
      ticker.hidden = false;
      requestAnimationFrame(() => {
        const w = track.scrollWidth / 2;
        track.style.setProperty("--wt-dur", Math.max(12, w / 55) + "s");
      });
    } else {
      ticker.hidden = true;
    }
    $("loginHint").hidden = !!me;
    $("uploadBox").hidden = !me || me.entered || closed || locked();
    $("wheelBox").hidden = !me || !me.entered || me.spun || locked();
    $("myPrizeBox").hidden = !me || !me.spun;
    $("adminBox").hidden = !me || !me.isAdmin;
    if (!spinning) {
      $("spinBtn").disabled = spinBlocked() || locked();
      $("spinBtn").textContent = locked() ? "已锁定" : spinBlocked() ? (state.paused ? "已暂停" : spinNotStarted() ? "未开始" : "已截止") : "抽奖";
    }
    if (me && me.spun) {
      $("myAmount").textContent = "¥" + me.amount;
      paintLuck(me.amount, "luckFill2", "luckText2");
      // 抽奖旅程第三步：返款状态（仅本人 me.paidAt）
      const pay = $("pjPay");
      pay.textContent = me.paidAt ? "✅ 已到账" : "⏳ 待站长返款";
      pay.className = me.paidAt ? "pj-done" : "pj-wait";
    }
    renderReminder();
    paintSpinCountdown();
    paintLocalTime();
    // 概率公示表
    const tb = $("prizeTable").querySelector("tbody");
    tb.textContent = "";
    for (const p of state.prizes) {
      const tr = document.createElement("tr");
      const slots = SLOTS.filter(s => s === p.amount).length;
      const tdAmt = document.createElement("td");
      const chip = document.createElement("span");
      chip.className = "prize-chip";
      chip.style.background = FACE[p.amount].bg;
      tdAmt.appendChild(chip);
      tdAmt.appendChild(document.createTextNode((p.amount === 100 ? "👑 " : "") + "¥" + p.amount));
      tr.appendChild(tdAmt);
      for (const txt of [Math.round(p.prob * 100) + "%", slots + " / " + N + " 格"]) {
        const td = document.createElement("td");
        td.textContent = txt;
        tr.appendChild(td);
      }
      if (p.amount === 100) tr.className = "prize-top";
      // 概率表↔转盘联动：悬停/聚焦/点按行 → 对应色带高亮
      tr.classList.add("prize-row");
      tr.tabIndex = 0;
      tr.setAttribute("aria-label", "在转盘上高亮 ¥" + p.amount + " 色带");
      const band = bandOf(p.amount);
      const on = () => { hoverBand = band; tr.classList.add("prize-row-active"); draw(); };
      const off = () => { hoverBand = null; tr.classList.remove("prize-row-active"); draw(); };
      const toggle = () => { hoverBand === band ? off() : on(); };
      if (TOUCH) {
        tr.addEventListener("click", toggle);
      } else {
        tr.addEventListener("mouseenter", on);
        tr.addEventListener("mouseleave", off);
      }
      tr.addEventListener("focus", on);
      tr.addEventListener("blur", off);
      tr.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
      });
      tb.appendChild(tr);
    }
    // 最新中奖
    $("resultsBox").hidden = !state.results.length;
    const ul = $("resultList");
    ul.textContent = "";
    const maxAmt = state.results.length ? Math.max.apply(null, state.results.map(r => r.amount)) : 0;
    for (const r of state.results.slice(0, 20)) {
      const li = document.createElement("li");
      const left = document.createElement("span");
      left.className = "lr-left";
      const nick = document.createElement("span");
      const isStar = state.results.length >= 2 && r.amount === maxAmt;
      nick.textContent = (isStar ? "👑 " : "") + r.nickname;
      if (isStar) { nick.className = "lr-star"; nick.title = "手气王：当前榜首金额"; }
      const when = document.createElement("small");
      when.textContent = relTime(r.at);
      left.appendChild(nick);
      left.appendChild(when);
      const amt = document.createElement("b");
      amt.className = "lr-amt lr-" + r.amount;
      amt.textContent = "¥" + r.amount;
      li.appendChild(left);
      li.appendChild(amt);
      ul.appendChild(li);
    }
    if (me && me.isAdmin) loadAdmin();
  }

  function loadAdmin() {
    api("/api/lottery/admin")
      .then(j => {
        const box = $("participantList");
        box.textContent = "";
        if (!j.participants.length) {
          const p = document.createElement("p");
          p.className = "create-note";
          p.textContent = "还没有人报名。";
          box.appendChild(p);
          return;
        }
        for (const p of j.participants) {
          const row = document.createElement("div");
          row.className = "lottery-participant";
          const info = document.createElement("div");
          info.className = "lp-info";
          const nick = document.createElement("b");
          nick.textContent = p.nickname;
          const badge = document.createElement("span");
          badge.className = p.paidAt ? "lp-paid" : ("lp-amount" + (p.amount ? "" : " lp-pending"));
          badge.textContent = p.paidAt ? "✅ 已返款 ¥" + p.amount
            : (p.amount ? "应付 ¥" + p.amount : "未抽奖");
          const at = document.createElement("span");
          at.textContent = "上传于 " + (p.uploadedAt || "").slice(0, 16).replace("T", " ");
          info.appendChild(nick);
          info.appendChild(badge);
          info.appendChild(at);
          const img = document.createElement("img");
          img.src = "/api/lottery/qr/" + p.uid;
          img.alt = p.nickname + " 的支付宝收款码";
          img.loading = "lazy";
          img.addEventListener("click", () => window.open(img.src, "_blank"));
          row.appendChild(info);
          row.appendChild(img);
          box.appendChild(row);
        }
      })
      .catch(err => toast(err.message, 3200));
  }

  function relTime(iso) {
    if (!iso) return "";
    const d = serverNow() - new Date(iso).getTime();
    if (d < 60000) return "刚刚";
    if (d < 3600000) return Math.floor(d / 60000) + " 分钟前";
    if (d < 86400000) return Math.floor(d / 3600000) + " 小时前";
    return Math.floor(d / 86400000) + " 天前";
  }

  /* 跨年倒计时（北京时间 2027-01-01 00:00），精确到秒 */
  const NY_TARGET = new Date("2027-01-01T00:00:00+08:00").getTime();
  function tickCountdown() {
    if (document.hidden) return;
    const el = $("nyCountdown");
    const d = NY_TARGET - serverNow();
    if (d <= 0) { el.textContent = "🎊 2027 新年快乐！好运常伴"; return; }
    const days = Math.floor(d / 86400000);
    const hrs = String(Math.floor(d % 86400000 / 3600000)).padStart(2, "0");
    const mins = String(Math.floor(d % 3600000 / 60000)).padStart(2, "0");
    const secs = String(Math.floor(d % 60000 / 1000)).padStart(2, "0");
    el.textContent = "🎆 距 2027 新年还有 " + days + " 天 " + hrs + ":" + mins + ":" + secs;
  }
  tickCountdown();
  setInterval(tickCountdown, 1000);

  /* ---- 面向报名者/中奖者的提醒：个性化横幅 + 抽奖倒计时 + 浏览器通知(opt-in) + .ics 日历 ----
     远程用户收不到本机桌面 toast（站点无邮件/短信/push），故提醒走三条可达渠道：
     ① 回访时页内个性化横幅 ② opt-in 浏览器 Notification（页面开着时：抽奖开放/返款到账）
     ③ 可下载 .ics 日历提醒（抽奖开放，由用户自己的日历 App 提前 15 分钟提醒）。
     数据全部来自既有 /api/lottery（me/spinStartAt/spinDeadline），无服务端改动。 */
  function fmtTime(iso) { return (iso || "").slice(0, 16).replace("T", " "); }
  function fmtDur(ms) {
    if (!(ms > 0)) return "00:00:00";
    const days = Math.floor(ms / 86400000);
    const hrs = String(Math.floor(ms % 86400000 / 3600000)).padStart(2, "0");
    const mins = String(Math.floor(ms % 3600000 / 60000)).padStart(2, "0");
    const secs = String(Math.floor(ms % 60000 / 1000)).padStart(2, "0");
    return (days > 0 ? days + " 天 " : "") + hrs + ":" + mins + ":" + secs;
  }

  /* 个性化提醒横幅：按 me 状态给报名者/中奖者下一步指引（昵称不入横幅，杜绝注入） */
  function setReminder(icon, msg, cls) {
    const box = $("myReminder");
    box.className = "my-reminder " + cls;
    box.textContent = "";
    const ic = document.createElement("span");
    ic.className = "mr-icon"; ic.textContent = icon;
    const tx = document.createElement("span");
    tx.className = "mr-text"; tx.textContent = msg;
    box.appendChild(ic); box.appendChild(tx);
    box.hidden = false;
  }
  function renderReminder() {
    const me = state.me;
    const box = $("myReminder"), tools = $("reminderTools");
    if (!me) { box.hidden = true; tools.hidden = true; return; }
    tools.hidden = false;
    const now = serverNow();
    // .ics 仅在对应时刻尚未来临时可下载：抽奖开放提醒 / 报名截止提醒（后者面向未报名者）
    $("icsBtn").hidden = !(state.spinStartAt && now < Date.parse(state.spinStartAt));
    $("icsSignupBtn").hidden = !(state.deadline && now < Date.parse(state.deadline)
      && !me.entered && !me.locked && !signupClosed());
    if (me.locked) { box.hidden = true; return; }  // 锁盘公告已由 lotteryNotice 呈现
    if (me.spun) {
      if (me.paidAt) setReminder("✅", "奖金 ¥" + me.amount + " 已返款，请查收支付宝！感谢参与 🧧", "my-reminder-paid");
      else setReminder("🎉", "你已中奖 ¥" + me.amount + "！站长将按你的收款码转账，请留意支付宝到账。", "my-reminder-win");
    } else if (me.entered) {
      if (state.paused) setReminder("⏸", "活动暂停中，你已报名，恢复后即可抽奖 🎡", "my-reminder-wait");
      else if (spinNotStarted()) setReminder("✅", "你已报名！抽奖将于 " + fmtTime(state.spinStartAt) + " 开放（北京时间），到点回来转一次必中奖 🎡", "my-reminder-wait");
      else if (spinOver()) setReminder("⏰", "抽奖已截止，你已报名但未能抽奖，感谢参与 🙏", "my-reminder-wait");
      else setReminder("🎡", "抽奖已开放！你已报名，快来转一次（每人一次必中 ¥5–100）👇", "my-reminder-go");
    } else {
      if (signupClosed()) setReminder("📷", "报名已截止，下次早点来上传收款码哦 🙏", "my-reminder-wait");
      else if (spinNotStarted()) setReminder("📷", "上传收款码即可报名，抽奖将于 " + fmtTime(state.spinStartAt) + " 开放 🎡", "my-reminder-go");
      else setReminder("📷", "上传收款码即可报名，抽奖已开放，转一次必中奖 🎡", "my-reminder-go");
    }
  }

  /* opt-in 浏览器通知：仅页面开着时可达（无 Service Worker/push），偏好持久化 */
  const NOTIFY_KEY = "ny_lottery_notify";
  const notifySupported = "Notification" in window;
  const notifyBtn = $("notifyBtn");
  let notifyOn = false;
  try { notifyOn = localStorage.getItem(NOTIFY_KEY) === "1"; } catch (e) {}
  function notify(title, body) {
    if (!notifyOn || !notifySupported || Notification.permission !== "granted") return;
    try {
      const n = new Notification(title, { body: body, tag: "ny-lottery", renotify: true });
      n.onclick = () => { try { window.focus(); } catch (e) {} n.close(); };
    } catch (e) {}
  }
  function paintNotifyBtn() {
    if (!notifySupported) {
      notifyBtn.textContent = "🔕 浏览器不支持提醒"; notifyBtn.disabled = true;
      notifyBtn.setAttribute("aria-pressed", "false"); return;
    }
    if (Notification.permission === "denied") {
      notifyBtn.textContent = "🔕 提醒被浏览器拒绝"; notifyBtn.disabled = true;
      notifyBtn.setAttribute("aria-pressed", "false"); return;
    }
    notifyBtn.disabled = false;
    const on = notifyOn && Notification.permission === "granted";
    notifyBtn.textContent = on ? "🔔 提醒已开" : "🔔 开启提醒";
    notifyBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  notifyBtn.addEventListener("click", () => {
    if (!notifySupported) { toast("当前浏览器不支持桌面提醒，可改用 📅 日历提醒", 3600); return; }
    if (Notification.permission === "denied") { toast("提醒权限已被拒绝，请在浏览器地址栏的站点设置中允许通知", 4200); return; }
    if (notifyOn && Notification.permission === "granted") {
      notifyOn = false; try { localStorage.setItem(NOTIFY_KEY, "0"); } catch (e) {}
      paintNotifyBtn(); toast("已关闭抽奖提醒 🔕"); return;
    }
    const enable = () => {
      notifyOn = true; try { localStorage.setItem(NOTIFY_KEY, "1"); } catch (e) {}
      paintNotifyBtn();
      toast("提醒已开启 🔔 抽奖开放/返款到账会通知你（请保持本页开着）", 4600);
      notify("🔔 抽奖提醒已开启", "抽奖开放、奖金到账时会在桌面通知你（请保持本页开着）");
    };
    if (Notification.permission === "granted") { enable(); return; }
    try {
      const p = Notification.requestPermission();
      if (p && p.then) p.then(perm => {
        if (perm === "granted") enable();
        else { paintNotifyBtn(); toast(perm === "denied" ? "提醒权限被拒绝，可改用 📅 日历提醒" : "未授权提醒，可改用 📅 日历提醒", 3600); }
      }).catch(() => paintNotifyBtn());
      else paintNotifyBtn();
    } catch (e) { paintNotifyBtn(); }
  });

  /* 抽奖倒计时 + 到点开放提醒（1s tick 精确到秒；隐藏时只停 DOM 更新，开放检测仍跑） */
  let spinWasNotStarted = null;
  function onSpinOpen() {
    notify("🎡 抽奖已开放！", "每人一次必中 ¥5–100，快来转一次！");
    if (!document.hidden) { toast("🎡 抽奖已开放！快来转一次", 4200); blip(1047, 0.18, "triangle", 0.09); render(); }
  }
  function paintSpinCountdown() {
    const el = $("spinCountdown");
    if (!state) { el.hidden = true; return; }
    if (spinNotStarted()) {
      el.hidden = false;
      el.textContent = "🎡 距抽奖开放还有 " + fmtDur(Date.parse(state.spinStartAt) - serverNow());
    } else if (!spinOver() && !state.paused && state.spinDeadline) {
      el.hidden = false;
      el.textContent = "⏳ 距抽奖截止还有 " + fmtDur(Date.parse(state.spinDeadline) - serverNow());
    } else { el.hidden = true; }
  }
  function tickSpin() {
    if (!state) return;
    const notStarted = spinNotStarted();
    if (!document.hidden) paintSpinCountdown();
    if (spinWasNotStarted === true && !notStarted && !state.paused) onSpinOpen();
    spinWasNotStarted = notStarted;
  }

  /* 📅 .ics 抽奖日历提醒（镜像 app.js 拆信提醒：VEVENT + VALARM 提前 15 分钟，本机生成） */
  $("icsBtn").addEventListener("click", () => {
    if (!state || !state.spinStartAt) { toast("抽奖时间尚未设置，无法生成日历提醒"); return; }
    const dt = new Date(state.spinStartAt);
    if (isNaN(dt.getTime())) { toast("抽奖时间读取失败"); return; }
    if (dt.getTime() <= serverNow()) { toast("抽奖已开放，直接来转即可 🎡"); return; }
    const z = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const end = state.spinDeadline ? new Date(state.spinDeadline) : new Date(dt.getTime() + 3600000);
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//newyear-wall//lottery//CN",
      "BEGIN:VEVENT",
      "UID:lottery-spin-" + z(dt) + "@newyear.zzurvanaes.info",
      "DTSTAMP:" + z(new Date()),
      "DTSTART:" + z(dt),
      "DTEND:" + z(end),
      "SUMMARY:🎡 跨年转盘抽奖开放（每人一次必中 ¥5–100）",
      "DESCRIPTION:上传支付宝收款码报名后转盘 → https://newyear.zzurvanaes.info/lottery",
      "URL:https://newyear.zzurvanaes.info/lottery",
      "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY",
      "DESCRIPTION:跨年转盘抽奖即将开放", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    a.download = "跨年转盘抽奖提醒.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("抽奖提醒已下载，导入日历即可 📅（提前 15 分钟提醒）", 3800);
  });

  /* 📅 报名截止日历提醒（面向未报名者：截止前 1 小时提醒，别错过报名） */
  $("icsSignupBtn").addEventListener("click", () => {
    if (!state || !state.deadline) { toast("报名截止时间尚未设置，无法生成日历提醒"); return; }
    const dt = new Date(state.deadline);
    if (isNaN(dt.getTime())) { toast("报名截止时间读取失败"); return; }
    if (dt.getTime() <= serverNow()) { toast("报名已截止，下次早点来哦 🙏"); return; }
    const z = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const start = new Date(dt.getTime() - 3600000);
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//newyear-wall//lottery//CN",
      "BEGIN:VEVENT",
      "UID:lottery-signup-" + z(dt) + "@newyear.zzurvanaes.info",
      "DTSTAMP:" + z(new Date()),
      "DTSTART:" + z(start),
      "DTEND:" + z(dt),
      "SUMMARY:📷 跨年转盘报名即将截止（上传收款码报名）",
      "DESCRIPTION:报名截止 " + fmtTime(state.deadline) + " 北京时间 → https://newyear.zzurvanaes.info/lottery",
      "URL:https://newyear.zzurvanaes.info/lottery",
      "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY",
      "DESCRIPTION:跨年转盘报名即将截止，尽快上传收款码", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    a.download = "跨年转盘报名截止提醒.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("报名截止提醒已下载，导入日历即可 📅（提前 1 小时提醒）", 3800);
  });

  /* 本地时间换算：把抽奖开放/报名截止时刻按用户设备时区显示一行（海外用户友好） */
  function paintLocalTime() {
    const el = $("localTime");
    if (!state) { el.hidden = true; return; }
    const fmt = iso => {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return null;
      try {
        return d.toLocaleString(undefined, {
          month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
          timeZoneName: "short"
        });
      } catch (e) { return d.toLocaleString(); }
    };
    const parts = [];
    if (state.spinStartAt && spinNotStarted()) { const s = fmt(state.spinStartAt); if (s) parts.push("抽奖开放 " + s); }
    if (state.deadline && !signupClosed()) { const s = fmt(state.deadline); if (s) parts.push("报名截止 " + s); }
    if (!parts.length) { el.hidden = true; return; }
    el.textContent = "🌐 你的本地时间：" + parts.join(" · ");
    el.hidden = false;
  }

  paintNotifyBtn();
  tickSpin();
  setInterval(tickSpin, 1000);
  /* 回到前台即刷新倒计时与横幅（隐藏期间轮询只更新数据不重绘） */
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { tickCountdown(); tickSpin(); if (state) render(); }
  });

  /* PWA：可安装到主屏（回访率＝页内提醒主渠道）；SW 仅缓存 lottery 外壳，/api/ 绝不缓存，其余透传 */
  if ("serviceWorker" in navigator &&
      (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    });
  }

  /* ---- 中奖分享卡片：1080×1080 红金卡 + 离线 QR，本机生成不经服务端 ---- */
  function drawShareCard(amount, nick, pct) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1080;
    const x = cv.getContext("2d");
    const bg = x.createLinearGradient(0, 0, 0, 1080);
    bg.addColorStop(0, "#5c161d");
    bg.addColorStop(1, "#1c0508");
    x.fillStyle = bg;
    x.fillRect(0, 0, 1080, 1080);
    // 洒金点（固定种子，卡片可复现）
    let seed = amount * 7919 + 13;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    x.fillStyle = "rgba(247,201,72,.35)";
    for (let i = 0; i < 70; i++) {
      x.beginPath();
      x.arc(rnd() * 1080, rnd() * 1080, 0.8 + rnd() * 2, 0, Math.PI * 2);
      x.fill();
    }
    // 静态烟花两朵
    for (const [fx0, fy0, fr] of [[190, 180, 90], [890, 150, 70]]) {
      x.strokeStyle = "rgba(255,214,140,.5)";
      x.lineWidth = 2;
      for (let i = 0; i < 18; i++) {
        const a = i / 18 * Math.PI * 2;
        x.beginPath();
        x.moveTo(fx0 + Math.cos(a) * fr * 0.35, fy0 + Math.sin(a) * fr * 0.35);
        x.lineTo(fx0 + Math.cos(a) * fr, fy0 + Math.sin(a) * fr);
        x.stroke();
      }
    }
    // 金双线框 + 四角饰件
    x.strokeStyle = "#d9a93c"; x.lineWidth = 4; x.strokeRect(28, 28, 1024, 1024);
    x.strokeStyle = "rgba(247,201,72,.5)"; x.lineWidth = 1.5; x.strokeRect(44, 44, 992, 992);
    x.strokeStyle = "#f7c948"; x.lineWidth = 4; x.lineCap = "round";
    for (const [cx0, cy0, mx, my] of [[60, 60, 1, 1], [1020, 60, -1, 1], [60, 1020, 1, -1], [1020, 1020, -1, -1]]) {
      x.beginPath();
      x.moveTo(cx0 + 30 * mx, cy0); x.lineTo(cx0, cy0); x.lineTo(cx0, cy0 + 30 * my);
      x.stroke();
    }
    x.textAlign = "center";
    x.fillStyle = "#f7c948";
    x.font = "bold 60px 'Microsoft JhengHei',sans-serif";
    x.fillText("🎡 2027 跨年幸运转盘", 540, 190);
    x.fillStyle = "#f3d9a0";
    x.font = "30px 'Microsoft JhengHei',sans-serif";
    x.fillText("每人一次 · 必中 ¥5–¥100", 540, 248);
    x.fillStyle = "#ffe9b8";
    x.font = "42px 'Microsoft JhengHei',sans-serif";
    x.fillText(amount >= 100 ? "👑 我抽中了 👑" : "我抽中了", 540, 420);
    const gold = x.createLinearGradient(0, 460, 0, 640);
    gold.addColorStop(0, "#ffe9a8");
    gold.addColorStop(0.5, "#f7c948");
    gold.addColorStop(1, "#d9a93c");
    x.fillStyle = gold;
    x.font = "800 190px 'Microsoft JhengHei',sans-serif";
    x.fillText("¥" + amount, 540, 620);
    x.fillStyle = "#ffe9b8";
    x.font = "bold 44px 'Microsoft JhengHei',sans-serif";
    x.fillText(amount >= 100 ? "👑 天选之人" : amount >= 50 ? "🎉 手气爆棚" : "🧧 好运入账", 540, 686);
    if (pct != null) {
      x.fillStyle = "#f3d9a0";
      x.font = "32px 'Microsoft JhengHei',sans-serif";
      x.fillText("🍀 手气超过 " + pct + "% 的抽奖（按公示概率）", 540, 744);
    }
    x.fillStyle = "#f3d9a0";
    x.font = "30px 'Microsoft JhengHei',sans-serif";
    x.fillText("—— " + (nick || "神秘好友") + " 的手气 ——", 540, 792);
    x.strokeStyle = "rgba(217,169,60,.6)"; x.lineWidth = 2;
    x.beginPath(); x.moveTo(120, 820); x.lineTo(960, 820); x.stroke();
    // 离线 QR（指向转盘页）
    const qr = qrcode(0, "M");
    qr.addData(location.origin + "/lottery");
    qr.make();
    const n = qr.getModuleCount(), qs = 190, cell = qs / (n + 8), qx = 90, qy = 848;
    x.fillStyle = "#fff"; x.fillRect(qx, qy, qs, qs);
    x.fillStyle = "#000";
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++)
        if (qr.isDark(r, c)) x.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell + 0.3, cell + 0.3);
    x.strokeStyle = "#d9a93c"; x.lineWidth = 3; x.strokeRect(qx - 8, qy - 8, qs + 16, qs + 16);
    x.textAlign = "left";
    x.fillStyle = "#f7c948";
    x.font = "bold 38px 'Microsoft JhengHei',sans-serif";
    x.fillText("扫码试试手气 →", 330, 900);
    x.fillStyle = "#f3d9a0";
    x.font = "30px 'Microsoft JhengHei',sans-serif";
    x.fillText("newyear.zzurvanaes.info/lottery", 330, 955);
    x.fillText(new Date().toLocaleDateString("zh-CN") + " · 跨年开奖", 330, 1005);
    return cv.toDataURL("image/png");
  }

  let shareUrl = null;
  function openShare() {
    if (!state || !state.me || !state.me.spun) return;
    shareUrl = drawShareCard(state.me.amount, state.me.nickname, luckPct(state.me.amount));
    $("shareImg").src = shareUrl;
    $("shareOverlay").hidden = false;
  }
  $("shareBtn").addEventListener("click", openShare);
  $("shareBtn2").addEventListener("click", openShare);
  $("shareDownload").addEventListener("click", () => {
    if (!shareUrl) return;
    const a = document.createElement("a");
    a.href = shareUrl;
    a.download = "跨年转盘-¥" + state.me.amount + ".png";
    a.click();
    toast("卡片已保存，快去分享 📸");
  });
  $("shareCopy").addEventListener("click", () => {
    const txt = "我在 2027 跨年幸运转盘抽中了 ¥" + state.me.amount + "！🎡 每人一次必中 ¥5–¥100，来试试手气 → " + location.origin + "/lottery";
    const done = () => toast("分享文案已复制 📋");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(() => fallbackCopy(txt, done));
    } else fallbackCopy(txt, done);
  });
  function fallbackCopy(txt, done) {
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { toast("复制失败，请手动长按图片分享"); }
    ta.remove();
  }
  function closeShare() { $("shareOverlay").hidden = true; }
  $("shareClose").addEventListener("click", closeShare);

  /* ---- 环境烟花：轻量粒子，间歇绽放，页面隐藏时暂停 ---- */
  const fx = $("lotteryFx"), fxc = fx.getContext("2d");
  let parts = [], fxRun = false;
  function fxSize() { fx.width = innerWidth; fx.height = innerHeight; }
  fxSize();
  addEventListener("resize", fxSize);
  function fxBurst(x0, y0) {
    const color = ["#f7c948", "#ff6b5e", "#ffe9a8", "#ff9d7a"][Math.floor(Math.random() * 4)];
    const n = 26 + Math.floor(Math.random() * 14);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 1.2 + Math.random() * 2.6;
      parts.push({ x: x0, y: y0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.008 + Math.random() * 0.012, color, r: 1.2 + Math.random() * 1.8 });
    }
    if (!fxRun) { fxRun = true; requestAnimationFrame(fxFrame); }
  }
  function fxFrame() {
    fxc.clearRect(0, 0, fx.width, fx.height);
    fxc.globalCompositeOperation = "lighter";
    parts = parts.filter(p => p.life > 0);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.02; p.vx *= 0.985; p.vy *= 0.985; p.life -= p.decay;
      fxc.globalAlpha = Math.max(0, p.life) * 0.8;
      fxc.fillStyle = p.color;
      fxc.beginPath();
      fxc.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      fxc.fill();
    }
    fxc.globalAlpha = 1;
    fxc.globalCompositeOperation = "source-over";
    if (parts.length) requestAnimationFrame(fxFrame); else fxRun = false;
  }
  function scheduleBurst() {
    setTimeout(() => {
      if (!document.hidden && !REDUCED) fxBurst(fx.width * (0.12 + Math.random() * 0.76), fx.height * (0.08 + Math.random() * 0.4));
      scheduleBurst();
    }, 4500 + Math.random() * 4500);
  }
  if (!REDUCED) scheduleBurst();

  /* 待机缓转：已解锁未抽时转盘缓慢自转营造期待（reduce/隐藏/已抽/离屏即停省电） */
  let wheelVisible = true;
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(es => { wheelVisible = es[0].isIntersecting; }, { threshold: 0.05 })
      .observe($("wheelWrap"));
  }
  let lastIdle = performance.now();
  (function idleFrame(now) {
    const dt = Math.min(100, now - lastIdle);
    lastIdle = now;
    if (!REDUCED && !spinning && !document.hidden && wheelVisible && !spinBlocked()
        && state && state.me && state.me.entered && !state.me.spun) {
      rotation = (rotation + dt * 0.00008) % (Math.PI * 2);
      draw();
    }
    requestAnimationFrame(idleFrame);
  })(lastIdle);

  function load() {
    api("/api/lottery")
      .then(j => { state = j; pollETag = lastETag; $("retryBtn").hidden = true; render(); })
      .catch(err => { statusEl.textContent = err.message; $("retryBtn").hidden = false; });
  }
  $("retryBtn").addEventListener("click", () => {
    $("retryBtn").hidden = true; statusEl.textContent = "重新加载中…"; load();
  });

  /* 实时中奖播报：30s 轻量轮询；旋转中跳过。页面隐藏时仍轮询（只更新数据+发桌面提醒，
     不重绘/toast），回到前台由 visibilitychange 即时刷新；返款到账即使后台也通知本人 */
  setInterval(() => {
    if (spinning) return;
    // 条件 GET：带 If-None-Match，服务端无变化回 304（省带宽省 DB）；304 直接跳过
    const headers = pollETag ? { "If-None-Match": pollETag } : {};
    fetch("/api/lottery", { headers, cache: "no-store" }).then(r => {
      syncClock(r);
      if (r.status === 304) return null;
      const et = r.headers.get("ETag"); if (et) pollETag = et;
      return r.json();
    }).then(j => {
      if (!j) return;   // 304 无变化
      let changed = true, paidFlip = false;
      if (state) {
        const key = r => r.nickname + "|" + r.amount + "|" + r.at;
        const seen = new Set(state.results.map(key));
        const fresh = j.results.filter(r => !seen.has(key(r)));
        paidFlip = !!(j.me && j.me.paidAt && state.me && state.me.spun && !state.me.paidAt);
        if (!document.hidden) {
          if (fresh.length) {
            const r = fresh[0];
            toast("🎉 " + r.nickname + " 抽中 ¥" + r.amount + (fresh.length > 1 ? "（等 " + fresh.length + " 人）" : ""));
            blip(1047, 0.15, "triangle", 0.08);
          }
          if (paidFlip) toast("💸 站长已返款，请留意支付宝到账", 4200);
        }
        changed = fresh.length > 0 || j.entryCount !== state.entryCount
          || JSON.stringify(j.me) !== JSON.stringify(state.me)
          || j.paused !== state.paused || j.deadline !== state.deadline || j.startAt !== state.startAt
          || j.spinStartAt !== state.spinStartAt || j.spinDeadline !== state.spinDeadline;
      }
      // 桌面提醒（opt-in）：本人返款到账，页面在后台也通知
      if (paidFlip) notify("💸 奖金已到账", "你的 ¥" + j.me.amount + " 奖金已返款，请查收支付宝！");
      const wasClosed = signupClosed(), wasSpin = spinBlocked();
      state = j;
      // 无变化不重绘，避免跑马灯每 30s 跳回起点；窗口到点翻转即时刷新；隐藏时不重绘
      if (!document.hidden && (changed || signupClosed() !== wasClosed || spinBlocked() !== wasSpin)) render();
    }).catch(() => {});
  }, 30000);

  /* 选图 / 拖入 / 粘贴即预览；上传走 base64 JSON（与站点其余 API 同形） */
  let dataUrl = null;
  let qrText = null;  // jsQR 解码出的收款码内容（同码不同图跨帐号检测用；解码失败=null 不影响上传）
  function decodeQrText(url) {
    qrText = null;
    if (typeof jsQR !== "function") return;
    const img = new Image();
    img.onload = () => {
      try {
        const cap = 1600;  // 超大图缩采样，兼顾解码率与性能
        const sc = Math.min(1, cap / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * sc));
        const h = Math.max(1, Math.round(img.height * sc));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const cx = cv.getContext("2d", { willReadFrequently: true });
        cx.drawImage(img, 0, 0, w, h);
        const r = jsQR(cx.getImageData(0, 0, w, h).data, w, h);
        if (r && r.data) qrText = r.data;
      } catch (e) { /* 解码失败静默：字节指纹仍兜底 */ }
    };
    img.src = url;
  }
  function acceptFile(f) {
    dataUrl = null;
    qrText = null;
    $("qrPreview").hidden = true;
    $("qrPreview").classList.remove("zoomed");
    $("qrMeta").hidden = true;
    if (!f) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { toast("请选择 PNG/JPG/GIF/WebP 图片"); return; }
    if (f.size > 2 * 1024 * 1024) { toast("图片不能超过 2MB，请压缩后再传"); return; }
    const fr = new FileReader();
    fr.onload = () => {
      dataUrl = fr.result;
      decodeQrText(dataUrl);
      $("qrPreview").src = dataUrl;
      $("qrPreview").hidden = false;
      const meta = $("qrMeta");
      meta.textContent = "📎 " + f.name + " · " + Math.max(1, Math.round(f.size / 1024)) + " KB（点图可放大核对）";
      meta.hidden = false;
    };
    fr.readAsDataURL(f);
  }
  $("qrPreview").addEventListener("click", () => $("qrPreview").classList.toggle("zoomed"));
  $("qrFile").addEventListener("change", () => acceptFile($("qrFile").files[0]));
  const upBox = $("uploadBox");
  ["dragenter", "dragover"].forEach(ev => upBox.addEventListener(ev, e => {
    e.preventDefault();
    upBox.classList.add("drag-over");
  }));
  ["dragleave", "drop"].forEach(ev => upBox.addEventListener(ev, e => {
    e.preventDefault();
    upBox.classList.remove("drag-over");
  }));
  upBox.addEventListener("drop", e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) acceptFile(f);
  });
  document.addEventListener("paste", e => {
    if (upBox.hidden) return;
    const items = (e.clipboardData || {}).items || [];
    for (const it of items) {
      if (it.kind === "file" && /^image\//.test(it.type)) {
        const f = it.getAsFile();
        if (f) { acceptFile(f); toast("已读取剪贴板截图 📋"); }
        e.preventDefault();
        return;
      }
    }
  });

  $("uploadBtn").addEventListener("click", () => {
    if (!dataUrl) { toast("先选择收款码截图"); return; }
    $("uploadBtn").disabled = true;
    api("/api/lottery/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl, qrText: qrText }),
    })
      .then(() => { toast("报名成功！转盘已解锁 🎡", 3200); load(); })
      .catch(err => toast(err.message, 3600))
      .finally(() => { $("uploadBtn").disabled = false; });
  });

  $("withdrawBtn").addEventListener("click", () => {
    if (!confirm("确定撤回报名？本机保存的收款码会一并删除。")) return;
    api("/api/lottery/entry", { method: "DELETE" })
      .then(() => { toast("已撤回，收款码已删除"); load(); })
      .catch(err => toast(err.message, 3200));
  });

  $("spinBtn").addEventListener("click", () => {
    if (spinning) return;
    if (spinBlocked()) {
      toast(state.paused ? "⏸ 活动已暂停，请稍后再来"
        : spinNotStarted() ? "🕐 抽奖尚未开始，敬请期待" : "⏰ 抽奖已截止", 3200);
      return;
    }
    if (!confirm("每人只能抽一次，转完即定格。开始抽奖？")) return;
    $("spinBtn").disabled = true;
    $("spinBtn").textContent = "转动中…";
    $("spinBtn").setAttribute("aria-busy", "true");
    // 先向服务端要结果（防篡改），再播转盘动画落到对应格
    api("/api/lottery/spin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
      .then(j => {
        spinTo(j.amount, () => {
          $("spinBtn").setAttribute("aria-busy", "false");
          showPrize(j.amount);
          load();
        });
      })
      .catch(err => {
        toast(err.message, 3600);
        $("spinBtn").disabled = false;
        $("spinBtn").textContent = "抽奖";
        $("spinBtn").setAttribute("aria-busy", "false");
        load();
      });
  });

  function closePrize() {
    $("prizeOverlay").hidden = true;
    document.querySelector(".prize-burst").textContent = "";
    if (!$("myPrizeBox").hidden) $("shareBtn2").focus();
  }
  $("prizeClose").addEventListener("click", closePrize);
  /* Esc / 点遮罩关闭弹窗（分享层优先），关闭后焦点回到可见操作 */
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("shareOverlay").hidden) closeShare();
    else if (!$("prizeOverlay").hidden) closePrize();
  });
  [["prizeOverlay", closePrize], ["shareOverlay", closeShare]].forEach(([id, fn]) => {
    $(id).addEventListener("click", e => { if (e.target === $(id)) fn(); });
  });

  load();
})();