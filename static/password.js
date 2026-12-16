/* 新年祝福 — 修改密码（改密后旧会话全失效，引导重新登入） */
(function () {
  "use strict";
  const oldInput = document.getElementById("pwdOld");
  const newInput = document.getElementById("pwdNew");
  const new2Input = document.getElementById("pwdNew2");
  const submitBtn = document.getElementById("pwdSubmit");

  function toast(msg, ms) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  fetch("/api/auth/me")
    .then(r => { if (!r.ok) throw new Error(); return r.json(); })
    .then(me => { document.getElementById("pwdWho").textContent = me.nickname; })
    .catch(() => { location.href = "/"; });

  document.getElementById("pwdShow").addEventListener("change", e => {
    const type = e.target.checked ? "text" : "password";
    [oldInput, newInput, new2Input].forEach(i => { i.type = type; });
  });

  submitBtn.addEventListener("click", () => {
    const oldPassword = oldInput.value;
    const newPassword = newInput.value;
    if (!oldPassword) { toast("先输入旧密码"); oldInput.focus(); return; }
    if (newPassword.length < 8) { toast("新密码至少 8 位"); newInput.focus(); return; }
    if (newPassword !== new2Input.value) { toast("两次新密码不一致"); new2Input.focus(); return; }
    submitBtn.disabled = true;
    fetch("/api/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oldPassword, newPassword }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "修改失败");
        toast("密码已修改，请用新密码重新登入 🔑", 3000);
        setTimeout(() => { location.href = "/"; }, 1200);
      })
      .catch(err => { toast(err.message, 3200); submitBtn.disabled = false; });
  });
  [oldInput, newInput, new2Input].forEach(i =>
    i.addEventListener("keydown", e => { if (e.key === "Enter") submitBtn.click(); }));
})();