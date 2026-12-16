# -*- coding: utf-8 -*-
"""硬化回归：长缓存/gzip/安全头/访问日志/索引/控制字符过滤（对运行中的 8804 实测，移植自圣诞树站 test_hardening.py）。
用法：python tests/test_hardening.py  （含建墙/挂饰，跑后需重启服务清冷却与锁定）
"""
import gzip
import json
import os
import re
import sqlite3
import sys
import urllib.request
import urllib.error
from datetime import datetime, timezone, timedelta

BASE = "http://127.0.0.1:8804"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data", "newyear.db")
BJT = timezone(timedelta(hours=8))
passed = []


def req(method, path, body=None, headers=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(r, data) as resp:
            return resp.status, resp.read(), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def check(name, cond):
    passed.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name)


# 0. 自建测试灯墙（全脚本只建这一面，末尾清理）
code, raw, _ = req("POST", "/api/trees", {"ownerName": "硬化测试"})
tid = json.loads(raw)["treeId"]

# 1. HTML 注入资源指纹；带指纹的静态资源长缓存、不带则 no-store
code, raw, h = req("GET", "/t/" + tid)
html = raw.decode("utf-8")
m = re.search(r"\?v=([0-9a-f]{12})", html)
check("html-version-injected", code == 200 and m and "__V__" not in html)
check("og-title-injected", "给「硬化测试」的新年灯墙" in html
      and "__OG_TITLE__" not in html and "__TITLE__" not in html)
ver = m.group(1) if m else "x"
code, raw, h = req("GET", "/app.js?v=" + ver)
check("asset-immutable-cache", code == 200 and "immutable" in (h.get("Cache-Control") or ""))
code, raw, h = req("GET", "/app.js")
check("asset-nocache-without-v", code == 200 and h.get("Cache-Control") == "no-store")

# 2. gzip 压缩生效
code, raw, h = req("GET", "/app.js?v=" + ver, headers={"Accept-Encoding": "gzip"})
check("gzip-encoding", code == 200 and h.get("Content-Encoding") == "gzip"
      and raw[:2] == b"\x1f\x8b" and b"spawnFirework" in gzip.decompress(raw))

# 3. 安全响应头
code, raw, h = req("GET", "/api/health")
check("nosniff-referrer", h.get("X-Content-Type-Options") == "nosniff"
      and h.get("Referrer-Policy") == "strict-origin-when-cross-origin")
code, raw, h = req("GET", "/t/" + tid)
check("csp-frame-deny", "default-src 'self'" in (h.get("Content-Security-Policy") or "")
      and h.get("X-Frame-Options") == "DENY")

# 4. 访问日志按日落盘且含真实 IP 字段
day = datetime.now(BJT).strftime("%Y%m%d")
logp = os.path.join(ROOT, "logs", "access-%s.log" % day)
check("access-log-daily", os.path.isfile(logp) and "127.0.0.1" in open(logp, encoding="utf-8").read())

# 5. 挂饰查询索引
conn = sqlite3.connect(DB)
idx = [r[1] for r in conn.execute("PRAGMA index_list(ornaments)")]
check("ornaments-index", "idx_ornaments_tree" in idx)
conn.close()

# 6. 控制字符/双向覆盖字符过滤；留言换行保留（复用开头自建的墙）
code, raw, _ = req("POST", "/api/tree/%s/ornaments" % tid,
                   {"nickname": "AB‎CD\x07", "message": "line1\nline2\x0b", "style": "lantern"})
check("hang-ok", code == 200)
code, raw, _ = req("GET", "/api/tree/%s" % tid)
nick = json.loads(raw)["ornaments"][0]["nickname"]
check("bidi-control-stripped", nick == "ABCD")
conn = sqlite3.connect(DB)
msg = conn.execute("SELECT message FROM ornaments WHERE tree_id=?", (tid,)).fetchone()[0]
conn.execute("DELETE FROM ornaments WHERE tree_id=?", (tid,))
conn.execute("DELETE FROM trees WHERE id=?", (tid,))
conn.commit()
conn.close()
check("message-newline-kept", msg == "line1\nline2")
print("cleaned hardening wall", tid)

fails = [n for n, ok in passed if not ok]
print("%d/%d passed" % (len(passed) - len(fails), len(passed)))
sys.exit(1 if fails else 0)