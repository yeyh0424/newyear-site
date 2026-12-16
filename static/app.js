/* 新年祝福 — 红金除夕夜场景渲染（灯笼墙 + 孔明灯 + 烟花） */
(function () {
  "use strict";

  // 系统「减少动态效果」：停烟花/孔明灯/闪烁，只留静态场景（前庭敏感用户友好）
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- 星空（远近两层：远层细碎慢闪，近层带光晕快闪） ---------- */
  const sky = document.getElementById("sky");
  for (let i = 0; i < 54; i++) {
    const s = document.createElement("span");
    s.className = "star far";
    const size = Math.random() * 1 + 0.8;
    s.style.cssText =
      "left:" + Math.random() * 100 + "%;top:" + Math.random() * 70 + "%;" +
      "width:" + size + "px;height:" + size + "px;" +
      "animation-delay:" + (Math.random() * 5).toFixed(2) + "s;" +
      "animation-duration:" + (4 + Math.random() * 3).toFixed(2) + "s";
    sky.appendChild(s);
  }
  for (let i = 0; i < 26; i++) {
    const s = document.createElement("span");
    s.className = "star near";
    const size = Math.random() * 1.6 + 1.8;
    s.style.cssText =
      "left:" + Math.random() * 100 + "%;top:" + Math.random() * 66 + "%;" +
      "width:" + size + "px;height:" + size + "px;" +
      "animation-delay:" + (Math.random() * 3).toFixed(2) + "s;" +
      "animation-duration:" + (2.4 + Math.random() * 2).toFixed(2) + "s";
    sky.appendChild(s);
  }
  for (let i = 0; i < 9; i++) {
    const s = document.createElement("span");
    s.className = "star big";
    s.textContent = "✦";
    s.style.cssText =
      "left:" + Math.random() * 96 + "%;top:" + Math.random() * 60 + "%;" +
      "font-size:" + (10 + Math.random() * 12).toFixed(0) + "px;" +
      "animation-delay:" + (Math.random() * 4).toFixed(2) + "s";
    sky.appendChild(s);
  }

  /* ---------- 烟花（三段式：火箭升空拖尾 → 绽放 → 余烬飘落，每 3.5–8 秒一发） ---------- */
  const canvas = document.getElementById("fx");
  const ctx = canvas.getContext("2d");
  const FX_COLORS = ["#f7c948", "#ff6b5e", "#ffd98a", "#ff9d3c", "#ffe9a8", "#ff5e7a"];
  let sparks = [];
  let rockets = [];
  function fxBurst(x, y, baseColor) {
    const color = baseColor || FX_COLORS[Math.floor(Math.random() * FX_COLORS.length)];
    const n = 46 + Math.floor(Math.random() * 18);
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.2;
      const sp = 1.1 + Math.random() * 2.4;
      sparks.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 1, decay: 0.007 + Math.random() * 0.008,
        r: 1.1 + Math.random() * 1.7,
        color: Math.random() < 0.25 ? "#ffe9a8" : color,
        tw: Math.random() * 6.28,
      });
    }
    // 绽放中心闪光
    sparks.push({ x, y, vx: 0, vy: 0, life: 1, decay: 0.06, r: 7, color: "#fff6d8", tw: 0 });
  }
  function launchRocket() {
    rockets.push({
      x: canvas.width * (0.08 + Math.random() * 0.84),
      y: canvas.height + 10,
      vy: -(canvas.height * 0.012 + Math.random() * 2.2),
      drift: (Math.random() - 0.5) * 0.4,
      targetY: canvas.height * (0.06 + Math.random() * 0.34),
      color: FX_COLORS[Math.floor(Math.random() * FX_COLORS.length)],
    });
  }
  function resizeFx() {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
  }
  function paintFx(update) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "lighter"; // 加色混合出光感
    if (update) {
      for (const r of rockets) {
        r.y += r.vy; r.x += r.drift;
        if (Math.random() < 0.6) { // 升空尾焰
          sparks.push({
            x: r.x + (Math.random() - 0.5) * 2, y: r.y + 6,
            vx: (Math.random() - 0.5) * 0.4, vy: 0.6 + Math.random() * 0.8,
            life: 0.5, decay: 0.03, r: 0.9, color: "#ffd98a", tw: 0,
          });
        }
        if (r.y <= r.targetY) {
          r.dead = true;
          fxBurst(r.x, r.y, r.color);
          if (Math.random() < 0.3) { // 三成概率二次小绽放
            setTimeout(() => fxBurst(r.x + (Math.random() - 0.5) * 70,
                                     r.y + (Math.random() - 0.5) * 46), 420);
          }
        }
      }
      rockets = rockets.filter(r => !r.dead);
    }
    for (const r of rockets) { // 火箭头 + 渐隐拖尾
      const g = ctx.createLinearGradient(r.x, r.y, r.x - r.drift * 8, r.y + 26);
      g.addColorStop(0, r.color);
      g.addColorStop(1, "rgba(255,217,138,0)");
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = g; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - r.drift * 8, r.y + 26); ctx.stroke();
      ctx.fillStyle = "#fff6d8";
      ctx.beginPath(); ctx.arc(r.x, r.y, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    for (const s of sparks) {
      if (update) {
        s.x += s.vx; s.y += s.vy;
        if (s.life > 0.5) { s.vx *= 0.985; s.vy = s.vy * 0.985 + 0.016; }
        else { s.vx *= 0.96; s.vy = s.vy * 0.96 + 0.05; } // 后半程转为余烬飘落
        s.life -= s.decay;
      }
      if (s.life <= 0) continue;
      const a = Math.max(0, Math.min(1, s.life)) * (0.72 + 0.28 * Math.sin(s.tw + s.life * 26));
      ctx.fillStyle = s.color;
      ctx.globalAlpha = a * 0.28; // 外圈光晕
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 3, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = a; // 亮核
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (update) sparks = sparks.filter(s => s.life > 0);
  }
  function spawnFirework() {
    launchRocket();
    setTimeout(spawnFirework, 3500 + Math.random() * 4500);
  }
  addEventListener("resize", () => { resizeFx(); if (REDUCED) paintFx(false); });
  resizeFx();
  if (REDUCED) {
    // 静态一帧：预演三朵烟花到半开状态
    fxBurst(canvas.width * 0.25, canvas.height * 0.18);
    fxBurst(canvas.width * 0.7, canvas.height * 0.12);
    fxBurst(canvas.width * 0.5, canvas.height * 0.3);
    for (let i = 0; i < 34; i++) paintFx(true);
    paintFx(false);
  } else {
    setTimeout(spawnFirework, 1600);
    (function tick() { paintFx(true); requestAnimationFrame(tick); })();
  }

  /* ---------- 孔明灯升空（SVG 灯架 + 火苗摇曳 + 远近视差） ---------- */
  let slCount = 0;
  function spawnSkyLantern(label) {
    if (REDUCED) return;
    const el = document.createElement("div");
    el.className = "sky-lantern";
    const scale = 0.6 + Math.random() * 0.75; // 近大远小
    el.style.left = 4 + Math.random() * 88 + "%";
    el.style.setProperty("--sl-scale", scale.toFixed(2));
    el.style.animationDuration = (19 - scale * 6).toFixed(1) + "s"; // 远的飘得慢
    el.setAttribute("aria-hidden", "true");
    const sway = document.createElement("div");
    sway.className = "sl-sway";
    sway.style.filter = "brightness(" + (0.68 + scale * 0.28).toFixed(2) + ")"; // 远的偏暗
    const uid = "slg" + (++slCount);
    sway.innerHTML =
      '<svg class="sl-svg" viewBox="0 0 44 60" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><linearGradient id="' + uid + 'b" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#ffdf8e"/><stop offset="1" stop-color="#f7b733"/></linearGradient>' +
      '<radialGradient id="' + uid + 'g"><stop offset="0" stop-color="#ffcf7a" stop-opacity=".65"/>' +
      '<stop offset="1" stop-color="#ffcf7a" stop-opacity="0"/></radialGradient></defs>' +
      '<circle cx="22" cy="34" r="21" fill="url(#' + uid + 'g)"/>' +
      '<path d="M10 8 Q22 2 34 8 L38 44 Q22 52 6 44 Z" fill="url(#' + uid + 'b)" stroke="#d98a2b" stroke-width="1.2"/>' +
      '<path d="M14 7.5 L11 45 M22 5 V49 M30 7.5 L33 45" stroke="rgba(217,138,43,.55)" stroke-width="1" fill="none"/>' +
      '<path d="M6 44 Q22 52 38 44" fill="none" stroke="#b3611c" stroke-width="1.6"/>' +
      '<ellipse class="sl-inner" cx="22" cy="38" rx="9" ry="7" fill="#fff6d8" opacity=".55"/>' +
      '<path class="sl-fire" d="M22 46 Q25.5 50 22 56 Q18.5 50 22 46 Z" fill="#ff9d3c"/>' +
      '</svg>';
    if (label) {
      const tag = document.createElement("span");
      tag.className = "sl-tag";
      tag.textContent = label;
      sway.appendChild(tag);
    }
    el.appendChild(sway);
    el.addEventListener("animationend", e => { if (e.animationName === "lantern-rise") el.remove(); });
    document.body.appendChild(el);
  }
  if (!REDUCED) {
    (function ambientLantern() {
      spawnSkyLantern(null);
      setTimeout(ambientLantern, 9000 + Math.random() * 7000);
    })();
  }

  /* ---------- 灯笼墙 SVG（砖纹墙面 + 飞檐瓦当 + 对联 + 金框匾额 + 流苏灯笼） ---------- */
  function wallSVG() {
    let svg = '<svg viewBox="0 0 420 560" xmlns="http://www.w3.org/2000/svg">';
    svg += '<defs>' +
      '<linearGradient id="wallGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#9a2228"/><stop offset="1" stop-color="#6b1418"/></linearGradient>' +
      '<linearGradient id="wallShade" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" stop-color="#000" stop-opacity=".34"/><stop offset=".16" stop-color="#000" stop-opacity="0"/>' +
      '<stop offset=".84" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".34"/></linearGradient>' +
      '<linearGradient id="roofGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#41101a"/><stop offset="1" stop-color="#1e0609"/></linearGradient>' +
      '<linearGradient id="plaqueGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#8f1d22"/><stop offset="1" stop-color="#641216"/></linearGradient>' +
      '<radialGradient id="lanGrad" cx=".38" cy=".32" r=".9">' +
      '<stop offset="0" stop-color="#ff9d6e"/><stop offset=".55" stop-color="#e05a4e"/><stop offset="1" stop-color="#bd3833"/></radialGradient>' +
      '<radialGradient id="glowGrad">' +
      '<stop offset="0" stop-color="#ffcf7a" stop-opacity=".55"/><stop offset=".5" stop-color="#ffcf7a" stop-opacity=".22"/>' +
      '<stop offset="1" stop-color="#ffcf7a" stop-opacity="0"/></radialGradient>' +
      '<pattern id="bricks" width="46" height="24" patternUnits="userSpaceOnUse">' +
      '<path d="M0 0h46M0 12h46M0 24h46M23 0v12M0 12v12M46 12v12" stroke="rgba(42,9,13,.5)" stroke-width="1.3" fill="none"/></pattern>' +
      '</defs>';
    // 顶部飞檐（翘角 + 瓦垄 + 琉璃瓦当 + 脊顶宝珠）
    svg += '<path d="M8 78 Q210 10 412 78 L396 96 Q210 40 24 96 Z" fill="url(#roofGrad)"/>';
    svg += '<path d="M20 82 Q210 26 400 82 M22 88 Q210 32 398 88" fill="none" stroke="rgba(217,169,60,.4)" stroke-width="1.2"/>';
    svg += '<path d="M24 96 Q210 40 396 96" fill="none" stroke="#d9a93c" stroke-width="3"/>';
    svg += '<path d="M10 76 Q0 66 8 56 M410 76 Q420 66 412 56" fill="none" stroke="#d9a93c" stroke-width="3" stroke-linecap="round"/>';
    const ends = [[80, 82], [136, 72], [210, 68], [284, 72], [340, 82]];
    for (const [ex, ey] of ends) {
      svg += '<circle cx="' + ex + '" cy="' + ey + '" r="4.4" fill="#d9a93c"/><circle cx="' + ex + '" cy="' + ey + '" r="1.8" fill="#7e181d"/>';
    }
    svg += '<circle cx="8" cy="78" r="5" fill="#d9a93c"/><circle cx="412" cy="78" r="5" fill="#d9a93c"/>';
    svg += '<circle cx="210" cy="32" r="6" fill="#f7c948"/><circle cx="210" cy="32" r="2.4" fill="#b3242a"/>';
    // 墙面（渐变红墙 + 砖纹 + 两侧立体暗部 + 檐下阴影 + 双重内框）
    svg += '<rect x="20" y="100" width="380" height="440" rx="10" fill="url(#wallGrad)" stroke="#d9a93c" stroke-width="3"/>';
    svg += '<rect x="22" y="102" width="376" height="436" rx="8" fill="url(#bricks)"/>';
    svg += '<rect x="22" y="102" width="376" height="436" rx="8" fill="url(#wallShade)"/>';
    svg += '<rect x="22" y="101" width="376" height="13" fill="#000" opacity=".18"/>';
    svg += '<rect x="34" y="114" width="352" height="412" rx="6" fill="none" stroke="rgba(255,215,140,.35)" stroke-width="1.5"/>';
    svg += '<rect x="38" y="118" width="344" height="404" rx="5" fill="none" stroke="rgba(255,215,140,.16)" stroke-width="1"/>';
    // 两侧对联（福启新岁 / 万事顺遂）
    const KAI = 'font-family="DFKai-SB,BiauKai,KaiTi,Microsoft JhengHei,serif"';
    svg += '<path d="M55 128 v12 M365 128 v12" stroke="#d9a93c" stroke-width="1.6"/>';
    svg += '<rect x="42" y="140" width="26" height="212" rx="4" fill="#7e181d" stroke="#d9a93c" stroke-width="1.5"/>';
    svg += '<rect x="352" y="140" width="26" height="212" rx="4" fill="#7e181d" stroke="#d9a93c" stroke-width="1.5"/>';
    "福启新岁".split("").forEach((ch, i) => {
      svg += '<text x="55" y="' + (174 + i * 52) + '" text-anchor="middle" font-size="20" fill="#ffe9a8" ' + KAI + ' font-weight="bold">' + ch + '</text>';
    });
    "万事顺遂".split("").forEach((ch, i) => {
      svg += '<text x="365" y="' + (174 + i * 52) + '" text-anchor="middle" font-size="20" fill="#ffe9a8" ' + KAI + ' font-weight="bold">' + ch + '</text>';
    });
    // 墙上灯笼阵（5×4，光晕垫底 + 立体灯身 + 灯骨 + 金帽流苏）
    const cols = [98, 154, 210, 266, 322];
    const rows = [165, 260, 355, 450];
    let lights = "", bodies = "";
    for (const y of rows) {
      for (const x of cols) {
        lights += '<circle class="light" cx="' + x + '" cy="' + y + '" r="30" fill="url(#glowGrad)" opacity=".6"/>';
        bodies += '<path d="M' + x + ' ' + (y - 26) + ' v5" stroke="#d9a93c" stroke-width="1.2"/>';
        bodies += '<rect x="' + (x - 8) + '" y="' + (y - 21) + '" width="16" height="6" rx="2" fill="#f7c948" stroke="#a8781c" stroke-width=".8"/>';
        bodies += '<ellipse cx="' + x + '" cy="' + y + '" rx="17" ry="15" fill="url(#lanGrad)" stroke="#8f1d22" stroke-width="1.2"/>';
        bodies += '<path d="M' + (x - 8) + ' ' + (y - 13) + ' Q' + (x - 12) + ' ' + y + ' ' + (x - 8) + ' ' + (y + 13) +
          ' M' + (x + 8) + ' ' + (y - 13) + ' Q' + (x + 12) + ' ' + y + ' ' + (x + 8) + ' ' + (y + 13) +
          ' M' + x + ' ' + (y - 15) + ' V' + (y + 15) +
          ' M' + (x - 11) + ' ' + (y - 10) + ' Q' + x + ' ' + (y - 14) + ' ' + (x + 11) + ' ' + (y - 10) +
          ' M' + (x - 11) + ' ' + (y + 10) + ' Q' + x + ' ' + (y + 14) + ' ' + (x + 11) + ' ' + (y + 10) +
          '" stroke="rgba(143,29,34,.75)" stroke-width="1" fill="none"/>';
        bodies += '<ellipse cx="' + x + '" cy="' + y + '" rx="6" ry="5" fill="#ffd98a" opacity=".35"/>';
        bodies += '<ellipse cx="' + (x - 6) + '" cy="' + (y - 5) + '" rx="4.5" ry="6.5" fill="#ffb08a" opacity=".55"/>';
        bodies += '<rect x="' + (x - 6) + '" y="' + (y + 14) + '" width="12" height="5" rx="2" fill="#f7c948" stroke="#a8781c" stroke-width=".8"/>';
        bodies += '<circle cx="' + x + '" cy="' + (y + 22) + '" r="2.2" fill="#f7c948"/>';
        bodies += '<path d="M' + x + ' ' + (y + 24) + ' v8 M' + (x - 3) + ' ' + (y + 24) + ' l-2 8 M' + (x + 3) + ' ' + (y + 24) + ' l2 8" stroke="#f7c948" stroke-width="1.3"/>';
        bodies += '<path d="M' + (x - 4) + ' ' + (y + 32) + ' h8 l-1.6 5 h-4.8 Z" fill="#e05a4e"/>';
      }
    }
    svg += lights + bodies;
    // 金框匾额（双重描金 + 四角金钉）
    svg += '<rect x="142" y="48" width="136" height="46" rx="8" fill="url(#plaqueGrad)" stroke="#f7c948" stroke-width="3"/>';
    svg += '<rect x="147" y="53" width="126" height="36" rx="5" fill="none" stroke="rgba(255,233,168,.5)" stroke-width="1.2"/>';
    svg += '<circle cx="152" cy="58" r="1.8" fill="#ffe9a8"/><circle cx="268" cy="58" r="1.8" fill="#ffe9a8"/>' +
      '<circle cx="152" cy="84" r="1.8" fill="#ffe9a8"/><circle cx="268" cy="84" r="1.8" fill="#ffe9a8"/>';
    svg += '<text x="210" y="81" text-anchor="middle" font-size="26" fill="#ffe9a8" ' + KAI + ' font-weight="bold">新春祈福</text>';
    // 台基（两级台阶 + 描金线）
    svg += '<rect x="28" y="532" width="364" height="9" rx="3" fill="#3a0d12" stroke="rgba(217,169,60,.5)" stroke-width="1"/>';
    svg += '<rect x="12" y="540" width="396" height="16" rx="5" fill="#2a090d"/>';
    svg += '<path d="M18 542 h384" stroke="#d9a93c" stroke-width="2"/>';
    svg += "</svg>";
    return svg;
  }
  document.getElementById("treeSvg").innerHTML = wallSVG();

  /* ---------- 数据与渲染 ---------- */
  const ICONS = { lantern: "🏮", redpacket: "🧧", firework: "🎆", koi: "🐟", sparkle: "✨" };
  const pathMatch = location.pathname.match(/^\/t\/([A-Za-z0-9]{4,16})/);
  if (!pathMatch) { location.replace("/"); return; } // 无灯墙号一律回入口
  const treeId = pathMatch[1];
  let treeData = null;
  let timeOffset = 0; // 服务器时间 - 本机时间，防客户端时钟偏差
  let me = null;        // 登入账号信息（/api/auth/me）
  let ownerMode = false; // 当前灯墙的主人即登入账号 → 免密钥管理

  function toast(msg, ms) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  function renderOne(o, isNew) {
    const el = document.createElement("div");
    el.className = "ornament" + (o.opened ? " opened" : "") + (isNew ? " pop" : "");
    el.dataset.id = o.id;
    el.style.left = o.x + "%";
    el.style.top = o.y + "%";
    el.style.animationDelay = (o.id % 5) * 0.7 + "s";
    const halo = document.createElement("span");
    halo.className = "halo";
    halo.setAttribute("aria-hidden", "true");
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.textContent = ICONS[o.style] || "🧧";
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = o.nickname;
    el.appendChild(halo);
    el.appendChild(icon);
    el.appendChild(tag);
    el.addEventListener("click", () => {
      if (!treeData.revealed) toast("留言封存中，2027 跨年零点才能拆开哦 🔒");
      else openLetter(o);
    });
    return el;
  }

  function renderOrnaments() {
    const box = document.getElementById("ornaments");
    box.textContent = "";
    for (const o of treeData.ornaments) box.appendChild(renderOne(o, false));
    updateOrnScale();
  }

  /* 挂饰多了自动缩小，防拥挤（12 个以内原大，最多缩到 55%） */
  function updateOrnScale() {
    const n = treeData ? treeData.ornaments.length : 0;
    const s = n <= 12 ? 1 : Math.max(0.55, 1 - (n - 12) * 0.012);
    document.getElementById("ornaments").style.setProperty("--orn-scale", s.toFixed(2));
  }

  function tickCountdown() {
    const banner = document.getElementById("banner");
    if (!treeData) return;
    const diff = new Date(treeData.revealAt) - (Date.now() + timeOffset);
    if (diff <= 0) {
      if (!treeData.revealed) {
        // 跨年时刻到达：烟花齐放庆祝
        treeData.revealed = true;
        if (!REDUCED) {
          for (let i = 0; i < 4; i++) {
            setTimeout(() => fxBurst(canvas.width * (0.15 + Math.random() * 0.7),
                                     canvas.height * (0.08 + Math.random() * 0.3)), i * 350);
          }
        }
      }
      banner.textContent = "🎉 新年到啦，快拆开祝福吧！";
      return;
    }
    const d = Math.floor(diff / 86400000);
    const h = Math.floor(diff / 3600000) % 24;
    const m = Math.floor(diff / 60000) % 60;
    const s = Math.floor(diff / 1000) % 60;
    banner.textContent = "2027 跨年零点一起拆开 · 还剩 " + d + "天 " + h + "时 " + m + "分 " + s + "秒";
  }

  let countdownTimer = null;
  const retryBtn = document.getElementById("retryBtn");

  function loadTree() {
    document.body.classList.add("loading");
    retryBtn.hidden = true;
    document.getElementById("banner").textContent = "灯火加载中…";
    fetch("/api/tree/" + treeId)
      .then(r => {
        if (!r.ok) { const e = new Error("http"); e.status = r.status; throw e; }
        return r.json();
      })
      .then(data => {
        treeData = data;
        timeOffset = new Date(data.serverNow) - Date.now();
        document.body.classList.remove("loading");
        document.getElementById("ownerName").textContent = data.ownerName;
        document.getElementById("ownerName2").textContent = data.ownerName;
        document.getElementById("treeId").textContent = data.treeId;
        document.title = "给「" + data.ownerName + "」的新年灯墙挂个祝福吧";
        renderOrnaments();
        tickCountdown();
        if (!countdownTimer) countdownTimer = setInterval(tickCountdown, 1000);
        detectOwner();
        // 从「我的灯墙」列表点「海报」进来：加载完成后直接绘制分享海报
        if (new URLSearchParams(location.search).get("poster") === "1") openPoster();
      })
      .catch(err => {
        document.body.classList.remove("loading");
        if (err.status === 404) {
          document.getElementById("banner").textContent = "灯墙号不存在，请检查链接";
          toast("找不到这面灯墙 😢", 5000);
        } else {
          document.getElementById("banner").textContent = "加载失败，请检查网络";
          retryBtn.hidden = false;
        }
      });
  }
  retryBtn.addEventListener("click", loadTree);
  loadTree();

  /* 登入身份识别：主人免密钥管理 + 登出入口 */
  function detectOwner() {
    fetch("/api/auth/me")
      .then(r => (r.ok ? r.json() : null))
      .then(m => {
        me = m;
        if (!me) return;
        document.getElementById("logoutBtn").hidden = false;
        const myTrees = me.trees || [];
        ownerMode = myTrees.some(t => t.treeId === treeData.treeId);
        if (ownerMode) {
          document.getElementById("createBtn").textContent = "➕ 再建一面灯墙";
          document.getElementById("adminBtn").textContent = "🏮 管理我的灯墙（已登入）";
        } else if (myTrees.length) {
          document.getElementById("createBtn").textContent = "🏮 我的灯墙";
        } else {
          document.getElementById("createBtn").textContent = "🏮 创建我的灯墙";
        }
      })
      .catch(() => {});
  }
  document.getElementById("logoutBtn").addEventListener("click", () => {
    fetch("/api/auth/logout", { method: "POST" }).finally(() => { location.href = "/"; });
  });

  /* ---------- 挂祝福弹窗 ---------- */
  const overlay = document.getElementById("overlay");
  const nickInput = document.getElementById("nickInput");
  const msgInput = document.getElementById("msgInput");
  const submitBtn = document.getElementById("submitBtn");
  let pickedStyle = "lantern";

  document.getElementById("stylePicker").addEventListener("click", e => {
    const btn = e.target.closest("button[data-style]");
    if (!btn) return;
    pickedStyle = btn.dataset.style;
    for (const b of document.querySelectorAll("#stylePicker button"))
      b.classList.toggle("picked", b === btn);
  });

  document.getElementById("hangBtn").addEventListener("click", () => {
    if (!treeData) { toast("灯墙还在加载，稍等一下"); return; }
    nickInput.value = localStorage.getItem("nyNick") || "";
    msgInput.value = "";
    overlay.hidden = false;
    (nickInput.value ? msgInput : nickInput).focus();
  });
  document.getElementById("cancelBtn").addEventListener("click", () => { overlay.hidden = true; });
  overlay.addEventListener("click", e => { if (e.target === overlay) overlay.hidden = true; });

  /* ---------- 拆红包 ---------- */
  const letterOverlay = document.getElementById("letterOverlay");
  const envelope = document.getElementById("envelope");
  const letterHint = document.getElementById("letterHint");

  function fmtTime(iso) {
    const d = new Date(iso);
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  /* 拆开封口时金粒迸发 */
  function sealBurst() {
    if (REDUCED) return;
    for (let i = 0; i < 16; i++) {
      const p = document.createElement("span");
      p.className = "env-spark";
      const a = Math.random() * Math.PI * 2;
      const d = 34 + Math.random() * 60;
      p.style.setProperty("--dx", (Math.cos(a) * d).toFixed(1) + "px");
      p.style.setProperty("--dy", (Math.sin(a) * d - 18).toFixed(1) + "px");
      p.style.animationDelay = (Math.random() * 0.08).toFixed(2) + "s";
      p.addEventListener("animationend", () => p.remove());
      envelope.appendChild(p);
    }
  }

  function openLetter(o) {
    fetch("/api/tree/" + treeId + "/ornaments/" + o.id + "/message")
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "拆开失败");
        document.getElementById("letterIcon").textContent = ICONS[j.style] || "🧧";
        document.getElementById("letterNick").textContent = j.nickname;
        document.getElementById("letterMsg").textContent = j.message;
        document.getElementById("letterTime").textContent = fmtTime(j.createdAt) + " 挂上灯墙";
        envelope.classList.remove("open");
        letterHint.textContent = "点击红包拆开祝福";
        letterOverlay.hidden = false;
        envelope.onclick = () => {
          if (envelope.classList.contains("open")) return;
          envelope.classList.add("open");
          sealBurst();
          letterHint.textContent = "🧧 来自「" + j.nickname + "」的祝福";
          o.opened = true;
          const el = document.querySelector('.ornament[data-id="' + o.id + '"]');
          if (el) el.classList.add("opened");
        };
      })
      .catch(err => toast(err.message, 3200));
  }

  document.getElementById("letterClose").addEventListener("click", () => { letterOverlay.hidden = true; });
  letterOverlay.addEventListener("click", e => { if (e.target === letterOverlay) letterOverlay.hidden = true; });

  submitBtn.addEventListener("click", () => {
    const nickname = nickInput.value.trim();
    const message = msgInput.value.trim();
    if (!nickname) { toast("先填个昵称吧"); nickInput.focus(); return; }
    if (!message) { toast("祝福语还没写哦"); msgInput.focus(); return; }
    submitBtn.disabled = true;
    fetch("/api/tree/" + treeId + "/ornaments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname, message, style: pickedStyle }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "提交失败");
        localStorage.setItem("nyNick", nickname);
        treeData.ornaments.push(j.ornament);
        document.getElementById("ornaments").appendChild(renderOne(j.ornament, true));
        updateOrnScale();
        overlay.hidden = true;
        spawnSkyLantern(nickname); // 孔明灯带着心愿升空
        toast("已挂上灯墙！留言封存至 2027 跨年零点 🔒", 3200);
      })
      .catch(err => toast(err.message, 3200))
      .finally(() => { submitBtn.disabled = false; });
  });

  /* ---------- 分享与创建 ---------- */
  function copyText(text, okMsg) {
    const done = () => toast(okMsg, 2400);
    const fallback = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); }
      catch { toast("复制失败，请手动复制：" + text, 6000); }
      ta.remove();
    };
    if (navigator.clipboard && window.isSecureContext)
      navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  const treeLink = id => location.origin + "/t/" + id;

  document.getElementById("shareBtn").addEventListener("click", () => {
    if (!treeData) { toast("灯墙还在加载，稍等一下"); return; }
    copyText(treeLink(treeData.treeId), "分享链接已复制，快发给朋友吧 🔗");
  });

  const createOverlay = document.getElementById("createOverlay");
  const createForm = document.getElementById("createForm");
  const createResult = document.getElementById("createResult");
  const createNick = document.getElementById("createNick");
  const createSubmit = document.getElementById("createSubmit");
  let createdTree = null;

  document.getElementById("createBtn").addEventListener("click", () => {
    if (me) { location.href = ownerMode ? "/create" : "/"; return; }
    createForm.hidden = false;
    createResult.hidden = true;
    createNick.value = localStorage.getItem("nyNick") || "";
    createOverlay.hidden = false;
    createNick.focus();
  });
  document.getElementById("createCancel").addEventListener("click", () => { createOverlay.hidden = true; });
  createOverlay.addEventListener("click", e => { if (e.target === createOverlay) createOverlay.hidden = true; });

  createSubmit.addEventListener("click", () => {
    const ownerName = createNick.value.trim();
    if (!ownerName) { toast("先填个昵称吧"); createNick.focus(); return; }
    createSubmit.disabled = true;
    fetch("/api/trees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownerName }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "创建失败");
        createdTree = j;
        localStorage.setItem("nyNick", ownerName);
        localStorage.setItem("nyKey:" + j.treeId, j.ownerKey);
        document.getElementById("resultTreeId").textContent = j.treeId;
        document.getElementById("resultKey").textContent = j.ownerKey;
        createForm.hidden = true;
        createResult.hidden = false;
      })
      .catch(err => toast(err.message, 3200))
      .finally(() => { createSubmit.disabled = false; });
  });

  document.getElementById("copyKeyBtn").addEventListener("click", () => {
    if (createdTree) copyText(createdTree.ownerKey, "管理密钥已复制，请妥善保存 🔑");
  });
  document.getElementById("copyLinkBtn").addEventListener("click", () => {
    if (createdTree) copyText(treeLink(createdTree.treeId), "分享链接已复制 🔗");
  });
  document.getElementById("enterTreeBtn").addEventListener("click", () => {
    if (createdTree) location.href = "/t/" + createdTree.treeId;
  });

  /* ---------- 管理入口 ---------- */
  const adminOverlay = document.getElementById("adminOverlay");
  const adminLogin = document.getElementById("adminLogin");
  const adminPanel = document.getElementById("adminPanel");
  const adminKeyInput = document.getElementById("adminKeyInput");
  const adminList = document.getElementById("adminList");
  const adminStatus = document.getElementById("adminStatus");
  const openAllBtn = document.getElementById("openAllBtn");
  let adminToken = null;

  function adminApi(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ "X-Admin-Token": adminToken || "" }, opts.headers || {});
    return fetch("/api/tree/" + treeId + path, opts).then(r =>
      r.json().then(j => {
        if (r.status === 401) {
          adminToken = null;
          adminPanel.hidden = true;
          adminLogin.hidden = false;
          throw new Error(j.error || "请重新登入");
        }
        if (!r.ok) throw new Error(j.error || "操作失败");
        return j;
      })
    );
  }

  function renderAdmin(data) {
    adminStatus.textContent = data.revealed
      ? "已到拆开时间，共 " + data.ornaments.length + " 条祝福。"
      : "留言封存中（2027 跨年零点一起拆开），共 " + data.ornaments.length + " 条。封存期也可清理不当留言。";
    openAllBtn.hidden = !data.revealed;
    adminList.textContent = "";
    for (const o of data.ornaments) {
      const row = document.createElement("div");
      row.className = "admin-row";
      const icon = document.createElement("span");
      icon.className = "a-icon";
      icon.textContent = ICONS[o.style] || "🧧";
      const body = document.createElement("div");
      body.className = "a-body";
      const nick = document.createElement("div");
      nick.className = "a-nick";
      nick.textContent = o.nickname + (o.opened ? "（已拆）" : "");
      const msg = document.createElement("div");
      msg.className = "a-msg" + (data.revealed ? "" : " sealed");
      msg.textContent = data.revealed ? o.message : "🔒 封存中";
      body.appendChild(nick);
      body.appendChild(msg);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "admin-del";
      del.textContent = "删除";
      del.addEventListener("click", () => {
        if (!del.classList.contains("armed")) {
          for (const b of adminList.querySelectorAll(".admin-del.armed")) {
            b.classList.remove("armed"); b.textContent = "删除";
          }
          del.classList.add("armed");
          del.textContent = "确认删除？";
          return;
        }
        adminApi("/admin/ornaments/" + o.id, { method: "DELETE" })
          .then(() => {
            treeData.ornaments = treeData.ornaments.filter(x => x.id !== o.id);
            const el = document.querySelector('.ornament[data-id="' + o.id + '"]');
            if (el) el.remove();
            updateOrnScale();
            row.remove();
            toast("已删除「" + o.nickname + "」的挂饰");
          })
          .catch(err => toast(err.message, 3200));
      });
      row.appendChild(icon);
      row.appendChild(body);
      row.appendChild(del);
      adminList.appendChild(row);
    }
  }

  function loadAdmin() {
    adminApi("/admin/messages")
      .then(data => {
        adminLogin.hidden = true;
        adminPanel.hidden = false;
        renameInput.value = treeData.ownerName;
        renderAdmin(data);
      })
      .catch(err => toast(err.message, 3200));
  }

  /* 主人昵称改名（仅管理会话可改） */
  const renameInput = document.getElementById("renameInput");
  document.getElementById("renameBtn").addEventListener("click", () => {
    const name = renameInput.value.trim();
    if (!name) { toast("先填个新昵称吧"); renameInput.focus(); return; }
    if (name === treeData.ownerName) { toast("昵称没有变化哦"); return; }
    adminApi("/admin/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownerName: name }),
    })
      .then(j => {
        treeData.ownerName = j.ownerName;
        document.getElementById("ownerName").textContent = j.ownerName;
        document.getElementById("ownerName2").textContent = j.ownerName;
        document.title = "给「" + j.ownerName + "」的新年灯墙挂个祝福吧";
        toast("昵称已改为「" + j.ownerName + "」✏️", 3000);
      })
      .catch(err => toast(err.message, 3200));
  });

  document.getElementById("adminBtn").addEventListener("click", () => {
    if (!treeData) { toast("灯墙还在加载，稍等一下"); return; }
    adminOverlay.hidden = false;
    if (ownerMode) {
      // 会话即身份：免输密钥直接进管理面板
      adminLogin.hidden = true;
      adminPanel.hidden = false;
      loadAdmin();
      return;
    }
    adminToken = null;
    adminLogin.hidden = false;
    adminPanel.hidden = true;
    adminKeyInput.value = localStorage.getItem("nyKey:" + treeData.treeId) || "";
    adminKeyInput.focus();
  });
  document.getElementById("adminCancel").addEventListener("click", () => { adminOverlay.hidden = true; });
  document.getElementById("adminClose").addEventListener("click", () => { adminOverlay.hidden = true; });
  adminOverlay.addEventListener("click", e => { if (e.target === adminOverlay) adminOverlay.hidden = true; });

  document.getElementById("adminLoginBtn").addEventListener("click", () => {
    const key = adminKeyInput.value.trim();
    if (!key) { toast("请输入管理密钥"); adminKeyInput.focus(); return; }
    fetch("/api/tree/" + treeId + "/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "登入失败");
        adminToken = j.token;
        localStorage.setItem("nyKey:" + treeData.treeId, key);
        loadAdmin();
      })
      .catch(err => toast(err.message, 3200));
  });

  openAllBtn.addEventListener("click", () => {
    adminApi("/admin/open-all", { method: "POST" })
      .then(j => {
        for (const o of treeData.ornaments) o.opened = true;
        for (const el of document.querySelectorAll(".ornament")) el.classList.add("opened");
        toast("已拆开全部祝福（本次新拆 " + j.openedCount + " 条）🎉", 3200);
        loadAdmin();
      })
      .catch(err => toast(err.message, 3200));
  });

  /* ---------- 分享海报（canvas 离线绘制 + QR） ---------- */
  const KAI = '"DFKai-SB","BiauKai","KaiTi","Microsoft JhengHei",sans-serif';
  const EMOJI = '"Segoe UI Emoji","Apple Color Emoji",sans-serif';
  const POSTER_ORNAMENT_CAP = 40;

  function mulberry(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawPoster(data) {
    return new Promise((resolve, reject) => {
      const W = 1080, H = 1920;
      const cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      const ctx = cv.getContext("2d");
      const rnd = mulberry(20270101);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#1c0508"); g.addColorStop(.55, "#3a0d12"); g.addColorStop(1, "#5c161d");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // 星空两层（远层细碎 + 近层亮星带光晕）
      for (let i = 0; i < 130; i++) {
        ctx.globalAlpha = .25 + rnd() * .6;
        ctx.fillStyle = "#ffeecf";
        ctx.beginPath(); ctx.arc(rnd() * W, rnd() * H * .62, rnd() * 1.8 + .8, 0, 7); ctx.fill();
      }
      for (let i = 0; i < 22; i++) {
        const sx = rnd() * W, sy = rnd() * H * .55, sr = rnd() * 1.6 + 2;
        ctx.globalAlpha = .35; ctx.fillStyle = "#fff6d8";
        ctx.beginPath(); ctx.arc(sx, sy, sr * 3, 0, 7); ctx.fill();
        ctx.globalAlpha = .6 + rnd() * .4;
        ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#ffe9a8"; ctx.font = "29px " + KAI; ctx.textAlign = "left";
      for (let i = 0; i < 10; i++) ctx.fillText("✦", rnd() * (W - 44), 44 + rnd() * H * .5);
      // 静态烟花三朵（光晕 + 双层粒子 + 中心闪光）
      const fwColors = ["#f7c948", "#ff6b5e", "#ffd98a"];
      for (let f = 0; f < 3; f++) {
        const fx = 170 + rnd() * (W - 340), fy = 130 + rnd() * 260, col = fwColors[f];
        const fg = ctx.createRadialGradient(fx, fy, 4, fx, fy, 96);
        fg.addColorStop(0, "rgba(255,217,138,.28)"); fg.addColorStop(1, "rgba(255,217,138,0)");
        ctx.globalAlpha = 1; ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(fx, fy, 96, 0, 7); ctx.fill();
        for (let i = 0; i < 30; i++) {
          const a = (Math.PI * 2 * i) / 30, r = 48 + rnd() * 38;
          const pxx = fx + Math.cos(a) * r, pyy = fy + Math.sin(a) * r;
          const pc = i % 4 === 0 ? "#ffe9a8" : col;
          ctx.globalAlpha = .22; ctx.fillStyle = pc;
          ctx.beginPath(); ctx.arc(pxx, pyy, 6.5, 0, 7); ctx.fill();
          ctx.globalAlpha = .55 + rnd() * .45;
          ctx.beginPath(); ctx.arc(pxx, pyy, 3, 0, 7); ctx.fill();
        }
        ctx.globalAlpha = .9; ctx.fillStyle = "#fff6d8";
        ctx.beginPath(); ctx.arc(fx, fy, 5, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // 月亮（三层光晕 + 月面环形山）
      const mg = ctx.createRadialGradient(172, 274, 14, 172, 274, 150);
      mg.addColorStop(0, "rgba(247,222,140,.5)"); mg.addColorStop(.55, "rgba(247,222,140,.18)"); mg.addColorStop(1, "rgba(247,222,140,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(172, 274, 150, 0, 7); ctx.fill();
      ctx.fillStyle = "#f5e3a0"; ctx.beginPath(); ctx.arc(172, 274, 75, 0, 7); ctx.fill();
      ctx.fillStyle = "#fffbe8"; ctx.beginPath(); ctx.arc(152, 254, 58, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(214,188,120,.45)";
      ctx.beginPath(); ctx.arc(196, 296, 10, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(166, 310, 7, 0, 7); ctx.fill();
      // 孔明灯点缀（远近视差三盏）
      function posterLantern(x, y, s, alpha) {
        ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.globalAlpha = alpha;
        const lg = ctx.createRadialGradient(0, 6, 2, 0, 6, 36);
        lg.addColorStop(0, "rgba(255,207,122,.55)"); lg.addColorStop(1, "rgba(255,207,122,0)");
        ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(0, 6, 36, 0, 7); ctx.fill();
        const bg = ctx.createLinearGradient(0, -22, 0, 24);
        bg.addColorStop(0, "#fff3c4"); bg.addColorStop(.45, "#ffdf8e"); bg.addColorStop(1, "#f7b733");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(-12, -18); ctx.quadraticCurveTo(0, -24, 12, -18);
        ctx.lineTo(16, 18); ctx.quadraticCurveTo(0, 26, -16, 18); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(217,138,43,.7)"; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-5, -20); ctx.lineTo(-8, 20); ctx.moveTo(5, -20); ctx.lineTo(8, 20); ctx.stroke();
        ctx.fillStyle = "#ff9d3c";
        ctx.beginPath(); ctx.moveTo(0, 20); ctx.quadraticCurveTo(4, 25, 0, 31); ctx.quadraticCurveTo(-4, 25, 0, 20); ctx.fill();
        ctx.restore();
      }
      posterLantern(104, 660 + rnd() * 60, 1.15, .95);
      posterLantern(986, 560 + rnd() * 60, .85, .8);
      posterLantern(968, 980 + rnd() * 80, .6, .6);
      // 主人胶囊
      ctx.font = "38px " + KAI;
      const pillW = Math.min(920, ctx.measureText(data.ownerName).width + 138);
      const px = (W - pillW) / 2;
      ctx.fillStyle = "rgba(28,5,8,.65)"; rr(ctx, px, 66, pillW, 80, 40); ctx.fill();
      ctx.strokeStyle = "rgba(255,215,140,.35)"; ctx.lineWidth = 2.5; rr(ctx, px, 66, pillW, 80, 40); ctx.stroke();
      ctx.fillStyle = "#8f1d22"; ctx.beginPath(); ctx.arc(px + 44, 106, 29, 0, 7); ctx.fill();
      ctx.font = "32px " + EMOJI; ctx.textAlign = "left"; ctx.fillText("🧧", px + 28, 118);
      ctx.fillStyle = "#fdf3e3"; ctx.font = "38px " + KAI;
      ctx.save(); rr(ctx, px + 82, 66, pillW - 96, 80, 0); ctx.clip();
      ctx.fillText(data.ownerName, px + 88, 120); ctx.restore();
      // 标题（书法字 + 金色题字光晕）
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 10;
      ctx.fillStyle = "#fdf3e3"; ctx.font = "bold 64px " + KAI;
      ctx.fillText("来给我的新年灯墙", W / 2, 262);
      ctx.shadowColor = "rgba(247,201,72,.4)"; ctx.shadowBlur = 22;
      ctx.font = "bold 90px " + KAI;
      const segs = [["挂个", "#fdf3e3"], ["祝福", "#f7c948"], ["吧", "#fdf3e3"]];
      let total = 0;
      for (const s of segs) total += ctx.measureText(s[0]).width;
      let sx = (W - total) / 2;
      ctx.textAlign = "left";
      for (const s of segs) { ctx.fillStyle = s[1]; ctx.fillText(s[0], sx, 380); sx += ctx.measureText(s[0]).width; }
      ctx.shadowBlur = 0;
      // 横幅
      ctx.textAlign = "center"; ctx.font = "38px " + KAI;
      const bt = "2027 跨年零点一起拆开";
      const bw = ctx.measureText(bt).width + 92;
      ctx.fillStyle = "rgba(28,5,8,.65)"; rr(ctx, (W - bw) / 2, 428, bw, 72, 36); ctx.fill();
      ctx.strokeStyle = "rgba(255,215,140,.35)"; ctx.lineWidth = 2; rr(ctx, (W - bw) / 2, 428, bw, 72, 36); ctx.stroke();
      ctx.fillStyle = "#ffe9a8"; ctx.fillText(bt, W / 2, 477);
      // 灯火照亮的石板地
      ctx.fillStyle = "#f0e2c8"; ctx.beginPath(); ctx.ellipse(W / 2, 1530, 634, 66, 0, 0, 7); ctx.fill();
      // 灯笼墙与挂饰
      const img = new Image();
      img.onload = () => {
        const tx = 165, ty = 520, tw = 750, th = 1000;
        ctx.drawImage(img, tx, ty, tw, th);
        ctx.textAlign = "center";
        for (const o of data.ornaments.slice(0, POSTER_ORNAMENT_CAP)) {
          const ox = tx + tw * o.x / 100, oy = ty + th * o.y / 100;
          ctx.font = "46px " + EMOJI;
          ctx.fillText(ICONS[o.style] || "🧧", ox, oy);
          ctx.font = "24px " + KAI;
          const tagW = Math.min(216, ctx.measureText(o.nickname).width + 26);
          ctx.fillStyle = "rgba(255,248,232,.95)"; rr(ctx, ox - tagW / 2, oy + 9, tagW, 36, 18); ctx.fill();
          ctx.strokeStyle = "#d9a93c"; ctx.lineWidth = 1.6; rr(ctx, ox - tagW / 2, oy + 9, tagW, 36, 18); ctx.stroke();
          ctx.fillStyle = "#7a2a1a";
          ctx.save(); rr(ctx, ox - tagW / 2, oy + 9, tagW, 36, 18); ctx.clip();
          ctx.fillText(o.nickname, ox, oy + 35); ctx.restore();
        }
        // 底部卡片 + QR
        ctx.fillStyle = "rgba(253,243,227,.97)"; rr(ctx, 58, 1556, 964, 308, 34); ctx.fill();
        ctx.fillStyle = "#f7c948"; rr(ctx, 58, 1556, 964, 7, 3); ctx.fill();
        const qr = qrcode(0, "M");
        qr.addData(location.origin + "/t/" + data.treeId);
        qr.make();
        const n = qr.getModuleCount(), qs = 216, cell = qs / (n + 8), qx = 100, qy = 1602;
        ctx.fillStyle = "#fff"; ctx.fillRect(qx, qy, qs, qs);
        ctx.fillStyle = "#000";
        for (let r = 0; r < n; r++)
          for (let c = 0; c < n; c++)
            if (qr.isDark(r, c)) ctx.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell + .3, cell + .3);
        ctx.textAlign = "left";
        let fs = 44;
        const line1 = "给 " + data.ownerName + " 挂个祝福";
        ctx.font = "bold " + fs + "px " + KAI;
        while (ctx.measureText(line1).width > 560 && fs > 26) { fs -= 2; ctx.font = "bold " + fs + "px " + KAI; }
        ctx.fillStyle = "#4a2c1a"; ctx.fillText(line1, 360, 1648);
        ctx.fillStyle = "#7a5a4d"; ctx.font = "32px " + KAI;
        ctx.fillText("留言先保密，跨年零点再拆开", 360, 1714);
        ctx.fillStyle = "#9a7a6d"; ctx.font = "30px " + KAI;
        ctx.fillText("灯墙号 " + data.treeId, 360, 1772);
        ctx.fillStyle = "#b09a8d"; ctx.font = "24px " + KAI;
        ctx.fillText("newyear.zzurvanaes.info", 360, 1822);
        ctx.font = "56px " + EMOJI; ctx.fillText("🧧", 924, 1636);
        // 金双线边框 + 四角祥云
        ctx.strokeStyle = "#d9a93c"; ctx.lineWidth = 3;
        ctx.strokeRect(24, 24, W - 48, H - 48);
        ctx.strokeStyle = "rgba(255,215,140,.45)"; ctx.lineWidth = 1.5;
        ctx.strokeRect(36, 36, W - 72, H - 72);
        function cornerCloud(x, y, mx, my) {
          ctx.save(); ctx.translate(x, y); ctx.scale(mx, my);
          ctx.strokeStyle = "rgba(247,201,72,.85)"; ctx.lineWidth = 2.5; ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(16, 16, 12, Math.PI * .85, Math.PI * 2.1); ctx.stroke();
          ctx.beginPath(); ctx.arc(16, 16, 5, Math.PI * .3, Math.PI * 1.9); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(28, 8); ctx.quadraticCurveTo(50, 2, 64, 12);
          ctx.moveTo(26, 28); ctx.quadraticCurveTo(46, 28, 58, 36);
          ctx.stroke();
          ctx.restore();
        }
        cornerCloud(46, 46, 1, 1);
        cornerCloud(W - 46, 46, -1, 1);
        cornerCloud(46, H - 46, 1, -1);
        cornerCloud(W - 46, H - 46, -1, -1);
        resolve(cv.toDataURL("image/png"));
      };
      img.onerror = () => reject(new Error("海报灯墙图加载失败"));
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(wallSVG());
    });
  }

  const posterOverlay = document.getElementById("posterOverlay");
  const posterImg = document.getElementById("posterImg");
  const posterDownload = document.getElementById("posterDownload");
  function openPoster() {
    if (!treeData) { toast("灯墙还在加载，稍等一下"); return; }
    toast("海报绘制中…");
    drawPoster(treeData)
      .then(url => {
        posterImg.src = url;
        posterDownload.href = url;
        posterDownload.download = "新年祝福-" + treeData.treeId + ".png";
        document.querySelector(".poster-hint").textContent =
          (treeData.ornaments.length > POSTER_ORNAMENT_CAP
            ? "海报仅展示前 " + POSTER_ORNAMENT_CAP + " 个挂饰 · " : "") +
          "手机长按图片可保存 · 电脑点下方按钮下载";
        posterOverlay.hidden = false;
      })
      .catch(err => toast(err.message, 3200));
  }
  document.getElementById("posterBtn").addEventListener("click", openPoster);
  document.getElementById("posterClose").addEventListener("click", () => { posterOverlay.hidden = true; });
  posterOverlay.addEventListener("click", e => { if (e.target === posterOverlay) posterOverlay.hidden = true; });

  /* ---------- 📅 拆信日历提醒（.ics，提前 15 分钟） ---------- */
  document.getElementById("icsBtn").addEventListener("click", () => {
    if (!treeData) { toast("灯墙还在加载，稍等一下"); return; }
    const dt = new Date(treeData.revealAt);
    if (isNaN(dt)) { toast("揭幕时间读取失败"); return; }
    const z = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//newyear-wall//blessing//CN",
      "BEGIN:VEVENT",
      "UID:" + treeData.treeId + "@newyear.zzurvanaes.info",
      "DTSTAMP:" + z(new Date()),
      "DTSTART:" + z(dt),
      "DTEND:" + z(new Date(dt.getTime() + 3600000)),
      "SUMMARY:🏮 拆新年祝福啦（灯墙号 " + treeData.treeId + "）",
      "DESCRIPTION:https://newyear.zzurvanaes.info/t/" + treeData.treeId,
      "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY",
      "DESCRIPTION:新年祝福即将开拆", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    a.download = "新年拆信提醒-" + treeData.treeId + ".ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("提醒文件已下载，导入日历即可 📅", 3200);
  });

  /* ---------- 键盘可达：Esc 关弹窗；开时焦点入内、关后还原 ---------- */
  const allOverlays = [overlay, createOverlay, adminOverlay, posterOverlay, letterOverlay];
  let lastFocus = null;
  const focusObs = new MutationObserver(muts => {
    for (const mu of muts) {
      const el = mu.target;
      if (!el.hidden) {
        lastFocus = document.activeElement;
        const f = el.querySelector("input,button,select,textarea");
        if (f) f.focus();
      } else if (lastFocus && lastFocus.focus) {
        lastFocus.focus();
        lastFocus = null;
      }
    }
  });
  allOverlays.forEach(o => focusObs.observe(o, { attributes: true, attributeFilter: ["hidden"] }));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") allOverlays.forEach(o => { if (!o.hidden) o.hidden = true; });
  });
})();