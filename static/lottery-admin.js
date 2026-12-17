/* 新年祝福 — 转盘站长管理台（收款码大图 + 昵称 + 中奖金额；仅站长会话可用） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const statusEl = $("laStatus");
  let participants = [];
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
      + " · 待返款 ¥" + (total - paidTotal);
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
        + (p.paidAt ? " la-item-paid" : "");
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

  /* ---- 灯箱：大图 + 昵称 + 金额 ---- */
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
    const rows = [["昵称", "中奖金额", "返款状态", "报名时间", "抽奖时间", "返款时间"]];
    for (const p of visible()) {
      rows.push([p.nickname, p.amount != null ? p.amount : "",
        p.paidAt ? "已返款" : (p.amount != null ? "待返款" : "未抽奖"),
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

  function load() {
    statusEl.textContent = "加载中…";
    api("/api/lottery/admin")
      .then(j => {
        participants = j.participants || [];
        renderStats();
        renderGrid();
      })
      .catch(err => {
        statusEl.textContent = err.message + "（本页仅站长可见，请从转盘页登入站长帐号）";
      });
  }

  load();
})();