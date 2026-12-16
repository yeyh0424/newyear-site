# -*- coding: utf-8 -*-
"""账号回归测试：注册/登入/会话/创建优先/主人免密钥管理（对运行中的 8804 实测，移植自圣诞树站 test_auth.py）。
用法：python tests/test_auth.py  （测试后需重启服务清除 IP 锁定计数）
"""
import json
import sqlite3
import sys
import os
import time
import urllib.request
import urllib.error

BASE = "http://127.0.0.1:8804"
DB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "newyear.db")
passed = []


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = urllib.request.build_opener(NoRedirect)


def req(method, path, body=None, cookie=None, token=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    if cookie:
        r.add_header("Cookie", cookie)
    if token:
        r.add_header("X-Admin-Token", token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with opener.open(r, data) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else raw), dict(resp.headers)
    except urllib.error.HTTPError as e:
        raw = e.read()
        return e.code, (json.loads(raw) if raw[:1] in (b"{", b"[") else raw), dict(e.headers)


def check(name, cond):
    passed.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name)


def sess_cookie(headers):
    sc = headers.get("Set-Cookie") or ""
    return sc.split(";")[0] if sc.startswith("newyear_session=") else None


NICK = "账号测试员"
PWD = "test-pass-1234"
PWD2 = "test-pass-5678"

# 1. 注册：200 + 会话 Cookie；重名 409；弱密码 400
code, j, h = req("POST", "/api/auth/register", {"nickname": NICK, "password": PWD})
cookie = sess_cookie(h)
check("register-ok-cookie", code == 200 and cookie and j["treeId"] is None)
code, _, _ = req("POST", "/api/auth/register", {"nickname": NICK, "password": PWD})
check("register-dup-409", code == 409)
code, _, _ = req("POST", "/api/auth/register", {"nickname": NICK + "2", "password": "short"})
check("register-weak-400", code == 400)

# 2. 会话识别 + 入口三分支（无墙→创建页）
code, j, _ = req("GET", "/api/auth/me", cookie=cookie)
check("me-with-cookie", code == 200 and j["nickname"] == NICK and j["treeId"] is None)
code, raw, _ = req("GET", "/", cookie=cookie)
check("root-create-page", code == 200 and b"create.js" in raw)
code, raw, _ = req("GET", "/")
check("root-auth-page", code == 200 and b"auth.js" in raw)

# 3. 会话建墙 + 每账号可多面 + 入口落地「我的灯墙」列表
code, j, _ = req("POST", "/api/trees", {"ownerName": NICK}, cookie=cookie)
check("create-with-session", code == 200 and len(j["treeId"]) == 8)
tid = j["treeId"]
time.sleep(10.5)  # 建墙冷却 10s/IP，第二面须等冷却过
code, j, _ = req("POST", "/api/trees", {"ownerName": NICK + "的二墙"}, cookie=cookie)
check("create-second-ok", code == 200 and len(j["treeId"]) == 8 and j["treeId"] != tid)
tid2 = j["treeId"]
code, j, _ = req("GET", "/api/auth/me", cookie=cookie)
check("me-walls-list", code == 200 and len(j["trees"]) == 2 and j["treeId"] == tid2)
code, raw, _ = req("GET", "/", cookie=cookie)
check("root-my-walls-page", code == 200 and b"my-trees.js" in raw)
code, j, _ = req("GET", "/api/tree/%s/admin/messages" % tid2, cookie=cookie)
check("admin-second-wall-cookie", code == 200 and j["revealed"] is False)

# 4. 主人免密钥管理：会话读列表 / 改名 / 挂一条再删
code, j, _ = req("GET", "/api/tree/%s/admin/messages" % tid, cookie=cookie)
check("admin-messages-cookie", code == 200 and j["revealed"] is False)
code, j, _ = req("POST", "/api/tree/%s/admin/rename" % tid, {"ownerName": "会话改名"}, cookie=cookie)
check("rename-cookie", code == 200 and j["ownerName"] == "会话改名")
code, j, _ = req("POST", "/api/tree/%s/ornaments" % tid,
                 {"nickname": "会话测试", "message": "你好", "style": "lantern"})
check("hang-on-own-wall", code == 200)
oid = j["ornament"]["id"]
code, _, _ = req("DELETE", "/api/tree/%s/admin/ornaments/%d" % (tid, oid), cookie=cookie)
check("delete-cookie", code == 200)

# 5. 无会话 / 伪造会话 401；错误密码 401；正确密码登入发新 Cookie
code, _, _ = req("GET", "/api/auth/me")
check("me-no-cookie-401", code == 401)
code, _, _ = req("GET", "/api/auth/me", cookie="newyear_session=1.9999999999.deadbeef")
check("forged-cookie-401", code == 401)
code, _, _ = req("POST", "/api/auth/login", {"nickname": NICK, "password": "wrong-pass-xx"})
check("login-wrong-401", code == 401)
code, j, h = req("POST", "/api/auth/login", {"nickname": NICK, "password": PWD})
check("login-ok-cookie", code == 200 and sess_cookie(h) and j["treeId"] == tid2)

# 5.5 修改密码：旧密码错 401 / 弱新密码 400 / 成功清 Cookie / 旧会话全失效 / 新密码可登入
code, _, _ = req("POST", "/api/auth/password",
                 {"oldPassword": "wrong-old-xx", "newPassword": PWD2}, cookie=cookie)
check("pwd-wrong-old-401", code == 401)
code, _, _ = req("POST", "/api/auth/password",
                 {"oldPassword": PWD, "newPassword": "short"}, cookie=cookie)
check("pwd-weak-400", code == 400)
code, _, h = req("POST", "/api/auth/password",
                 {"oldPassword": PWD, "newPassword": PWD2}, cookie=cookie)
check("pwd-change-ok", code == 200 and "Max-Age=0" in (h.get("Set-Cookie") or ""))
code, _, _ = req("GET", "/api/auth/me", cookie=cookie)
check("pwd-old-session-401", code == 401)
code, j, h = req("POST", "/api/auth/login", {"nickname": NICK, "password": PWD2})
cookie2 = sess_cookie(h)
check("pwd-new-login-ok", code == 200 and bool(cookie2))

# 6. 登出清 Cookie（Max-Age=0）
code, _, h = req("POST", "/api/auth/logout", cookie=cookie2)
check("logout-clears-cookie", code == 200 and "Max-Age=0" in (h.get("Set-Cookie") or ""))

# 7. 连错锁定（放最后；重启服务可清除）
for i in range(8):
    req("POST", "/api/auth/login", {"nickname": NICK, "password": "f" * 16})
code, _, _ = req("POST", "/api/auth/login", {"nickname": NICK, "password": PWD2})
check("auth-lockout-429", code == 429)

# 清理测试账号与两面灯墙
conn = sqlite3.connect(DB)
for t in (tid, tid2):
    conn.execute("DELETE FROM ornaments WHERE tree_id=?", (t,))
    conn.execute("DELETE FROM trees WHERE id=?", (t,))
conn.execute("DELETE FROM users WHERE nickname=?", (NICK,))
conn.commit()
conn.close()
print("cleaned test user/walls", NICK, tid, tid2)

fails = [n for n, ok in passed if not ok]
print("%d/%d passed" % (len(passed) - len(fails), len(passed)))
sys.exit(1 if fails else 0)