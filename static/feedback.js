/* 新年祝福 — 意见反馈（内容回传站长本机，仅站长可见；登入后可提交并查看站长回复） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const CATS = { suggestion: "💡 建议", bug: "🐞 问题", other: "💬 其他" };
  let loggedIn = false;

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

  /* ---- 我的反馈卡片（textContent 渲染，杜绝注入） ---- */
  function renderItem(it, box) {
    const card = document.createElement("div");
    card.className = "fb-item" + (it.status === "handled" ? " fb-item-done" : "");
    const head = document.createElement("div");
    head.className = "fb-head";
    const cat = document.createElement("span");
    cat.className = "fb-cat fb-cat-" + it.category;
    cat.textContent = CATS[it.category] || it.category;
    const st = document.createElement("span");
    st.className = "fb-status" + (it.status === "handled" ? " fb-status-done" : "");
    st.textContent = it.status === "handled" ? "✅ 已处理" : "⏳ 待处理";
    const time = document.createElement("span");
    time.className = "fb-time";
    time.textContent = fmtTime(it.createdAt);
    head.appendChild(cat);
    head.appendChild(st);
    head.appendChild(time);
    const body = document.createElement("p");
    body.className = "fb-content";
    body.textContent = it.content;
    card.appendChild(head);
    card.appendChild(body);
    if (it.reply) {
      const rep = document.createElement("div");
      rep.className = "fb-reply";
      const b = document.createElement("b");
      b.textContent = "💬 站长回复 · " + fmtTime(it.repliedAt);
      const p = document.createElement("p");
      p.textContent = it.reply;
      rep.appendChild(b);
      rep.appendChild(p);
      card.appendChild(rep);
    }
    box.appendChild(card);
  }

  function renderMine(items) {
    const box = $("fbList");
    box.textContent = "";
    $("fbEmpty").hidden = !!items.length;
    for (const it of items) renderItem(it, box);
  }

  function loadMine() {
    return api("/api/feedback/mine").then(j => renderMine(j.items || []));
  }

  function load() {
    api("/api/auth/me").then(j => {
      loggedIn = true;
      $("loginHint").hidden = true;
      $("fbForm").hidden = false;
      $("fbStatus").textContent = "已登入 " + j.nickname + " · 反馈仅站长可见，回复会显示在下方";
      return loadMine();
    }).then(() => api("/api/lottery").catch(() => null))
      .then(st => {
        $("adminBox").hidden = !(st && st.me && st.me.isAdmin);
      })
      .catch(err => {
        if (!loggedIn) {
          $("loginHint").hidden = false;
          $("fbForm").hidden = true;
          $("fbStatus").textContent = "登入后可提交反馈，并查看站长回复";
        } else {
          $("fbStatus").textContent = err.message;
        }
      });
  }

  /* ---- 提交（字数实时计数；成功后清空并刷新我的反馈） ---- */
  const ta = $("fbContent");
  ta.addEventListener("input", () => {
    $("fbCounter").textContent = ta.value.length + " / 2000";
  });
  $("fbSubmit").addEventListener("click", () => {
    const content = ta.value.trim();
    if (!content) { toast("请先填写反馈内容"); return; }
    if (content.length > 2000) { toast("反馈内容不能超过 2000 字"); return; }
    const btn = $("fbSubmit");
    btn.disabled = true;
    api("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: $("fbCategory").value, content: content }),
    })
      .then(() => {
        toast("📨 反馈已回传站长，谢谢你！");
        ta.value = "";
        $("fbCounter").textContent = "0 / 2000";
        return loadMine();
      })
      .catch(err => toast(err.message, 3200))
      .finally(() => { btn.disabled = false; });
  });
  $("fbRefresh").addEventListener("click", () => {
    loadMine().then(() => toast("已刷新")).catch(err => toast(err.message, 3200));
  });

  load();
})();