/* 新年祝福 — 我的灯墙列表（登入后有多面灯墙时落地） */
(function () {
  "use strict";
  const list = document.getElementById("treeList");

  function toast(msg, ms) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  fetch("/api/auth/me")
    .then(r => { if (!r.ok) throw new Error(); return r.json(); })
    .then(me => {
      document.getElementById("treesWho").textContent = me.nickname;
      const trees = me.trees || [];
      if (!trees.length) { location.href = "/create"; return; }
      list.textContent = "";
      trees.forEach(t => {
        const item = document.createElement("div");
        item.className = "tree-item";
        const main = document.createElement("a");
        main.className = "tree-item-main";
        main.href = "/t/" + t.treeId;
        const name = document.createElement("span");
        name.className = "tree-item-name";
        name.textContent = "🏮 给「" + t.ownerName + "」的灯墙";
        const meta = document.createElement("span");
        meta.className = "tree-item-meta";
        meta.textContent = t.treeId + " · " + t.ornamentCount + " 个祝福 · " + fmtDate(t.createdAt);
        const go = document.createElement("span");
        go.className = "tree-item-go";
        go.textContent = "进入 →";
        main.append(name, meta, go);

        const actions = document.createElement("div");
        actions.className = "tree-item-actions";
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.textContent = "🔗 复制链接";
        copyBtn.addEventListener("click", () => {
          const url = location.origin + "/t/" + t.treeId;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url)
              .then(() => toast("链接已复制，发给朋友吧 🔗"))
              .catch(() => prompt("手动复制链接：", url));
          } else {
            prompt("手动复制链接：", url);
          }
        });
        const posterBtn = document.createElement("button");
        posterBtn.type = "button";
        posterBtn.textContent = "🖼 分享海报";
        posterBtn.addEventListener("click", () => { location.href = "/t/" + t.treeId + "?poster=1"; });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "danger";
        delBtn.textContent = "🗑 删除";
        delBtn.addEventListener("click", () => {
          const typed = prompt("删除后灯墙和全部祝福不可恢复！\n请输入灯墙号 " + t.treeId + " 确认删除：");
          if (typed === null) return;
          if (typed.trim() !== t.treeId) { toast("灯墙号不一致，已取消删除"); return; }
          fetch("/api/tree/" + t.treeId, { method: "DELETE" })
            .then(r => r.json().then(j => ({ ok: r.ok, j })))
            .then(({ ok, j }) => {
              if (!ok) throw new Error(j.error || "删除失败");
              toast("已删除「" + t.ownerName + "」的灯墙");
              setTimeout(() => location.reload(), 700);
            })
            .catch(err => toast(err.message, 3200));
        });
        actions.append(copyBtn, posterBtn, delBtn);
        item.append(main, actions);
        list.appendChild(item);
      });
    })
    .catch(() => { location.href = "/"; });

  document.getElementById("newTreeBtn").addEventListener("click", () => { location.href = "/create"; });
  document.getElementById("treesLogout").addEventListener("click", () => {
    fetch("/api/auth/logout", { method: "POST" })
      .finally(() => { location.href = "/"; });
  });
})();