# -*- coding: utf-8 -*-
"""抽奖功能测试：在临时目录起独立实例（port 8814，全新数据库），
覆盖 收款码上传校验/报名/撤回/站长鉴权/开奖一次性/开奖后截止。
绝不触碰生产 8804 的抽奖状态（开奖不可重抽）。跑完自清理。"""
import base64
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8814
BASE = "http://127.0.0.1:%d" % PORT
PASS = []
FAIL = []

# 1×1 透明 PNG / GIF89a 最小图（文件头合法即可过 sniff）
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
GIF = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")


def req(method, path, body=None, cookie=None, headers=None, raw=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    if cookie:
        r.add_header("Cookie", cookie)
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    data = json.dumps(body).encode() if body is not None else None
    try:
        resp = urllib.request.urlopen(r, data, timeout=30)
        payload = resp.read()
        try:
            return resp.status, json.loads(payload.decode()), resp.headers
        except ValueError:
            return resp.status, {"__raw": payload}, resp.headers
    except urllib.error.HTTPError as e:
        rawb = e.read()
        try:
            return e.code, json.loads(rawb.decode()), e.headers
        except ValueError:
            return e.code, {"raw": rawb.decode(errors="replace")}, e.headers


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(("PASS " if cond else "FAIL ") + name + ("  " + str(detail) if detail and not cond else ""))


def register(nick, ip):
    s, b, h = req("POST", "/api/auth/register", {"nickname": nick, "password": "lottery-pass-123"},
                  headers={"CF-Connecting-IP": ip})
    return s, b, (h.get("Set-Cookie") or "").split(";")[0]


def upload(cookie, img_bytes, mime="png", ip="10.9.0.1"):
    data_url = "data:image/%s;base64,%s" % (mime, base64.b64encode(img_bytes).decode())
    return req("POST", "/api/lottery/upload", {"image": data_url}, cookie=cookie,
               headers={"CF-Connecting-IP": ip})


def main():
    tmp = tempfile.mkdtemp(prefix="ny-lottery-test-")
    proc = None
    try:
        shutil.copy(os.path.join(ROOT, "server.py"), tmp)
        shutil.copytree(os.path.join(ROOT, "static"), os.path.join(tmp, "static"))
        with open(os.path.join(tmp, "run.py"), "w", encoding="utf-8") as f:
            f.write("import server\nserver.PORT = %d\nserver.main()\n" % PORT)
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        proc = subprocess.Popen([sys.executable, "-X", "utf8", "run.py"], cwd=tmp, env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        up = False
        for _ in range(40):
            try:
                urllib.request.urlopen(BASE + "/api/health", timeout=2)
                up = True
                break
            except Exception:
                time.sleep(0.4)
        check("instance-up", up)
        if not up:
            return

        # 匿名状态
        s, b, _ = req("GET", "/api/lottery")
        check("anon-state", s == 200 and b["me"] is None and b["drawn"] is False and b["entryCount"] == 0, (s, b))

        # 注册 4 帐号（首个 = 站长；CF-Connecting-IP 区分注册冷却）
        stamp = int(time.time()) % 100000
        sA, bA, ckA = register("抽奖站长%d" % stamp, "10.9.0.11")
        sB, bB, ckB = register("抽奖甲%d" % stamp, "10.9.0.12")
        sC, bC, ckC = register("抽奖乙%d" % stamp, "10.9.0.13")
        sD, bD, ckD = register("抽奖丙%d" % stamp, "10.9.0.14")
        check("register-4", sA == sB == sC == sD == 200 and all([ckA, ckB, ckC, ckD]), (sA, sB, sC, sD))

        def uid_of(nick):
            conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
            try:
                row = conn.execute("SELECT id FROM users WHERE nickname=?", (nick,)).fetchone()
                return row[0] if row else -1
            finally:
                conn.close()

        uidA = uid_of(bA["nickname"])
        uidB = uid_of(bB["nickname"])
        uidC = uid_of(bC["nickname"])
        uidD = uid_of(bD["nickname"])
        s, b, _ = req("GET", "/api/lottery", cookie=ckA)
        check("first-is-admin", s == 200 and b["me"]["isAdmin"] is True, b)
        s, b, _ = req("GET", "/api/lottery", cookie=ckB)
        check("plain-not-admin", s == 200 and b["me"]["isAdmin"] is False and b["me"]["hasQr"] is False, b)

        # 上传校验
        s, b, _ = req("POST", "/api/lottery/upload", {"image": "data:image/png;base64,AAAA"})
        check("upload-401", s == 401, (s, b))
        s, b, _ = upload(ckB, b"<svg xmlns='http://www.w3.org/2000/svg'/>", mime="svg+xml", ip="10.9.1.1")
        check("svg-400", s == 400, (s, b))
        s, b, _ = upload(ckB, b"not an image at all", ip="10.9.1.2")
        check("sniff-400", s == 400, (s, b))
        s, b, _ = req("POST", "/api/lottery/upload", {"image": "data:image/png;base64,!!!bad!!!"},
                      cookie=ckB, headers={"CF-Connecting-IP": "10.9.1.3"})
        check("bad-b64-400", s == 400, (s, b))
        big = b"\x89PNG\r\n\x1a\n" + os.urandom(2 * 1024 * 1024)
        s, b, _ = upload(ckB, big, ip="10.9.1.4")
        check("oversize-413", s == 413, (s, b))

        # 报名 / 撤回 / 再报名
        s, b, _ = upload(ckB, PNG, ip="10.9.1.5")
        check("upload-ok", s == 200 and b["entered"] is True and b["entryCount"] == 1, (s, b))
        fB = os.path.join(tmp, "data", "uploads", "alipay_%d.png" % uidB)
        check("file-on-disk", os.path.isfile(fB) and open(fB, "rb").read() == PNG)
        s, b, _ = upload(ckB, PNG, ip="10.9.1.5")
        check("upload-cooldown-429", s == 429, (s, b))
        s, b, _ = upload(ckC, PNG, ip="10.9.1.6")
        check("second-entry", s == 200 and b["entryCount"] == 2, (s, b))
        s, b, _ = req("DELETE", "/api/lottery/entry", cookie=ckC)
        fC = os.path.join(tmp, "data", "uploads", "alipay_%d.png" % uidC)
        check("withdraw", s == 200 and not os.path.exists(fC), (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("withdraw-count", b["entryCount"] == 1, b)
        s, b, _ = upload(ckC, PNG, ip="10.9.1.7")
        check("rejoin", s == 200 and b["entryCount"] == 2, (s, b))
        s, b, _ = upload(ckA, PNG, ip="10.9.1.8")
        check("admin-join", s == 200 and b["entryCount"] == 3, (s, b))
        s, b, _ = upload(ckD, GIF, mime="gif", ip="10.9.1.9")
        fD = os.path.join(tmp, "data", "uploads", "alipay_%d.gif" % uidD)
        check("gif-sniff", s == 200 and os.path.isfile(fD), (s, b))

        # 站长鉴权
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckB)
        check("admin-list-403", s == 403, (s, b))
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        check("admin-list-ok", s == 200 and len(b["participants"]) == 4, (s, b))
        s, b, _ = req("GET", "/api/lottery/qr/%d" % uidB)
        check("qr-anon-403", s == 403, (s, b))
        s, b, _ = req("GET", "/api/lottery/qr/%d" % uidB, cookie=ckC)
        check("qr-peer-403", s == 403, (s, b))
        s, b, h = req("GET", "/api/lottery/qr/%d" % uidB, cookie=ckA)
        check("qr-admin-ok", s == 200 and b.get("__raw") == PNG and h.get("Content-Type") == "image/png", (s, h))
        s, b, _ = req("GET", "/api/lottery/qr/99999", cookie=ckA)
        check("qr-none-404", s == 404, (s, b))

        # 开奖
        s, b, _ = req("POST", "/api/lottery/draw", {"count": 2}, cookie=ckB)
        check("draw-403", s == 403, (s, b))
        s, b, _ = req("POST", "/api/lottery/draw", {"count": 2})
        check("draw-anon-401", s == 401, (s, b))
        s, b, _ = req("POST", "/api/lottery/draw", {"count": 2}, cookie=ckA)
        ws = b.get("winners", [])
        check("draw-ok", s == 200 and len(ws) == 2 and [w["rank"] for w in ws] == [1, 2]
              and ws[0]["nickname"] != ws[1]["nickname"], (s, b))
        s, b, _ = req("POST", "/api/lottery/draw", {"count": 2}, cookie=ckA)
        check("redraw-409", s == 409, (s, b))
        s, b, _ = upload(ckD, PNG, ip="10.9.2.1")
        check("upload-after-draw-403", s == 403, (s, b))
        s, b, _ = req("DELETE", "/api/lottery/entry", cookie=ckB)
        check("withdraw-after-draw-403", s == 403, (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("public-drawn", s == 200 and b["drawn"] is True and len(b["winners"]) == 2
              and "alipay" not in json.dumps(b), (s, b))

        # 前端页
        r = urllib.request.urlopen(BASE + "/lottery", timeout=10)
        html = r.read().decode()
        check("lottery-page", r.status == 200 and "lottery.js" in html and "切勿上传「付款码」" in html)
    finally:
        if proc:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)

    print("\n%d passed, %d failed" % (len(PASS), len(FAIL)))
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    main()