/* 新年祝福 — 反馈站长管理台（内容回传本机数据库；仅站长会话可用，回复/处理/删除/导出） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const CATS = { suggestion: "💡 建议", bug: "🐞 问题", other: "💬 其他" };
  let items = [];
  let stats = { total: 0, open: 0, handled: 0, today: 0 };
  let lastJson = "";
  let filter = "all";
  let cat = "";
  let keyword = "";
  let sortNew = true;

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

  function post(path, body) {
    return api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /* ---- 统计卡 ---- */
  function renderStats() {
    $("statTotal").textContent = stats.total;
    $("statOpen").textContent = stats.open;
    $("statHandled").textContent = stats.handled;
    $("statToday").textContent = stats.today;
    $("faStatus").textContent = "共 " + stats.total + " 条反馈 · 待处理 " + stats.open
      + " · 已处理 " + stats.handled + " · 今日新增 " + stats.today;
  }

  /* ---- 筛选 / 搜索 / 排序 ---- */
  function visible() {
    let list = items.slice();
    if (filter === "open") list = list.filter(it => it.status === "open");
    if (filter === "handled") list = list.filter(it => it.status === "handled");
    if (cat) list = list.filter(it => it.category === cat);
    if (keyword) list = list.filter(it =>
      (it.nickname || "").toLowerCase().includes(keyword)
      || (it.content || "").toLowerCase().includes(keyword));
    if (!sortNew) list.reverse(); // 服务端按最新在前返回
    return list;
  }

  /* ---- 反馈卡片（textContent 渲染，杜绝注入） ---- */
  function renderGrid() {
    const grid = $("faGrid");
    grid.textContent = "";
    const list = visible();
    $("faEmpty").hidden = !!list.length;
    $("faEmpty").textContent = items.length ? "没有符合条件的反馈。" : "还没有用户反馈。";
    for (const it of list) {
      const card = document.createElement("div");
      card.className = "fb-item fa-item" + (it.status === "handled" ? " fb-item-done" : "");
      const head = document.createElement("div");
      head.className = "fb-head";
      const nick = document.createElement("b");
      nick.className = "fa-nick";
      nick.textContent = "👤 " + it.nickname;
      const catEl = document.createElement("span");
      catEl.className = "fb-cat fb-cat-" + it.category;
      catEl.textContent = CATS[it.category] || it.category;
      const st = document.createElement("span");
      st.className = "fb-status" + (it.status === "handled" ? " fb-status-done" : "");
      st.textContent = it.status === "handled" ? "✅ 已处理" : "⏳ 待处理";
      const time = document.createElement("span");
      time.className = "fb-time";
      time.textContent = fmtTime(it.createdAt);
      head.appendChild(nick);
      head.appendChild(catEl);
      head.appendChild(st);
      head.appendChild(time);
      const body = document.createElement("p");
      body.className = "fb-content";
      body.textContent = it.content;
      const meta = document.createElement("span");
      meta.className = "la-meta";
      meta.textContent = "提交 " + fmtTime(it.createdAt)
        + (it.ip ? " · IP " + it.ip : "")
        + (it.repliedAt ? " · 回复 " + fmtTime(it.repliedAt) : "");
      card.appendChild(head);
      card.appendChild(body);
      card.appendChild(meta);
      if (it.reply) {
        const rep = document.createElement("div");
        rep.className = "fb-reply";
        const b = document.createElement("b");
        b.textContent = "💬 站长回复";
        const p = document.createElement("p");
        p.textContent = it.reply;
        rep.appendChild(b);
        rep.appendChild(p);
        card.appendChild(rep);
      }
      /* 操作区：回复（内联输入框）/ 标记已处理（可撤销）/ 删除（确认门） */
      const actions = document.createElement("div");
      actions.className = "fa-actions";
      const replyBox = document.createElement("div");
      replyBox.className = "fa-reply-box";
      replyBox.hidden = true;
      const input = document.createElement("textarea");
      input.className = "fa-reply-input";
      input.rows = 3;
      input.maxLength = 1000;
      input.placeholder = "写下回复，用户会在「我的反馈」看到…";
      input.value = it.reply || "";
      const replyActions = document.createElement("div");
      replyActions.className = "fa-reply-actions";
      const sendBtn = document.createElement("button");
      sendBtn.type = "button";
      sendBtn.className = "btn-main la-btn";
      sendBtn.textContent = "发送回复";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn-ghost la-btn";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => { replyBox.hidden = true; });
      sendBtn.addEventListener("click", () => {
        const text = input.value.trim();
        if (!text) { toast("请先填写回复内容"); return; }
        if (text.length > 1000) { toast("回复不能超过 1000 字"); return; }
        sendBtn.disabled = true;
        post("/api/feedback/reply", { id: it.id, reply: text })
          .then(() => { toast("💬 已回复「" + it.nickname + "」"); load(); })
          .catch(err => { toast(err.message, 3200); sendBtn.disabled = false; });
      });
      replyActions.appendChild(sendBtn);
      replyActions.appendChild(cancelBtn);
      replyBox.appendChild(input);
      replyBox.appendChild(replyActions);
      const replyBtn = document.createElement("button");
      replyBtn.type = "button";
      replyBtn.className = "btn-ghost la-btn";
      replyBtn.textContent = it.reply ? "✏️ 修改回复" : "💬 回复";
      replyBtn.addEventListener("click", () => {
        replyBox.hidden = !replyBox.hidden;
        if (!replyBox.hidden) input.focus();
      });
      const handleBtn = document.createElement("button");
      handleBtn.type = "button";
      handleBtn.className = "la-pay-btn";
      handleBtn.textContent = it.status === "handled" ? "↩ 恢复待处理" : "✅ 标记已处理";
      handleBtn.addEventListener("click", () => {
        handleBtn.disabled = true;
        post("/api/feedback/handle", { id: it.id, status: it.status === "handled" ? "open" : "handled" })
          .then(j => { toast(j.status === "handled" ? "✅ 已标记处理" : "↩ 已恢复待处理"); load(); })
          .catch(err => { toast(err.message, 3200); handleBtn.disabled = false; });
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "la-pay-btn fa-del-btn";
      delBtn.textContent = "🗑 删除";
      delBtn.addEventListener("click", () => {
        if (!confirm("删除「" + it.nickname + "」的这条反馈？删除后不可恢复。")) return;
        delBtn.disabled = true;
        post("/api/feedback/delete", { id: it.id })
          .then(() => { toast("🗑 已删除该反馈"); load(); })
          .catch(err => { toast(err.message, 3200); delBtn.disabled = false; });
      });
      actions.appendChild(replyBtn);
      actions.appendChild(handleBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);
      card.appendChild(replyBox);
      grid.appendChild(card);
    }
  }

  /* ---- CSV 导出（本机 Blob，不经服务端；IP 列仅站长导出可见） ---- */
  function csvCell(s) {
    s = String(s == null ? "" : s);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  $("faExport").addEventListener("click", () => {
    if (!items.length) { toast("还没有可导出的反馈"); return; }
    const rows = [["昵称", "类别", "反馈内容", "状态", "站长回复", "提交时间", "回复时间", "IP"]];
    for (const it of visible()) {
      rows.push([it.nickname, CATS[it.category] || it.category, it.content,
        it.status === "handled" ? "已处理" : "待处理",
        it.reply || "", fmtTime(it.createdAt), fmtTime(it.repliedAt), it.ip || ""]);
    }
    const csv = "﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "用户反馈.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast("已导出当前筛选的反馈 CSV");
  });

  /* ---- 筛选 / 搜索 / 排序 / 刷新 ---- */
  for (const btn of document.querySelectorAll(".la-tabs button")) {
    btn.addEventListener("click", () => {
      filter = btn.dataset.filter;
      for (const b of document.querySelectorAll(".la-tabs button")) b.classList.toggle("picked", b === btn);
      renderGrid();
    });
  }
  $("faCat").addEventListener("change", () => { cat = $("faCat").value; renderGrid(); });
  $("faSearch").addEventListener("input", () => {
    keyword = $("faSearch").value.trim().toLowerCase();
    renderGrid();
  });
  $("faSort").addEventListener("change", () => { sortNew = $("faSort").value === "new"; renderGrid(); });
  $("faRefresh").addEventListener("click", load);

  function apply(j) {
    items = j.items || [];
    stats = j.stats || { total: 0, open: 0, handled: 0, today: 0 };
    renderStats();
    renderGrid();
  }

  function load() {
    $("faStatus").textContent = "加载中…";
    api("/api/feedback/admin")
      .then(j => { lastJson = JSON.stringify(j); apply(j); })
      .catch(err => {
        $("faStatus").textContent = err.message + "（本页仅站长可见，请从反馈页登入站长帐号）";
      });
  }

  load();

  /* 实时台账：30s 轮询，无变化不重绘；新反馈 toast 提示（页面隐藏跳过；正在写回复时不打断） */
  setInterval(() => {
    if (document.hidden) return;
    if (document.activeElement && document.activeElement.classList.contains("fa-reply-input")) return;
    api("/api/feedback/admin").then(j => {
      const s = JSON.stringify(j);
      if (s === lastJson) return;
      const prev = new Set(items.map(it => it.id));
      const fresh = (j.items || []).filter(it => !prev.has(it.id));
      lastJson = s;
      apply(j);
      if (fresh.length) {
        toast("🆕 「" + fresh[0].nickname + "」提交了新反馈"
          + (fresh.length > 1 ? "（等 " + fresh.length + " 条）" : ""));
      }
    }).catch(() => {});
  }, 30000);
})();