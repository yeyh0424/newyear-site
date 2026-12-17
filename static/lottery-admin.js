/* 新年祝福 — 转盘站长管理台（收款码大图 + 昵称 + 中奖金额；仅站长会话可用） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const statusEl = $("laStatus");
  let participants = [];
  let budget = null;
  let controls = { paused: false, startAt: null, deadline: null, spinStartAt: null, spinDeadline: null };
  let audit = [];
  let lockedUsers = [];
  let lastJson = "";
  let filter = "all";
  let keyword = "";
  let sortBy = "time";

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
        if (!ok) throw new Error(j.error || "加载失败");
        return j;
      });
  }

  function fmtTime(s) {
    return (s || "").slice(0, 16).replace("T", " ");
  }

  /* ---- 统计卡 + 奖金分布（含返款进度） ---- */
  function renderStats() {
    const spun = participants.filter(p => p.amount != null);
    const paid = spun.filter(p => p.paidAt);
    const total = spun.reduce((s, p) => s + p.amount, 0);
    const paidTotal = paid.reduce((s, p) => s + p.amount, 0);
    $("statEntry").textContent = participants.length;
    $("statSpun").textContent = spun.length;
    $("statPaid").textContent = paid.length + " 笔";
    $("statUnpaid").textContent = "¥" + (total - paidTotal);
    statusEl.textContent = "共 " + participants.length + " 人报名 · " + spun.length
      + " 人已抽奖 · 已返款 " + paid.length + " 笔 ¥" + paidTotal
      + " · 待返款 ¥" + (total - paidTotal)
      + (lockedUsers.length ? " · 🔒 锁定 " + lockedUsers.length + " 帐号" : "");
    // 按金额分档小计 + 已返款人数
    const byAmount = {}, paidByAmount = {};
    for (const p of spun) {
      byAmount[p.amount] = (byAmount[p.amount] || 0) + 1;
      if (p.paidAt) paidByAmount[p.amount] = (paidByAmount[p.amount] || 0) + 1;
    }
    const tb = $("laBreakTable").querySelector("tbody");
    tb.textContent = "";
    const amounts = Object.keys(byAmount).map(Number).sort((a, b) => b - a);
    $("laBreakdown").hidden = !amounts.length;
    for (const a of amounts) {
      const tr = document.createElement("tr");
      for (const txt of ["¥" + a, byAmount[a] + " 人", "¥" + a * byAmount[a],
                         (paidByAmount[a] || 0) + " / " + byAmount[a] + " 人"]) {
        const td = document.createElement("td");
        td.textContent = txt;
        tr.appendChild(td);
      }
      if (a === 100) tr.className = "prize-top";
      tb.appendChild(tr);
    }
    const tr = document.createElement("tr");
    tr.className = "la-total-row";
    for (const txt of ["合计", spun.length + " 人", "¥" + total,
                       paid.length + " / " + spun.length + " 人"]) {
      const td = document.createElement("td");
      td.textContent = txt;
      tr.appendChild(td);
    }
    if (amounts.length) tb.appendChild(tr);
  }

  /* ---- 预算看板：预期（人数×期望）vs 实际已抽，上限超限红色预警 ---- */
  function renderBudget() {
    if (!budget) return;
    $("budEv").textContent = budget.ev;
    $("budCount").textContent = participants.length;
    $("budExpected").textContent = "¥" + budget.expected;
    $("budActual").textContent = "¥" + budget.actual;
    if (document.activeElement !== $("budLimit")) {
      $("budLimit").value = budget.limit == null ? "" : budget.limit;
    }
    const banner = $("budBanner");
    banner.classList.remove("la-banner-over", "la-banner-warn", "la-banner-ok");
    if (budget.limit != null && budget.actual > budget.limit) {
      banner.textContent = "🚨 实际支出 ¥" + budget.actual + " 已超预算上限 ¥" + budget.limit
        + "（超 ¥" + (budget.actual - budget.limit).toFixed(2) + "），请暂停发放并核对！";
      banner.classList.add("la-banner-over");
    } else if (budget.actual > budget.expected) {
      banner.textContent = "⚠️ 实际支出 ¥" + budget.actual + " 高于预期 ¥" + budget.expected
        + "（手气偏高额档，人少时属正常波动）";
      banner.classList.add("la-banner-warn");
    } else {
      banner.textContent = "✅ 实际支出 ¥" + budget.actual + " 未超预期 ¥" + budget.expected
        + (budget.limit != null ? "，距上限 ¥" + budget.limit + " 还有 ¥" + (budget.limit - budget.actual).toFixed(2) : "");
      banner.classList.add("la-banner-ok");
    }
    banner.hidden = false;
  }
  function saveBudget(limit) {
    api("/api/lottery/budget", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: limit }),
    })
      .then(j => {
        budget.limit = j.limit;
        renderBudget();
        toast(limit == null ? "已清除预算上限" : "预算上限已设为 ¥" + limit);
      })
      .catch(err => toast(err.message, 3200));
  }
  $("budSave").addEventListener("click", () => {
    const v = $("budLimit").value.trim();
    if (v === "") { saveBudget(null); return; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1000000) { toast("预算上限须为 0–1000000 的数字"); return; }
    saveBudget(n);
  });
  $("budClear").addEventListener("click", () => { $("budLimit").value = ""; saveBudget(null); });

  /* ---- 暂停开关 + 报名开始/截止时间（服务端拦截报名；抽奖只受暂停限制） ---- */
  /* 时间输入 = 日期 + 24 小时制时/分下拉（datetime-local 会跟随系统显示上午/下午，弃用） */
  function fillTimeSelects() {
    for (const id of ["startHour", "deadlineHour", "spinStartHour", "spinDeadlineHour"]) {
      const sel = $(id);
      for (let h = 0; h < 24; h++) {
        const o = document.createElement("option");
        o.value = o.textContent = String(h).padStart(2, "0");
        sel.appendChild(o);
      }
    }
    for (const id of ["startMin", "deadlineMin", "spinStartMin", "spinDeadlineMin"]) {
      const sel = $(id);
      for (let m = 0; m < 60; m++) {
        const o = document.createElement("option");
        o.value = o.textContent = String(m).padStart(2, "0");
        sel.appendChild(o);
      }
    }
  }
  fillTimeSelects();
  function getTime(dateId, hId, mId) {
    const d = $(dateId).value;
    return d ? d + "T" + $(hId).value + ":" + $(mId).value : null;
  }
  function setTime(dateId, hId, mId, iso) {
    const parts = [$(dateId), $(hId), $(mId)];
    if (parts.some(el => document.activeElement === el)) return;
    $(dateId).value = iso ? iso.slice(0, 10) : "";
    $(hId).value = iso ? iso.slice(11, 13) : "00";
    $(mId).value = iso ? iso.slice(14, 16) : "00";
  }
  function renderControls() {
    const btn = $("pauseBtn");
    btn.textContent = controls.paused ? "▶ 恢复活动" : "⏸ 暂停活动";
    btn.setAttribute("aria-pressed", String(controls.paused));
    const now = Date.now();
    const sNotYet = controls.startAt && now < Date.parse(controls.startAt);
    const sClosed = controls.deadline && now >= Date.parse(controls.deadline);
    const zNotYet = controls.spinStartAt && now < Date.parse(controls.spinStartAt);
    const zClosed = controls.spinDeadline && now >= Date.parse(controls.spinDeadline);
    const fmt = s => s.slice(0, 16).replace("T", " ");
    const signupTxt = sNotYet ? "🕐 报名未开始（" + fmt(controls.startAt) + "）"
      : sClosed ? "⏰ 报名已截止" : "报名开放";
    const spinTxt = zNotYet ? "🕐 抽奖未开始（" + fmt(controls.spinStartAt) + "）"
      : zClosed ? "⏰ 抽奖已截止" : "抽奖开放";
    const st = $("ctrlState");
    st.textContent = controls.paused ? "⏸ 已暂停" : signupTxt + " · " + spinTxt;
    st.className = "la-ctrl-state " + (controls.paused || sNotYet || sClosed || zNotYet || zClosed ? "la-ctrl-off" : "la-ctrl-on");
    setTime("startInput", "startHour", "startMin", controls.startAt);
    setTime("deadlineInput", "deadlineHour", "deadlineMin", controls.deadline);
    setTime("spinStartInput", "spinStartHour", "spinStartMin", controls.spinStartAt);
    setTime("spinDeadlineInput", "spinDeadlineHour", "spinDeadlineMin", controls.spinDeadline);
  }
  function saveControls(msg, over) {
    const body = Object.assign({
      paused: controls.paused, deadline: curDeadline(), startAt: curStart(),
      spinStartAt: curSpinStart(), spinDeadline: curSpinDeadline(),
    }, over || {});
    api("/api/lottery/controls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(() => { toast(msg); load(); })
      .catch(err => toast(err.message, 3200));
  }
  const curStart = () => controls.startAt ? controls.startAt.slice(0, 16) : null;
  const curDeadline = () => controls.deadline ? controls.deadline.slice(0, 16) : null;
  const curSpinStart = () => controls.spinStartAt ? controls.spinStartAt.slice(0, 16) : null;
  const curSpinDeadline = () => controls.spinDeadline ? controls.spinDeadline.slice(0, 16) : null;
  $("pauseBtn").addEventListener("click", () => {
    if (!controls.paused && !confirm("确定暂停活动？报名与抽奖将被服务端拒绝（已抽奖金不受影响）。")) return;
    saveControls(controls.paused ? "▶ 活动已恢复" : "⏸ 活动已暂停", { paused: !controls.paused });
  });
  $("startSave").addEventListener("click", () => {
    const v = getTime("startInput", "startHour", "startMin");
    if (!v) { toast("请先选择报名开始日期（或点「立即开放」）"); return; }
    saveControls("🕐 报名开始时间已设为 " + v.replace("T", " "), { startAt: v });
  });
  $("startClear").addEventListener("click", () => {
    setTime("startInput", "startHour", "startMin", null);
    saveControls("已立即开放报名（清除开始时间）", { startAt: null });
  });
  $("deadlineSave").addEventListener("click", () => {
    const v = getTime("deadlineInput", "deadlineHour", "deadlineMin");
    if (!v) { toast("请先选择报名截止日期"); return; }
    saveControls("⏰ 报名截止已设为 " + v.replace("T", " "), { deadline: v });
  });
  $("deadlineClear").addEventListener("click", () => {
    setTime("deadlineInput", "deadlineHour", "deadlineMin", null);
    saveControls("已清除报名截止时间", { deadline: null });
  });
  $("spinStartSave").addEventListener("click", () => {
    const v = getTime("spinStartInput", "spinStartHour", "spinStartMin");
    if (!v) { toast("请先选择抽奖开始日期（或点「立即开放」）"); return; }
    saveControls("🕐 抽奖开始时间已设为 " + v.replace("T", " "), { spinStartAt: v });
  });
  $("spinStartClear").addEventListener("click", () => {
    setTime("spinStartInput", "spinStartHour", "spinStartMin", null);
    saveControls("已立即开放抽奖（清除开始时间）", { spinStartAt: null });
  });
  $("spinDeadlineSave").addEventListener("click", () => {
    const v = getTime("spinDeadlineInput", "spinDeadlineHour", "spinDeadlineMin");
    if (!v) { toast("请先选择抽奖截止日期"); return; }
    saveControls("⏰ 抽奖截止已设为 " + v.replace("T", " "), { spinDeadline: v });
  });
  $("spinDeadlineClear").addEventListener("click", () => {
    setTime("spinDeadlineInput", "spinDeadlineHour", "spinDeadlineMin", null);
    saveControls("已清除抽奖截止时间", { spinDeadline: null });
  });

  /* ---- 操作审计（最近 50 条，仅站长可见） ---- */
  function renderAudit() {
    const ul = $("laAuditList");
    ul.textContent = "";
    $("laAuditEmpty").hidden = !!audit.length;
    for (const a of audit) {
      const li = document.createElement("li");
      const t = document.createElement("small");
      t.textContent = fmtTime(a.at);
      const b = document.createElement("b");
      b.textContent = a.action;
      li.appendChild(t);
      li.appendChild(document.createTextNode(" " + a.actor + " "));
      li.appendChild(b);
      if (a.detail) li.appendChild(document.createTextNode(" · " + a.detail));
      ul.appendChild(li);
    }
  }

  /* ---- 复制待返款清单：昵称 ¥金额 逐行，照着支付宝逐个转账 ---- */
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { toast("复制失败，请手动选择"); }
    ta.remove();
  }
  $("laCopyUnpaid").addEventListener("click", () => {
    const unpaid = participants.filter(p => p.amount != null && !p.paidAt);
    if (!unpaid.length) { toast("当前没有待返款记录"); return; }
    const total = unpaid.reduce((s, p) => s + p.amount, 0);
    const text = unpaid.map(p => p.nickname + " ¥" + p.amount).join("\n")
      + "\n合计 " + unpaid.length + " 笔 ¥" + total;
    const done = () => toast("📋 已复制 " + unpaid.length + " 笔待返款（合计 ¥" + total + "）");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  });

  /* ---- 卡片网格 ---- */
  function visible() {
    let list = participants.slice();
    if (filter === "spun") list = list.filter(p => p.amount != null);
    if (filter === "pending") list = list.filter(p => p.amount == null);
    if (filter === "unpaid") list = list.filter(p => p.amount != null && !p.paidAt);
    if (filter === "paid") list = list.filter(p => !!p.paidAt);
    if (keyword) list = list.filter(p => (p.nickname || "").toLowerCase().includes(keyword));
    if (sortBy === "amountDesc") list.sort((a, b) => (b.amount || 0) - (a.amount || 0));
    else if (sortBy === "amountAsc") list.sort((a, b) => (a.amount || 0) - (b.amount || 0));
    else if (sortBy === "nick") list.sort((a, b) => (a.nickname || "").localeCompare(b.nickname || "", "zh"));
    return list; // time：保持服务端报名时间序
  }

  function renderGrid() {
    const grid = $("laGrid");
    grid.textContent = "";
    const list = visible();
    $("laEmpty").hidden = !!list.length || !participants.length;
    if (!participants.length) {
      $("laEmpty").textContent = "还没有人报名。";
      $("laEmpty").hidden = false;
      return;
    }
    for (const p of list) {
      const card = document.createElement("div");
      card.className = "la-item" + (p.amount != null ? " la-item-spun" : "")
        + (p.paidAt ? " la-item-paid" : "")
        + ((p.dupWith && p.dupWith.length) || (p.dupText && p.dupText.length) || p.locked ? " la-item-dup" : "");
      const img = document.createElement("img");
      img.className = "la-qr";
      img.src = "/api/lottery/qr/" + p.uid;
      img.alt = p.nickname + " 的支付宝收款码";
      img.loading = "lazy";
      img.addEventListener("click", () => openLightbox(p));
      img.addEventListener("error", () => {
        img.replaceWith(Object.assign(document.createElement("div"), {
          className: "la-qr la-qr-miss", textContent: "码图缺失",
        }));
      });
      const nick = document.createElement("b");
      nick.className = "la-nick";
      nick.textContent = p.nickname;
      const badge = document.createElement("span");
      badge.className = p.paidAt ? "lp-paid" : ("lp-amount" + (p.amount != null ? "" : " lp-pending"));
      badge.textContent = p.paidAt ? "✅ 已返款 ¥" + p.amount
        : (p.amount != null ? "应付 ¥" + p.amount : "未抽奖");
      const meta = document.createElement("span");
      meta.className = "la-meta";
      meta.textContent = "报名 " + fmtTime(p.uploadedAt)
        + (p.spunAt ? " · 抽奖 " + fmtTime(p.spunAt) : "")
        + (p.paidAt ? " · 返款 " + fmtTime(p.paidAt) : "");
      card.appendChild(img);
      card.appendChild(nick);
      card.appendChild(badge);
      card.appendChild(meta);
      // 重复收款码红标：同一张码被多个帐号上传（疑似小号），转账前先核对
      if (p.dupWith && p.dupWith.length) {
        const dup = document.createElement("span");
        dup.className = "la-dup";
        dup.textContent = "⚠️ 与「" + p.dupWith.join("、") + "」的收款码相同";
        dup.title = "同一张图片被多个帐号上传，疑似同人多号，请人工核对后再转账";
        card.appendChild(dup);
      }
      // 内容级重复红标：图片字节不同但 QR 解码内容相同（重截图/重压缩/改尺寸复用同码）
      if (p.dupText && p.dupText.length) {
        const dup = document.createElement("span");
        dup.className = "la-dup";
        dup.textContent = "⚠️ 与「" + p.dupText.join("、") + "」的码内容相同（图不同）";
        dup.title = "图片不同但扫出的收款码内容一致，疑似重截图/转存复用同码，请人工核对后再转账";
        card.appendChild(dup);
      }
      // 风控⑫锁盘徽章：已抽的重复码保留记录待核对（未抽的已被清码，出现在下方锁定帐号区）
      if (p.locked) {
        const lock = document.createElement("span");
        lock.className = "la-dup la-lock";
        lock.textContent = "🔒 已锁定：" + p.locked;
        lock.title = "检测到重复收款码，转盘已锁定；核对后可解除锁定恢复资格";
        card.appendChild(lock);
        const unlockBtn = document.createElement("button");
        unlockBtn.type = "button";
        unlockBtn.className = "la-pay-btn la-unlock-btn";
        unlockBtn.textContent = "🔓 解除锁定";
        unlockBtn.addEventListener("click", () => unlockUid(p.uid, p.nickname, unlockBtn));
        card.appendChild(unlockBtn);
      }
      if (p.amount != null) {
        const payBtn = document.createElement("button");
        payBtn.type = "button";
        payBtn.className = "la-pay-btn" + (p.paidAt ? " la-pay-undo" : "");
        payBtn.textContent = p.paidAt ? "撤销返款标记" : "💸 标记已返款";
        payBtn.addEventListener("click", () => markPaid(p, payBtn));
        card.appendChild(payBtn);
      }
      grid.appendChild(card);
    }
  }

  /* ---- 返款标记：站长转账后打标，可撤销纠错 ---- */
  function markPaid(p, btn) {
    const toPaid = !p.paidAt;
    const msg = toPaid
      ? "确认已向「" + p.nickname + "」的收款码转账 ¥" + p.amount + "？"
      : "撤销「" + p.nickname + "」的已返款标记（¥" + p.amount + " 回到待返款）？";
    if (!confirm(msg)) return;
    btn.disabled = true;
    api("/api/lottery/paid", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: p.uid, paid: toPaid }),
    })
      .then(j => {
        p.paidAt = j.paidAt;
        toast(toPaid ? "已标记返款 ¥" + p.amount + " ✅" : "已撤销，回到待返款");
        renderStats();
        renderGrid();
      })
      .catch(err => { toast(err.message, 3200); btn.disabled = false; });
  }

  /* ---- 解除锁定：站长核对误判/处理完毕后恢复资格（网格卡片与锁定帐号区共用） ---- */
  function unlockUid(uid, nickname, btn) {
    if (!confirm("解除「" + nickname + "」的重复码锁盘？\n解锁后该帐号可重新上传收款码并参与抽奖。")) return;
    btn.disabled = true;
    api("/api/lottery/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: uid }),
    })
      .then(() => { toast("🔓 已解除「" + nickname + "」的锁定"); load(); })
      .catch(err => { toast(err.message, 3200); btn.disabled = false; });
  }

  /* ---- 锁定帐号区：重复码被清、无报名记录的帐号（原因仅站长可见） ---- */
  function renderLocked() {
    const box = $("laLockedList");
    box.textContent = "";
    $("laLocked").hidden = !lockedUsers.length;
    for (const u of lockedUsers) {
      const row = document.createElement("div");
      row.className = "la-locked-row";
      const nick = document.createElement("b");
      nick.textContent = "🔒 " + u.nickname;
      const reason = document.createElement("span");
      reason.className = "la-locked-reason";
      reason.textContent = u.locked;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "la-pay-btn la-unlock-btn";
      btn.textContent = "🔓 解除锁定";
      btn.addEventListener("click", () => unlockUid(u.uid, u.nickname, btn));
      row.appendChild(nick);
      row.appendChild(reason);
      row.appendChild(btn);
      box.appendChild(row);
    }
  }
  function openLightbox(p) {
    $("lbNick").textContent = "🧧 " + p.nickname;
    $("lbAmount").textContent = p.paidAt ? "✅ 已返款 ¥" + p.amount
      : (p.amount != null ? "应付 ¥" + p.amount : "未抽奖");
    $("lbImg").src = "/api/lottery/qr/" + p.uid;
    $("laLightbox").hidden = false;
  }
  $("lbClose").addEventListener("click", () => { $("laLightbox").hidden = true; });
  $("laLightbox").addEventListener("click", e => {
    if (e.target === $("laLightbox")) $("laLightbox").hidden = true;
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") $("laLightbox").hidden = true;
  });

  /* ---- CSV 导出（本机 Blob，不经服务端） ---- */
  function csvCell(s) {
    s = String(s == null ? "" : s);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  $("laExport").addEventListener("click", () => {
    if (!participants.length) { toast("还没有可导出的报名数据"); return; }
    const rows = [["昵称", "中奖金额", "返款状态", "重复码", "码内容重复", "锁定", "报名时间", "抽奖时间", "返款时间"]];
    for (const p of visible()) {
      rows.push([p.nickname, p.amount != null ? p.amount : "",
        p.paidAt ? "已返款" : (p.amount != null ? "待返款" : "未抽奖"),
        (p.dupWith || []).join("、"),
        (p.dupText || []).join("、"),
        p.locked || "",
        fmtTime(p.uploadedAt), fmtTime(p.spunAt), fmtTime(p.paidAt)]);
    }
    const csv = "﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "转盘台账.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast("已导出当前筛选的台账 CSV");
  });

  /* ---- 筛选 / 搜索 / 排序 / 刷新 ---- */
  for (const btn of document.querySelectorAll(".la-tabs button")) {
    btn.addEventListener("click", () => {
      filter = btn.dataset.filter;
      for (const b of document.querySelectorAll(".la-tabs button")) b.classList.toggle("picked", b === btn);
      renderGrid();
    });
  }
  $("laSearch").addEventListener("input", () => {
    keyword = $("laSearch").value.trim().toLowerCase();
    renderGrid();
  });
  $("laSort").addEventListener("change", () => { sortBy = $("laSort").value; renderGrid(); });
  $("laRefresh").addEventListener("click", load);

  function apply(j) {
    participants = j.participants || [];
    budget = j.budget || null;
    controls = j.controls || { paused: false, startAt: null, deadline: null, spinStartAt: null, spinDeadline: null };
    audit = j.audit || [];
    lockedUsers = j.lockedUsers || [];
    renderStats();
    renderBudget();
    renderControls();
    renderAudit();
    renderLocked();
    renderGrid();
  }

  function load() {
    statusEl.textContent = "加载中…";
    api("/api/lottery/admin")
      .then(j => { lastJson = JSON.stringify(j); apply(j); })
      .catch(err => {
        statusEl.textContent = err.message + "（本页仅站长可见，请从转盘页登入站长帐号）";
      });
  }

  load();

  /* 实时台账：30s 轮询，无变化不重绘；新报名/新中奖 toast 提示（页面隐藏跳过） */
  setInterval(() => {
    if (document.hidden) return;
    api("/api/lottery/admin").then(j => {
      const s = JSON.stringify(j);
      if (s === lastJson) return;
      const prev = new Map(participants.map(p => [p.uid, p]));
      const freshEntry = (j.participants || []).filter(p => !prev.has(p.uid));
      const freshSpin = (j.participants || []).filter(p => {
        const o = prev.get(p.uid);
        return o && o.amount == null && p.amount != null;
      });
      lastJson = s;
      apply(j);
      if (freshEntry.length) {
        toast("🆕 " + freshEntry[0].nickname + " 报名了" + (freshEntry.length > 1 ? "（等 " + freshEntry.length + " 人）" : ""));
      } else if (freshSpin.length) {
        toast("🎡 " + freshSpin[0].nickname + " 抽中 ¥" + freshSpin[0].amount
          + (freshSpin.length > 1 ? "（等 " + freshSpin.length + " 人）" : ""));
      }
    }).catch(() => {});
  }, 30000);
})();