/* 新年祝福 — 登入 / 注册 */
(function () {
  "use strict";
  let mode = "login";
  const tabLogin = document.getElementById("tabLogin");
  const tabRegister = document.getElementById("tabRegister");
  const confirmField = document.getElementById("confirmField");
  const submit = document.getElementById("authSubmit");
  const nick = document.getElementById("authNick");
  const pass = document.getElementById("authPass");
  const pass2 = document.getElementById("authPass2");

  function toast(msg, ms) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
  }

  function setMode(m) {
    mode = m;
    tabLogin.classList.toggle("picked", m === "login");
    tabRegister.classList.toggle("picked", m === "register");
    confirmField.hidden = m !== "register";
    submit.textContent = m === "login" ? "登入" : "注册并创建我的灯墙";
    pass.autocomplete = m === "login" ? "current-password" : "new-password";
  }
  tabLogin.addEventListener("click", () => setMode("login"));
  tabRegister.addEventListener("click", () => setMode("register"));

  document.getElementById("showPass").addEventListener("change", e => {
    const type = e.target.checked ? "text" : "password";
    pass.type = type;
    pass2.type = type;
  });

  submit.addEventListener("click", () => {
    const nickname = nick.value.trim();
    const password = pass.value;
    if (!nickname) { toast("先填个昵称吧"); nick.focus(); return; }
    if (password.length < 8) { toast("密码至少 8 位"); pass.focus(); return; }
    if (mode === "register" && password !== pass2.value) {
      toast("两次密码不一致"); pass2.focus(); return;
    }
    submit.disabled = true;
    fetch("/api/auth/" + (mode === "login" ? "login" : "register"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname, password }),
    })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.error || "操作失败");
        toast(mode === "login" ? "登入成功 🏮" : "注册成功，去创建你的灯墙 🏮");
        setTimeout(() => { location.href = "/"; }, 400);
      })
      .catch(err => { toast(err.message, 3200); submit.disabled = false; });
  });

  [nick, pass, pass2].forEach(el =>
    el.addEventListener("keydown", e => { if (e.key === "Enter") submit.click(); }));
})();