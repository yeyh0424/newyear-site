/* 新年祝福 — 创建优先页（登入后无灯墙时落地） */
(function () {
  "use strict";
  const ownerInput = document.getElementById("createOwner");
  const goBtn = document.getElementById("createGo");

  function toast(msg, ms) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  fetch("/api/auth/me")
    .then(r => { if (!r.ok) throw new Error(); return r.json(); })
    .then(me => {
      document.getElementById("createWho").textContent = me.nickname;
      ownerInput.value = me.nickname;
      if ((me.trees || []).length) {
        document.getElementById("createTitle").textContent = "🏮 再建一面新年灯墙";
        document.getElementById("createBack").hidden = false;
      }
    })
    .catch(() => { location.href = "/"; });

  goBtn.addEventListener("click", () => {
    const ownerName = ownerInput.value.trim();
    if (!ownerName) { toast("先填个主人昵称吧"); ownerInput.focus(); return; }
    goBtn.disabled = true;
    fetch("/api/trees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownerName }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "创建失败");
        toast("创建成功，进入你的灯墙 🏮");
        setTimeout(() => { location.href = "/t/" + j.treeId; }, 400);
      })
      .catch(err => { toast(err.message, 3200); goBtn.disabled = false; });
  });
  ownerInput.addEventListener("keydown", e => { if (e.key === "Enter") goBtn.click(); });

  document.getElementById("createLogout").addEventListener("click", () => {
    fetch("/api/auth/logout", { method: "POST" })
      .finally(() => { location.href = "/"; });
  });
})();