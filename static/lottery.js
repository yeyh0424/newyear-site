/* 新年祝福 — 跨年幸运转盘（收款码报名 + 服务端加权抽奖，每人一次） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const statusEl = $("lotteryStatus");
  const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function toast(msg, ms) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2800);
  }

  function api(path, opts) {
    return fetch(path, opts).then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "操作失败");
        return j;
      });
  }

  /* ---- 转盘布局：100 格与概率一一对应（100×1 / 50×14 / 20×20 / 10×20 / 5×45），
     连续色带宽度＝概率；👑 金色细缝为 ¥100（1%） ---- */
  const BAND_SPEC = [[100, 1], [50, 14], [20, 20], [10, 20], [5, 45]];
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

  function draw() {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.translate(C, C);
    // 金色外圈
    ctx.beginPath();
    ctx.arc(0, 0, R_RIM, 0, Math.PI * 2);
    const rim = ctx.createRadialGradient(0, -60, 120, 0, 0, R_RIM);
    rim.addColorStop(0, "#f9d976");
    rim.addColorStop(0.8, "#d9a93c");
    rim.addColorStop(1, "#a8781c");
    ctx.fillStyle = rim;
    ctx.fill();
    // 面盘（随 rotation 旋转）
    ctx.save();
    ctx.rotate(rotation);
    ctx.drawImage(face, -C, -C);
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
    // 圈上 20 颗灯泡（不随盘转，交替闪烁；与格数解耦）
    const BULBS = 20;
    for (let i = 0; i < BULBS; i++) {
      const a = -Math.PI / 2 + (i + 0.5) * (Math.PI * 2 / BULBS);
      const x = Math.cos(a) * (R_FACE + (R_RIM - R_FACE) / 2 + 4);
      const y = Math.sin(a) * (R_FACE + (R_RIM - R_FACE) / 2 + 4);
      const lit = (i + bulbPhase) % 2 === 0;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = lit ? "#fff6d8" : "#b8860b";
      ctx.fill();
      if (lit) {
        ctx.beginPath();
        ctx.arc(x, y, 13, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,246,216,.28)";
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /* 灯泡慢闪（reduce 时静帧） */
  if (!REDUCED) {
    setInterval(() => { bulbPhase ^= 1; if (!spinning) draw(); }, 700);
  }
  draw();

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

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
    if (REDUCED) {
      rotation = target % (Math.PI * 2);
      draw();
      done();
      return;
    }
    const DUR = 4600;
    const t0 = performance.now();
    spinning = true;
    (function frame(now) {
      const t = Math.min(1, (now - t0) / DUR);
      rotation = start + (target - start) * easeOutCubic(t);
      bulbPhase = Math.floor(now / 120) % 2;
      draw();
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        spinning = false;
        rotation = target % (Math.PI * 2);
        draw();
        done();
      }
    })(t0);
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

  let state = null;

  function render() {
    const me = state.me;
    statusEl.textContent = "已有 " + state.entryCount + " 人报名 · " + state.spinCount + " 人已抽中奖金";
    $("loginHint").hidden = !!me;
    $("uploadBox").hidden = !me || me.entered;
    $("wheelBox").hidden = !me || !me.entered || me.spun;
    $("myPrizeBox").hidden = !me || !me.spun;
    $("adminBox").hidden = !me || !me.isAdmin;
    if (me && me.spun) $("myAmount").textContent = "¥" + me.amount;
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
      tb.appendChild(tr);
    }
    // 最新中奖
    $("resultsBox").hidden = !state.results.length;
    const ul = $("resultList");
    ul.textContent = "";
    for (const r of state.results.slice(0, 20)) {
      const li = document.createElement("li");
      const left = document.createElement("span");
      left.className = "lr-left";
      const nick = document.createElement("span");
      nick.textContent = r.nickname;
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
    const d = Date.now() - new Date(iso).getTime();
    if (d < 60000) return "刚刚";
    if (d < 3600000) return Math.floor(d / 60000) + " 分钟前";
    if (d < 86400000) return Math.floor(d / 3600000) + " 小时前";
    return Math.floor(d / 86400000) + " 天前";
  }

  /* 跨年倒计时（北京时间 2027-01-01 00:00） */
  const NY_TARGET = new Date("2027-01-01T00:00:00+08:00").getTime();
  function tickCountdown() {
    const el = $("nyCountdown");
    const d = NY_TARGET - Date.now();
    if (d <= 0) { el.textContent = "🎊 2027 新年快乐！好运常伴"; return; }
    const days = Math.floor(d / 86400000);
    const hrs = Math.floor(d % 86400000 / 3600000);
    const mins = Math.floor(d % 3600000 / 60000);
    el.textContent = "🎆 距 2027 新年还有 " + days + " 天 " + hrs + " 时 " + mins + " 分";
  }
  tickCountdown();
  setInterval(tickCountdown, 30000);

  function load() {
    api("/api/lottery")
      .then(j => { state = j; render(); })
      .catch(err => { statusEl.textContent = err.message; });
  }

  /* 选图 / 拖入 / 粘贴即预览；上传走 base64 JSON（与站点其余 API 同形） */
  let dataUrl = null;
  function acceptFile(f) {
    dataUrl = null;
    $("qrPreview").hidden = true;
    if (!f) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { toast("请选择 PNG/JPG/GIF/WebP 图片"); return; }
    if (f.size > 2 * 1024 * 1024) { toast("图片不能超过 2MB，请压缩后再传"); return; }
    const fr = new FileReader();
    fr.onload = () => {
      dataUrl = fr.result;
      $("qrPreview").src = dataUrl;
      $("qrPreview").hidden = false;
    };
    fr.readAsDataURL(f);
  }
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
      body: JSON.stringify({ image: dataUrl }),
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
    if (!confirm("每人只能抽一次，转完即定格。开始抽奖？")) return;
    $("spinBtn").disabled = true;
    $("spinBtn").textContent = "…";
    // 先向服务端要结果（防篡改），再播转盘动画落到对应格
    api("/api/lottery/spin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
      .then(j => {
        spinTo(j.amount, () => {
          showPrize(j.amount);
          load();
        });
      })
      .catch(err => {
        toast(err.message, 3600);
        $("spinBtn").disabled = false;
        $("spinBtn").textContent = "抽奖";
        load();
      });
  });

  $("prizeClose").addEventListener("click", () => {
    $("prizeOverlay").hidden = true;
    document.querySelector(".prize-burst").textContent = "";
  });

  load();
})();