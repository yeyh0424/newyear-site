/* 新年祝福 — 跨年抽奖（收款码上传报名 + 站长开奖） */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const statusEl = $("lotteryStatus");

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

  let state = null;

  function render() {
    const me = state.me;
    statusEl.textContent = state.drawn
      ? "已开奖 · 共 " + state.entryCount + " 人报名"
      : "已有 " + state.entryCount + " 人报名 · 等待站长开奖";
    $("loginHint").hidden = !!me;
    $("uploadBox").hidden = !me || me.entered || state.drawn;
    $("enteredBox").hidden = !me || !me.entered || state.drawn;
    $("winnersBox").hidden = !state.drawn;
    $("adminBox").hidden = !me || !me.isAdmin;
    if (state.drawn) {
      $("myWin").hidden = !(me && me.won);
      const list = $("winnerList");
      list.textContent = "";
      for (const w of state.winners) {
        const li = document.createElement("li");
        li.textContent = w.nickname + (me && me.won && w.nickname === state.myNickname ? "（你）" : "");
        if (me && me.won && w.nickname === state.myNickname) li.className = "me";
        list.appendChild(li);
      }
    }
    if (me && me.isAdmin) {
      $("drawRow").hidden = state.drawn;
      loadAdmin();
    }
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
          nick.textContent = p.nickname + (p.rank ? " 🏆第" + p.rank + "名" : "");
          const at = document.createElement("span");
          at.textContent = "上传于 " + (p.uploadedAt || "").slice(0, 16).replace("T", " ");
          info.appendChild(nick);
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

  function load() {
    api("/api/lottery")
      .then(j => {
        state = j;
        // 中奖名单标注「你」需要自己的昵称
        if (j.me && j.me.won) {
          return api("/api/auth/me").then(m => { state.myNickname = m.nickname; render(); });
        }
        render();
      })
      .catch(err => { statusEl.textContent = err.message; });
  }

  /* 选图即预览；上传走 base64 JSON（与站点其余 API 同形） */
  let dataUrl = null;
  $("qrFile").addEventListener("change", () => {
    const f = $("qrFile").files[0];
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
  });

  $("uploadBtn").addEventListener("click", () => {
    if (!dataUrl) { toast("先选择收款码截图"); return; }
    $("uploadBtn").disabled = true;
    api("/api/lottery/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    })
      .then(() => { toast("报名成功！开奖后公布名单 🎁", 3200); load(); })
      .catch(err => toast(err.message, 3600))
      .finally(() => { $("uploadBtn").disabled = false; });
  });

  $("withdrawBtn").addEventListener("click", () => {
    if (!confirm("确定撤回报名？本机保存的收款码会一并删除。")) return;
    api("/api/lottery/entry", { method: "DELETE" })
      .then(() => { toast("已撤回，收款码已删除"); load(); })
      .catch(err => toast(err.message, 3200));
  });

  $("drawBtn").addEventListener("click", () => {
    const count = parseInt($("drawCount").value, 10) || 1;
    if (!confirm("确定开出 " + count + " 名中奖者？开奖后不可重抽、报名截止。")) return;
    $("drawBtn").disabled = true;
    api("/api/lottery/draw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count }),
    })
      .then(j => { toast("已开奖：" + j.winners.map(w => w.nickname).join("、"), 5000); load(); })
      .catch(err => toast(err.message, 3600))
      .finally(() => { $("drawBtn").disabled = false; });
  });

  load();
})();