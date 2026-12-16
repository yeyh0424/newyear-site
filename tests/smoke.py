# -*- coding: utf-8 -*-
"""后端冒烟测试：健康检查→注册→建墙→挂祝福→时间锁→管理→删墙。跑完自清理。"""
import json
import os
import sys
import time
import urllib.request
import urllib.error

STATIC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")
FRONTEND_READY = os.path.isfile(os.path.join(STATIC, "index.html"))

BASE = "http://127.0.0.1:8804"
PASS = []
FAIL = []


def req(method, path, body=None, cookie=None, headers=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    if cookie:
        r.add_header("Cookie", cookie)
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    data = json.dumps(body).encode() if body is not None else None
    try:
        resp = urllib.request.urlopen(r, data, timeout=10)
        return resp.status, json.loads(resp.read().decode()), resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw), e.headers
        except ValueError:
            return e.code, {"raw": raw}, e.headers


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(("PASS " if cond else "FAIL ") + name + ("  " + str(detail) if detail and not cond else ""))


# 1 健康
s, b, _ = req("GET", "/api/health")
check("health", s == 200 and b.get("service") == "newyear-wall" and b.get("port") == 8804, b)

# 2 注册（昵称带时间戳防重跑冲突）
nick = "冒烟%d" % (int(time.time()) % 100000)
s, b, h = req("POST", "/api/auth/register", {"nickname": nick, "password": "smoke-pass-123"})
cookie = (h.get("Set-Cookie") or "").split(";")[0]
check("register", s == 200 and cookie.startswith("newyear_session="), (s, b))

# 3 me：无墙
s, b, _ = req("GET", "/api/auth/me", cookie=cookie)
check("me-empty", s == 200 and b["trees"] == [] and b["treeId"] is None, b)

# 4 建墙
s, b, _ = req("POST", "/api/trees", {"ownerName": "冒烟主人"}, cookie=cookie)
tid, key = b.get("treeId"), b.get("ownerKey")
check("create", s == 200 and tid and key and b["revealAt"].startswith("2027-01-01T00:00:00"), b)

# 5 公开 API：无正文 + serverNow
s, b, _ = req("GET", "/api/tree/" + tid)
check("public", s == 200 and b["revealed"] is False and "serverNow" in b and b["ornaments"] == [], b)

# 6 挂祝福（lantern）
s, b, _ = req("POST", "/api/tree/%s/ornaments" % tid,
              {"nickname": "好友甲", "message": "新年快乐，万事如意！", "style": "lantern"})
oid = b.get("ornament", {}).get("id")
check("hang", s == 200 and oid and 8 <= b["ornament"]["x"] <= 92 and 20 <= b["ornament"]["y"] <= 88, b)

# 7 非法样式 400（先于冷却校验）
s, b, _ = req("POST", "/api/tree/%s/ornaments" % tid,
              {"nickname": "好友乙", "message": "测试", "style": "apple"})
check("bad-style-400", s == 400, (s, b))

# 8 冷却 429
s, b, _ = req("POST", "/api/tree/%s/ornaments" % tid,
              {"nickname": "好友乙", "message": "太快了", "style": "koi"})
check("cooldown-429", s == 429, (s, b))

# 9 时间锁：拆信 403
s, b, _ = req("GET", "/api/tree/%s/ornaments/%d/message" % (tid, oid))
check("lock-403", s == 403 and "跨年零点" in b.get("error", ""), (s, b))

# 10 主人管理列表：正文必须为 None
s, b, _ = req("GET", "/api/tree/%s/admin/messages" % tid, cookie=cookie)
check("admin-sealed", s == 200 and b["revealed"] is False and b["ornaments"][0]["message"] is None, (s, b))

# 11 主人 open-all 也被时间锁拦
s, b, _ = req("POST", "/api/tree/%s/admin/open-all" % tid, {}, cookie=cookie)
check("openall-403", s == 403, (s, b))

# 12 密钥登录（双认证）
s, b, _ = req("POST", "/api/tree/%s/admin/login" % tid, {"key": key})
token = b.get("token")
check("key-login", s == 200 and token, (s, b))

# 13 改名（密钥令牌）
s, b, _ = req("POST", "/api/tree/%s/admin/rename" % tid, {"ownerName": "新名字"},
              headers={"X-Admin-Token": token})
check("rename", s == 200 and b["ownerName"] == "新名字", (s, b))

# 14 me：有一面墙
s, b, _ = req("GET", "/api/auth/me", cookie=cookie)
check("me-one", s == 200 and len(b["trees"]) == 1 and b["trees"][0]["ornamentCount"] == 1, b)

# 15/16 前端相关（部分②完成后生效）
if FRONTEND_READY:
    r = urllib.request.urlopen(BASE + "/t/" + tid, timeout=10)
    html = r.read().decode()
    check("og", ("新名字" in html and "newyear.zzurvanaes.info/t/" + tid in html
                 and "新年快乐，万事如意" not in html), "OG missing")
    r = urllib.request.urlopen(BASE + "/", timeout=10)
    check("root-auth", "auth.js" in r.read().decode())
else:
    print("SKIP og / root-auth（前端尚未就绪）")

# 17 删墙（会话主人）
s, b, _ = req("DELETE", "/api/tree/" + tid, cookie=cookie)
check("delete", s == 200, (s, b))
s, b, _ = req("GET", "/api/tree/" + tid)
check("deleted-404", s == 404, (s, b))

# 18 登出（无 body）
s, b, h = req("POST", "/api/auth/logout", cookie=cookie)
check("logout", s == 200 and "Max-Age=0" in (h.get("Set-Cookie") or ""), (s, b))

print("\n%d passed, %d failed" % (len(PASS), len(FAIL)))
sys.exit(1 if FAIL else 0)