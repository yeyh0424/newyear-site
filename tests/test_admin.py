# -*- coding: utf-8 -*-
"""管理入口回归测试（对运行中的 8804 新年灯墙服务实测，移植自圣诞树站 test_admin.py）。
用法：python tests/test_admin.py  （测试后需重启服务清除 IP 锁定计数）
"""
import json
import sqlite3
import sys
import os
import urllib.request
import urllib.error
from datetime import datetime, timezone, timedelta

BASE = "http://127.0.0.1:8804"
BJT = timezone(timedelta(hours=8))
DB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "newyear.db")
passed = []


def req(method, path, body=None, token=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    if token:
        r.add_header("X-Admin-Token", token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(r, data) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def check(name, cond):
    passed.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name)


# 1. 建测试灯墙
code, j = req("POST", "/api/trees", {"ownerName": "管理测试"})
check("create-wall", code == 200 and len(j["treeId"]) == 8)
tid, key = j["treeId"], j["ownerKey"]

# 2. 错误密钥 401 / 正确密钥 200
code, j = req("POST", "/api/tree/%s/admin/login" % tid, {"key": "0" * 16})
check("wrong-key-401", code == 401)
code, j = req("POST", "/api/tree/%s/admin/login" % tid, {"key": key})
check("good-key-200", code == 200 and "." in j["token"])
token = j["token"]

# 3. 无令牌 401 / 有令牌可读（封存期 message 必须为 null）
code, _ = req("GET", "/api/tree/%s/admin/messages" % tid)
check("no-token-401", code == 401)
code, j = req("GET", "/api/tree/%s/admin/messages" % tid, token=token)
check("sealed-list", code == 200 and j["revealed"] is False)

# 4. 挂一条祝福
code, j = req("POST", "/api/tree/%s/ornaments" % tid,
              {"nickname": "管理测试员", "message": "待拆的祝福", "style": "lantern"})
check("hang-ornament", code == 200)
oid = j["ornament"]["id"]

# 5. 封存期一键全拆必须 403（主人也不例外，2027 跨年零点前）
code, j = req("POST", "/api/tree/%s/admin/open-all" % tid, {}, token=token)
check("open-all-before-reveal-403", code == 403)

# 6. 把测试灯墙设为已到点，验证管理读正文 + 一键全拆
conn = sqlite3.connect(DB)
past = (datetime.now(BJT) - timedelta(hours=1)).isoformat()
conn.execute("UPDATE trees SET reveal_at=? WHERE id=?", (past, tid))
conn.commit()
conn.close()
code, j = req("GET", "/api/tree/%s/admin/messages" % tid, token=token)
check("revealed-messages", code == 200 and j["revealed"] and j["ornaments"][0]["message"] == "待拆的祝福")
code, j = req("POST", "/api/tree/%s/admin/open-all" % tid, {}, token=token)
check("open-all", code == 200 and j["openedCount"] == 1)
code, j = req("POST", "/api/tree/%s/admin/open-all" % tid, {}, token=token)
check("open-all-idempotent", code == 200 and j["openedCount"] == 0)

# 7. 删除挂饰：无令牌 401 / 有令牌 200 / 再删 404
code, _ = req("DELETE", "/api/tree/%s/admin/ornaments/%d" % (tid, oid))
check("delete-no-token-401", code == 401)
code, _ = req("DELETE", "/api/tree/%s/admin/ornaments/%d" % (tid, oid), token=token)
check("delete-ok", code == 200)
code, _ = req("DELETE", "/api/tree/%s/admin/ornaments/%d" % (tid, oid), token=token)
check("delete-again-404", code == 404)

# 8. 伪造令牌 401
code, _ = req("GET", "/api/tree/%s/admin/messages" % tid, token="9999999999.deadbeef")
check("forged-token-401", code == 401)

# 8.5 改名：无令牌 401 / 有令牌 200 且公开 API 同步 / 空名 400
code, _ = req("POST", "/api/tree/%s/admin/rename" % tid, {"ownerName": "无令牌改名"})
check("rename-no-token-401", code == 401)
code, j = req("POST", "/api/tree/%s/admin/rename" % tid, {"ownerName": "改名成功"}, token=token)
check("rename-ok", code == 200 and j["ownerName"] == "改名成功")
code, j = req("GET", "/api/tree/%s" % tid)
check("rename-public-sync", code == 200 and j["ownerName"] == "改名成功")
code, _ = req("POST", "/api/tree/%s/admin/rename" % tid, {"ownerName": "  "}, token=token)
check("rename-empty-400", code == 400)

# 9. 本站从未有演示灯墙：任意别名/不存在的灯墙号都必须 404
code, _ = req("POST", "/api/tree/demo/admin/login", {"key": key})
check("no-demo-alias-404", code == 404)
code, _ = req("GET", "/api/tree/DEAD0000")
check("unknown-wall-404", code == 404)

# 10. 连错锁定（放最后；重启服务可清除锁定。前面已累计失败次数，循环内可能提前触锁）
for i in range(8):
    req("POST", "/api/tree/%s/admin/login" % tid, {"key": "f" * 16})
code, j = req("POST", "/api/tree/%s/admin/login" % tid, {"key": key})
check("lockout-429", code == 429)

# 11. 删整墙：无令牌 401 / 有令牌 200 级联删 / 删后公开 API 404
code, _ = req("DELETE", "/api/tree/%s" % tid)
check("delete-wall-no-token-401", code == 401)
code, _ = req("DELETE", "/api/tree/%s" % tid, token=token)
check("delete-wall-ok", code == 200)
code, _ = req("GET", "/api/tree/%s" % tid)
check("delete-wall-gone-404", code == 404)

# 清理测试灯墙（若已被删墙测试清除则无操作）
conn = sqlite3.connect(DB)
conn.execute("DELETE FROM ornaments WHERE tree_id=?", (tid,))
conn.execute("DELETE FROM trees WHERE id=?", (tid,))
conn.commit()
conn.close()
print("cleaned test wall", tid)

fails = [n for n, ok in passed if not ok]
print("%d/%d passed" % (len(passed) - len(fails), len(passed)))
sys.exit(1 if fails else 0)