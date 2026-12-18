# -*- coding: utf-8 -*-
"""转盘抽奖测试：在临时目录起独立实例（port 8814，全新数据库），
覆盖 收款码上传校验/报名/撤回/每人一次 spin/站长台账/概率分布。
绝不触碰生产 8804 的抽奖数据。跑完自清理。"""
import base64
import hashlib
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
AMOUNTS = {100, 50, 20, 10, 5}

# 1×1 透明 PNG / GIF89a 最小图（文件头合法即可过 sniff）
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
GIF = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")


def req(method, path, body=None, cookie=None, headers=None):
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


def upload(cookie, img_bytes, mime="png", ip="10.9.0.1", qr_text=None):
    data_url = "data:image/%s;base64,%s" % (mime, base64.b64encode(img_bytes).decode())
    return req("POST", "/api/lottery/upload", {"image": data_url, "qrText": qr_text}, cookie=cookie,
               headers={"CF-Connecting-IP": ip})


def spin(cookie):
    return req("POST", "/api/lottery/spin", {}, cookie=cookie)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def page(path, cookie=None):
    """取页面且不跟随重定向（用于断言 302 鉴权门）。"""
    r = urllib.request.Request(BASE + path)
    if cookie:
        r.add_header("Cookie", cookie)
    opener = urllib.request.build_opener(NoRedirect())
    try:
        resp = opener.open(r, timeout=10)
        return resp.status, resp.read().decode(), resp.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace"), e.headers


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

        # 匿名状态 + 概率公示
        s, b, _ = req("GET", "/api/lottery")
        check("anon-state", s == 200 and b["me"] is None and b["entryCount"] == 0
              and b["spinCount"] == 0 and b["results"] == []
              and b["paused"] is False and b["deadline"] is None and b["startAt"] is None
              and b["spinStartAt"] is None and b["spinDeadline"] is None, (s, b))
        probs = {p["amount"]: p["prob"] for p in b["prizes"]}
        check("prize-table", probs == {100: 0.01, 50: 0.06, 20: 0.23, 10: 0.25, 5: 0.45}, probs)

        # 注册 5 帐号（首个 = 站长；CF-Connecting-IP 区分注册冷却）
        stamp = int(time.time()) % 100000
        sA, bA, ckA = register("转盘站长%d" % stamp, "10.9.0.11")
        sB, bB, ckB = register("转盘甲%d" % stamp, "10.9.0.12")
        sC, bC, ckC = register("转盘乙%d" % stamp, "10.9.0.13")
        sD, bD, ckD = register("转盘丙%d" % stamp, "10.9.0.14")
        sE, bE, ckE = register("转盘丁%d" % stamp, "10.9.0.15")
        check("register-5", sA == sB == sC == sD == sE == 200 and all([ckA, ckB, ckC, ckD, ckE]),
              (sA, sB, sC, sD, sE))

        def uid_of(nick):
            conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
            try:
                row = conn.execute("SELECT id FROM users WHERE nickname=?", (nick,)).fetchone()
                return row[0] if row else -1
            finally:
                conn.close()

        uidB = uid_of(bB["nickname"])
        uidC = uid_of(bC["nickname"])
        uidD = uid_of(bD["nickname"])
        s, b, _ = req("GET", "/api/lottery", cookie=ckA)
        check("first-is-admin", s == 200 and b["me"]["isAdmin"] is True, b)
        s, b, _ = req("GET", "/api/lottery", cookie=ckB)
        check("plain-not-admin", s == 200 and b["me"]["isAdmin"] is False
              and b["me"]["hasQr"] is False and b["me"]["spun"] is False, b)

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
        s, b, _ = upload(ckC, PNG + b"\x0c", ip="10.9.1.6")  # 风控⑫：各帐号须不同码图，同码会被锁盘
        check("second-entry", s == 200 and b["entryCount"] == 2, (s, b))
        s, b, _ = req("DELETE", "/api/lottery/entry", cookie=ckC)
        fC = os.path.join(tmp, "data", "uploads", "alipay_%d.png" % uidC)
        check("withdraw", s == 200 and not os.path.exists(fC), (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("withdraw-count", b["entryCount"] == 1, b)
        s, b, _ = upload(ckC, PNG + b"\x0c", ip="10.9.1.7")
        check("rejoin", s == 200 and b["entryCount"] == 2, (s, b))
        s, b, _ = upload(ckA, PNG + b"\x0a", ip="10.9.1.8")
        check("admin-join", s == 200 and b["entryCount"] == 3, (s, b))
        s, b, _ = upload(ckD, GIF, mime="gif", ip="10.9.1.9")
        fD = os.path.join(tmp, "data", "uploads", "alipay_%d.gif" % uidD)
        check("gif-sniff", s == 200 and os.path.isfile(fD), (s, b))

        # spin 鉴权与前置
        s, b, _ = spin(None)
        check("spin-anon-401", s == 401, (s, b))
        s, b, _ = spin(ckE)  # 已注册未传码
        check("spin-no-entry-403", s == 403, (s, b))

        # 每人一次
        s, b, _ = spin(ckB)
        amtB = b.get("amount")
        check("spin-ok", s == 200 and amtB in AMOUNTS, (s, b))
        s, b, _ = req("GET", "/api/lottery", cookie=ckB)
        check("me-spun", b["me"]["spun"] is True and b["me"]["amount"] == amtB
              and b["me"].get("nickname") and b["spinCount"] == 1, b)
        check("me-paid-null", "paidAt" in b["me"] and b["me"]["paidAt"] is None, b)
        s, b, _ = spin(ckB)
        check("respin-409", s == 409, (s, b))
        s, b, _ = req("DELETE", "/api/lottery/entry", cookie=ckB)
        check("withdraw-after-spin-403", s == 403, (s, b))
        s, b, _ = upload(ckB, PNG, ip="10.9.2.1")
        check("upload-after-spin-403", s == 403, (s, b))
        check("qr-kept-after-spin", os.path.isfile(fB))
        s, b, _ = spin(ckC)
        check("second-spin", s == 200 and b.get("amount") in AMOUNTS, (s, b))
        s, b, _ = spin(ckA)
        check("admin-spin", s == 200 and b.get("amount") in AMOUNTS, (s, b))

        # 公开结果
        s, b, _ = req("GET", "/api/lottery")
        check("public-results", s == 200 and b["spinCount"] == 3 and len(b["results"]) == 3
              and all(r["amount"] in AMOUNTS and r.get("at") for r in b["results"])
              and "alipay" not in json.dumps(b), (s, b))
        check("sha-not-public", "dupWith" not in json.dumps(b) and "alipay_sha" not in json.dumps(b), b)

        # 站长台账 + 收款码鉴权
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckB)
        check("admin-list-403", s == 403, (s, b))
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        parts = {p["uid"]: p for p in b.get("participants", [])}
        check("admin-list-ok", s == 200 and len(parts) == 4
              and parts[uidB]["amount"] == amtB and parts[uidD]["amount"] is None, (s, b))
        # 风控⑫：各帐号上传互不相同的码图 → 无重复标红、无人被锁（同码跨帐号会直接锁盘清除）
        check("dup-detect", all(p["dupWith"] == [] and p["dupText"] == [] and p["locked"] is None
                                for p in parts.values()), parts)
        # 风控②：预算看板形状（ev=13.35，expected=人数×ev，actual=已抽总额）
        bud = b.get("budget") or {}
        check("budget-shape", bud.get("ev") == 13.35 and bud.get("expected") == 53.4
              and bud.get("actual") == sum(p["amount"] or 0 for p in parts.values())
              and bud.get("limit") is None, bud)
        s, b, _ = req("GET", "/api/lottery/qr/%d" % uidB)
        check("qr-anon-403", s == 403, (s, b))
        s, b, _ = req("GET", "/api/lottery/qr/%d" % uidB, cookie=ckC)
        check("qr-peer-403", s == 403, (s, b))
        s, b, h = req("GET", "/api/lottery/qr/%d" % uidB, cookie=ckA)
        check("qr-admin-ok", s == 200 and b.get("__raw") == PNG and h.get("Content-Type") == "image/png", (s, h))
        s, b, _ = req("GET", "/api/lottery/qr/99999", cookie=ckA)
        check("qr-none-404", s == 404, (s, b))

        # 旧 draw 接口已退役
        s, b, _ = req("POST", "/api/lottery/draw", {"count": 2}, cookie=ckA)
        check("draw-retired-404", s == 404, (s, b))

        # 前端页
        r = urllib.request.urlopen(BASE + "/lottery", timeout=10)
        html = r.read().decode()
        check("lottery-page", r.status == 200 and "wheelCanvas" in html
              and "切勿上传「付款码」" in html and "prizeTable" in html
              and 'href="/lottery/admin"' in html
              and "nyCountdown" in html and "prizeTitle" in html and "粘贴" in html
              and "qrcode.js" in html and "shareOverlay" in html
              and "winnerTicker" in html and "lotteryFx" in html and "soundBtn" in html)
        check("lottery-page-round3", "luckFill" in html and "luckFill2" in html
              and "srAnnounce" in html and "qrMeta" in html and "luck-meter" in html)
        check("lottery-page-round4", "og:title" in html and "og:url" in html
              and 'content="https://newyear.zzurvanaes.info/lottery"' in html
              and "og:site_name" in html and 'name="description"' in html)
        s, b, _ = req("GET", "/lottery.js")
        js = b.get("__raw", b"").decode() if isinstance(b.get("__raw"), bytes) else ""
        check("lottery-js-ux", s == 200 and "acceptFile" in js and "paste" in js
              and "dragover" in js and "coin-rain" in js and "prize-jackpot" in js
              and "nyCountdown" in js and "relTime" in js and "prize-chip" in js, s)
        check("lottery-js-round2", s == 200 and "tickSound" in js and "winSound" in js
              and "drawShareCard" in js and "wtTrack" in js and "scheduleBurst" in js
              and "ny_lottery_muted" in js and "vibrate" in js and "shareCopy" in js, s)
        check("lottery-js-round3", s == 200 and "idleFrame" in js and "windup" in js
              and "pulseWin" in js and "luckPct" in js and "srAnnounce" in js
              and "Escape" in js and "qrMeta" in js and "padStart" in js, s)
        check("lottery-js-round4", s == 200 and "spinBlur" in js and "hoverBand" in js
              and "bandOf" in js and "lr-star" in js and "aria-busy" in js
              and "手气超过" in js and "prize-row-active" in js, s)
        check("lottery-page-round5", "prize-journey" in html and "pjPay" in html
              and "pj-done" in html and "待站长返款" in html)
        check("lottery-js-round5", s == 200 and "IntersectionObserver" in js
              and "wheelVisible" in js and "wt-dot" in js and "paidAt" in js
              and "站长已返款" in js and "30000" in js, s)
        check("lottery-page-round6", "lotteryNotice" in html)
        check("lottery-js-round6", s == 200 and "signupClosed" in js and "spinBlocked" in js
              and "lotteryNotice" in js and "已暂停" in js and "已截止" in js
              and "报名截止" in js and "notStarted" in js and "尚未开始" in js
              and "startAt" in js, s)
        check("lottery-js-round7", s == 200 and "spinNotStarted" in js and "spinOver" in js
              and "抽奖尚未开始" in js and "抽奖已截止" in js and "spinStartAt" in js
              and "spinDeadline" in js, s)
        # 风控⑪：内容级重复检测前端标记（jsQR 解码 + qrText 随上传提交）
        check("lottery-page-contentdup", "jsqr.js" in html)
        check("lottery-js-contentdup", s == 200 and "decodeQrText" in js and "qrText" in js
              and "jsQR" in js and "willReadFrequently" in js, s)
        # 风控⑫：锁盘前端标记（locked 状态隐藏上传/转盘 + 锁定公告 + 按钮文案）
        check("lottery-js-lock", s == 200 and "function locked" in js and "转盘已锁定" in js
              and "已锁定" in js and "state.me.locked" in js, s)
        # 面向报名者/中奖者的提醒：个性化横幅 + 抽奖倒计时 + 浏览器通知(opt-in) + .ics 日历
        check("lottery-page-reminder", "myReminder" in html and "reminderTools" in html
              and "notifyBtn" in html and "icsBtn" in html and "spinCountdown" in html)
        check("lottery-js-reminder", s == 200 and "renderReminder" in js and "tickSpin" in js
              and "fmtDur" in js and "onSpinOpen" in js and "paintNotifyBtn" in js
              and "paintSpinCountdown" in js and "requestPermission" in js and "ny_lottery_notify" in js
              and "距抽奖开放" in js and "你已报名" in js and "你已中奖" in js
              and "visibilitychange" in js, s)
        check("lottery-js-ics", s == 200 and "VCALENDAR" in js and "VALARM" in js
              and "TRIGGER:-PT15M" in js and "抽奖提醒" in js and "spinStartAt" in js, s)
        # 优化①：时间基准对齐（Date 头校准 serverNow，谓词/倒计时统一）
        check("lottery-js-servernow", s == 200 and "serverNow" in js and "clockOffset" in js
              and "syncClock" in js and 'r.headers.get("Date")' in js, s)
        # 优化③：轮询省流（条件 GET If-None-Match + 304 跳过）+ 服务端 ETag/304 实测
        check("lottery-js-etag", s == 200 and "If-None-Match" in js and "pollETag" in js
              and "304" in js and 'cache: "no-store"' in js, s)
        s1, b1, h1 = req("GET", "/api/lottery")
        etag = h1.get("ETag")
        check("lottery-api-etag", s1 == 200 and bool(etag)
              and h1.get("Cache-Control") == "no-cache", (s1, etag, h1.get("Cache-Control")))
        if etag:
            s2, b2, h2 = req("GET", "/api/lottery", headers={"If-None-Match": etag})
            check("lottery-api-304", s2 == 304, s2)
        else:
            check("lottery-api-304", False, "no etag")
        # 优化②：报名截止 .ics + 本地时间 + 重试 + PWA 注册标记
        check("lottery-page-tools2", "icsSignupBtn" in html and "localTime" in html
              and "retryBtn" in html and 'rel="manifest"' in html
              and "lottery.webmanifest" in html and "theme-color" in html
              and "apple-touch-icon" in html)
        check("lottery-js-ics2", s == 200 and "icsSignupBtn" in js and "报名截止提醒" in js
              and "TRIGGER:-PT1H" in js and "lottery-signup-" in js, s)
        check("lottery-js-localtime", s == 200 and "paintLocalTime" in js
              and "toLocaleString" in js and "timeZoneName" in js and "你的本地时间" in js, s)
        check("lottery-js-retry", s == 200 and "retryBtn" in js and "重新加载中" in js, s)
        check("lottery-js-swreg", s == 200 and "serviceWorker" in js
              and 'register("/sw.js"' in js, s)
        # 优化④：外圈+灯泡离屏 rim（每帧 drawImage，省渐变重建）
        check("lottery-js-rim", s == 200 and "const rims" in js
              and "drawImage(rims[bulbPhase]" in js, s)
        # PWA：manifest / SW / 图标 实际可服务
        sm, bm, hm = req("GET", "/lottery.webmanifest")
        icons = bm.get("icons", []) if isinstance(bm, dict) else []
        check("pwa-manifest", sm == 200
              and hm.get("Content-Type", "").startswith("application/manifest+json")
              and bm.get("start_url") == "/lottery" and bm.get("display") == "standalone"
              and any(i.get("sizes") == "192x192" for i in icons)
              and any(i.get("sizes") == "512x512" for i in icons)
              and any(i.get("purpose") == "maskable" for i in icons), (sm, hm.get("Content-Type")))
        ss, bs, hs = req("GET", "/sw.js")
        sw = bs.get("__raw", b"").decode() if isinstance(bs.get("__raw"), bytes) else ""
        check("pwa-sw", ss == 200 and "__V__" not in sw and "addEventListener" in sw
              and "caches" in sw and '"/api/"' in sw and "ny-lottery-" in sw
              and "skipWaiting" in sw, ss)
        for nm in ("icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"):
            si, bi, hi = req("GET", "/" + nm)
            raw = bi.get("__raw", b"") if isinstance(bi, dict) else b""
            check("pwa-icon-" + nm, si == 200 and hi.get("Content-Type") == "image/png"
                  and raw[:8] == b"\x89PNG\r\n\x1a\n", (si, nm))
        s, b, _ = req("GET", "/jsqr.js")
        jq = b.get("__raw", b"").decode() if isinstance(b.get("__raw"), bytes) else ""
        check("jsqr-served", s == 200 and "jsQR" in jq and len(jq) > 100000, s)

        # 站长专属管理页：鉴权门 + 页面/脚本标记
        s, body, h = page("/lottery/admin")
        check("admin-page-anon-302", s == 302 and h.get("Location") == "/lottery", (s, h.get("Location")))
        s, body, h = page("/lottery/admin", cookie=ckB)
        check("admin-page-peer-302", s == 302 and h.get("Location") == "/lottery", (s, h.get("Location")))
        s, body, h = page("/lottery/admin", cookie=ckA)
        check("admin-page-ok", s == 200 and "laGrid" in body and "laStats" in body
              and "待返款金额" in body and "已返款" in body and "lottery-admin.js" in body
              and "noindex" in body and "__V__" not in body
              and "laBudget" in body and "budLimit" in body and "budBanner" in body
              and "laControls" in body and "pauseBtn" in body and "deadlineInput" in body
              and "startInput" in body and "startSave" in body
              and "laAudit" in body and "laCopyUnpaid" in body, s)
        check("admin-spin-window", 'id="spinStartInput"' in body and 'id="spinDeadlineInput"' in body
              and 'id="spinStartHour"' in body and 'id="spinDeadlineMin"' in body
              and "抽奖开始" in body and "抽奖截止" in body and "互不影响" in body, body[:200])
        # 控制⑤：时间选择器 24 小时制（date + 时/分下拉，弃 datetime-local）
        check("admin-time-24h", 'type="date" id="startInput"' in body
              and 'type="date" id="deadlineInput"' in body
              and "datetime-local" not in body
              and 'id="startHour"' in body and 'id="startMin"' in body
              and 'id="deadlineHour"' in body and 'id="deadlineMin"' in body
              and "24 小时制" in body, body[:200])
        # 风控⑫：锁定帐号区（码图已清、无报名记录，站长可解除锁定）
        check("admin-page-lock", 'id="laLocked"' in body and 'id="laLockedList"' in body
              and "锁定帐号" in body, body[:200])
        s, b, _ = req("GET", "/lottery-admin.js")
        js = b.get("__raw", b"").decode() if isinstance(b.get("__raw"), bytes) else ""
        check("admin-js-ok", s == 200 and "renderGrid" in js and "csvCell" in js
              and "/api/lottery/qr/" in js and "markPaid" in js
              and "renderBudget" in js and "dupWith" in js and "la-dup" in js
              and "/api/lottery/budget" in js
              and "renderControls" in js and "renderAudit" in js and "saveControls" in js
              and "/api/lottery/controls" in js and "laCopyUnpaid" in js
              and "startSave" in js and "curStart" in js
              and "curSpinStart" in js and "spinStartSave" in js and "spinDeadlineSave" in js
              and "fillTimeSelects" in js and "getTime" in js and "setTime" in js
              and "h < 24" in js and "m < 60" in js
              and "freshEntry" in js and "30000" in js, s)
        check("admin-js-contentdup", s == 200 and "dupText" in js and "码内容相同" in js
              and "码内容重复" in js, s)
        check("admin-js-lock", s == 200 and "/api/lottery/unlock" in js and "unlockUid" in js
              and "renderLocked" in js and "lockedUsers" in js and "解除锁定" in js
              and "la-lock" in js and "锁定" in js, s)

        # 返款标记（站长台账操作：打标/撤销/鉴权/不泄漏公开）
        def paid(cookie, target, flag=True):
            return req("POST", "/api/lottery/paid", {"uid": target, "paid": flag}, cookie=cookie)

        s, b, _ = paid(None, uidB)
        check("paid-anon-401", s == 401, (s, b))
        s, b, _ = paid(ckB, uidB)
        check("paid-peer-403", s == 403, (s, b))
        s, b, _ = paid(ckA, uidD)  # D 未抽奖
        check("paid-no-spin-400", s == 400, (s, b))
        s, b, _ = paid(ckA, 99999)
        check("paid-none-400", s == 400, (s, b))
        s, b, _ = paid(ckA, uidB)
        check("paid-ok", s == 200 and b.get("paidAt"), (s, b))
        # 六轮②：自己的 me 可见 paidAt，他人 me 不可见
        s, b, _ = req("GET", "/api/lottery", cookie=ckB)
        s2, b2, _ = req("GET", "/api/lottery", cookie=ckC)
        check("me-paid-self", bool(b["me"].get("paidAt")) and b["me"]["amount"] == amtB
              and b2["me"]["paidAt"] is None, (b, b2))
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        parts = {p["uid"]: p for p in b.get("participants", [])}
        check("paid-in-ledger", bool(parts[uidB]["paidAt"]) and parts[uidC]["paidAt"] is None, b)
        s, b, _ = req("GET", "/api/lottery")
        check("paid-not-public", "paid" not in json.dumps(b), b)
        s, b, _ = paid(ckA, uidB, False)
        check("unpaid-ok", s == 200 and b.get("paidAt") is None, (s, b))

        # 风控②：预算上限（仅站长；预警用，不拦截抽奖）
        def setbud(cookie, limit):
            return req("POST", "/api/lottery/budget", {"limit": limit}, cookie=cookie)

        s, b, _ = setbud(None, 100)
        check("budget-anon-401", s == 401, (s, b))
        s, b, _ = setbud(ckB, 100)
        check("budget-peer-403", s == 403, (s, b))
        s, b, _ = setbud(ckA, "abc")
        check("budget-bad-400", s == 400, (s, b))
        s, b, _ = setbud(ckA, 100)
        s2, b2, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        check("budget-set-ok", s == 200 and b.get("limit") == 100
              and b2["budget"]["limit"] == 100, (b, b2.get("budget")))
        s, b, _ = setbud(ckA, None)
        s2, b2, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        check("budget-clear-ok", s == 200 and b.get("limit") is None
              and b2["budget"]["limit"] is None, (b, b2.get("budget")))

        # 控制①④：活动开关 + 报名开始/截止时间（仅站长；服务端拦截报名）
        def setctl(cookie, paused, deadline, start=None, spin_start=None, spin_deadline=None):
            return req("POST", "/api/lottery/controls",
                       {"paused": paused, "deadline": deadline, "startAt": start,
                        "spinStartAt": spin_start, "spinDeadline": spin_deadline}, cookie=cookie)

        s, b, _ = setctl(None, True, None)
        check("controls-anon-401", s == 401, (s, b))
        s, b, _ = setctl(ckB, True, None)
        check("controls-peer-403", s == 403, (s, b))
        s, b, _ = setctl(ckA, False, "not-a-date")
        check("controls-bad-400", s == 400, (s, b))
        s, b, _ = setctl(ckA, True, None)
        check("controls-pause-ok", s == 200 and b.get("paused") is True, (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("controls-public", b["paused"] is True and b["deadline"] is None, b)
        s, b, _ = upload(ckE, PNG + b"\x0e", ip="10.9.3.1")
        check("pause-upload-403", s == 403 and "暂停" in b.get("error", ""), (s, b))
        s, b, _ = spin(ckD)  # D 已报名未抽
        check("pause-spin-403", s == 403 and "暂停" in b.get("error", ""), (s, b))
        s, b, _ = setctl(ckA, False, "2027-06-01T00:00")  # 恢复 + 未来截止
        check("controls-deadline-ok", s == 200 and b.get("paused") is False
              and (b.get("deadline") or "").startswith("2027-06-01T00:00"), (s, b))
        s, b, _ = spin(ckD)
        check("resume-spin-ok", s == 200 and b.get("amount") in AMOUNTS, (s, b))
        s, b, _ = setctl(ckA, False, "2020-01-01T00:00")  # 过去截止 → 锁
        s, b, _ = upload(ckE, PNG + b"\x0e", ip="10.9.3.2")
        check("deadline-upload-403", s == 403 and "截止" in b.get("error", ""), (s, b))
        s, b, _ = setctl(ckA, False, None)
        check("controls-clear-ok", s == 200 and b.get("paused") is False
              and b.get("deadline") is None, (s, b))

        # 控制④＋窗口分离①：报名开始/截止只管报名；抽奖不受报名窗口限制（仅暂停可停）
        s, b, _ = upload(ckE, PNG + b"\x0e", ip="10.9.4.1")  # E 在窗口开放时报名（第 5 人）
        check("signup-e-join", s == 200 and b["entryCount"] == 5, (s, b))
        s, b, _ = setctl(ckA, False, None, "2027-06-01T00:00")
        check("controls-start-ok", s == 200 and (b.get("startAt") or "").startswith("2027-06-01T00:00"), (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("start-public", (b.get("startAt") or "").startswith("2027-06-01T00:00"), b)
        s, b, _ = upload(ckE, PNG + b"\x0e", ip="10.9.4.2")
        check("start-upload-403", s == 403 and "尚未开始" in b.get("error", ""), (s, b))
        s, b, _ = spin(ckE)  # 报名未开始，但已报名者抽奖不受影响
        check("start-spin-open", s == 200 and b.get("amount") in AMOUNTS, (s, b))
        s, b, _ = setctl(ckA, False, "2027-01-01T00:00", "2027-06-01T00:00")
        check("start-after-deadline-400", s == 400, (s, b))
        s, b, _ = setctl(ckA, False, None, "2020-01-01T00:00")  # 过去开始 → 报名开放
        s, b, _ = upload(ckE, PNG + b"\x0e", ip="10.9.4.3")
        check("past-start-open", s == 403 and "锁定" in b.get("error", "")
              and "尚未开始" not in b.get("error", ""), (s, b))
        s, b, _ = setctl(ckA, False, "2020-01-01T00:00", None)  # 报名已截止
        s, b, _ = spin(ckD)  # D 已抽 → 409 而非窗口拦截，证明抽奖不随报名截止
        check("deadline-spin-open", s == 409 and "一次" in b.get("error", ""), (s, b))
        s, b, _ = setctl(ckA, False, None, None)
        check("start-clear-ok", s == 200 and b.get("startAt") is None, (s, b))

        # 窗口分离②：抽奖独立时间窗（spin_start_at/spin_deadline，与报名窗口互不影响）
        sF, bF, ckF = register("转盘戊%d" % stamp, "10.9.5.1")
        sG, bG, ckG = register("转盘己%d" % stamp, "10.9.5.2")
        check("spinwin-register", sF == sG == 200 and ckF and ckG, (sF, sG))
        s, b, _ = setctl(ckA, False, None, None, "not-a-date")
        check("spinwin-bad-400", s == 400, (s, b))
        s, b, _ = setctl(ckA, False, None, None, "2027-06-01T00:00")
        check("controls-spin-start-ok", s == 200 and (b.get("spinStartAt") or "").startswith("2027-06-01T00:00"), (s, b))
        s, b, _ = req("GET", "/api/lottery")
        check("spinwin-public", (b.get("spinStartAt") or "").startswith("2027-06-01T00:00")
              and b.get("spinDeadline") is None, b)
        s, b, _ = upload(ckF, PNG + b"\x0f", ip="10.9.5.3")  # 抽奖未开始不影响报名（第 6 人）
        check("spinwin-upload-open", s == 200 and b["entryCount"] == 6, (s, b))
        s, b, _ = spin(ckF)
        check("spinwin-spin-403", s == 403 and "抽奖尚未开始" in b.get("error", ""), (s, b))
        s, b, _ = spin(ckD)  # D 已抽，但窗口拦截先于「每人一次」
        check("spinwin-before-spun-403", s == 403 and "抽奖尚未开始" in b.get("error", ""), (s, b))
        s, b, _ = setctl(ckA, False, None, None, "2020-01-01T00:00")  # 过去开始 → 抽奖开放
        s, b, _ = spin(ckF)
        check("spinwin-spin-open", s == 200 and b.get("amount") in AMOUNTS, (s, b))
        s, b, _ = setctl(ckA, False, None, None, None, "2020-01-01T00:00")  # 抽奖已截止
        s, b, _ = spin(ckF)
        check("spinwin-deadline-403", s == 403 and "抽奖已截止" in b.get("error", ""), (s, b))
        s, b, _ = upload(ckG, PNG + b"\x07", ip="10.9.5.4")  # 抽奖截止不影响报名（第 7 人）
        check("spinwin-deadline-upload-open", s == 200 and b["entryCount"] == 7, (s, b))
        s, b, _ = setctl(ckA, False, None, None, "2027-06-01T00:00", "2027-01-01T00:00")
        check("spinwin-after-deadline-400", s == 400, (s, b))
        s, b, _ = setctl(ckA, False, None, None, None, None)
        check("spinwin-clear-ok", s == 200 and b.get("spinStartAt") is None
              and b.get("spinDeadline") is None, (s, b))

        # 控制③：审计日志（打标/撤销/预算/开关均记录；仅站长可见）
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        check("controls-admin-shape", b.get("controls") == {"paused": False, "startAt": None, "deadline": None,
              "spinStartAt": None, "spinDeadline": None}, b.get("controls"))
        acts = [a["action"] for a in b.get("audit", [])]
        check("audit-records", all(x in acts for x in
              ("标记返款", "撤销返款", "设置预算上限", "清除预算上限", "活动设置")), acts)
        check("audit-detail", any(a["action"] == "标记返款" and "¥" in (a.get("detail") or "")
                                  and a.get("actor") and a.get("at") for a in b["audit"]), b.get("audit"))
        check("audit-spin-window", any(a["action"] == "活动设置" and "抽奖开始" in (a.get("detail") or "")
                                       and "报名开始" in (a.get("detail") or "") for a in b["audit"]), b.get("audit"))
        s, b, _ = req("GET", "/api/lottery")
        check("audit-not-public", "audit" not in json.dumps(b) and "actor" not in json.dumps(b), b)

        # 一键清场脚本（仅在临时实例内跑，绝不触碰生产）
        shutil.copy(os.path.join(ROOT, "reset_lottery.py"), tmp)
        r = subprocess.run([sys.executable, "-X", "utf8", "reset_lottery.py", "--yes"],
                           cwd=tmp, env=env, capture_output=True, timeout=60)
        check("reset-script-ok", r.returncode == 0, r.stdout.decode(errors="replace")[-300:])
        conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
        try:
            e = conn.execute("SELECT COUNT(*) FROM lottery_entries").fetchone()[0]
            sp = conn.execute("SELECT COUNT(*) FROM lottery_spins").fetchone()[0]
            q = conn.execute("SELECT COUNT(*) FROM users WHERE alipay_qr IS NOT NULL").fetchone()[0]
            au = conn.execute("SELECT COUNT(*) FROM lottery_audit").fetchone()[0]
            mt = conn.execute("SELECT COUNT(*) FROM lottery_meta").fetchone()[0]
        finally:
            conn.close()
        check("reset-tables-empty", e == 0 and sp == 0 and q == 0 and au == 0 and mt == 0, (e, sp, q, au, mt))
        check("reset-files-archived", not os.listdir(os.path.join(tmp, "data", "uploads")))
        ok_arc = ok_snap = False
        backups = os.listdir(os.path.join(tmp, "data", "backups"))
        if len(backups) == 1:
            bdir = os.path.join(tmp, "data", "backups", backups[0])
            ok_arc = len(os.listdir(os.path.join(bdir, "uploads"))) == 7
            with open(os.path.join(bdir, "snapshot.json"), encoding="utf-8") as f:
                snap = json.load(f)
            ok_snap = len(snap["entries"]) == 7 and len(snap["spins"]) == 6
        check("reset-backup", ok_arc and ok_snap, backups)
        s, b, _ = req("GET", "/api/lottery")
        check("reset-state-zero", s == 200 and b["entryCount"] == 0
              and b["spinCount"] == 0 and b["results"] == [], b)

        # 风控⑪⑫：内容级检测 + 锁盘机制（跨帐号同码 → 锁后来者并清除多余码，保留最早报名者）
        QR_TXT = "https://qr.alipay.com/tsx-content-dup-demo"
        sH, bH, ckH = register("转盘庚%d" % stamp, "10.9.6.1")
        sI, bI, ckI = register("转盘辛%d" % stamp, "10.9.6.2")
        sJ, bJ, ckJ = register("转盘壬%d" % stamp, "10.9.6.3")
        sK, bK, ckK = register("转盘癸%d" % stamp, "10.9.6.4")
        check("contentdup-register", sH == sI == sJ == sK == 200 and all([ckH, ckI, ckJ, ckK]),
              (sH, sI, sJ, sK))
        uidH, uidI = uid_of(bH["nickname"]), uid_of(bI["nickname"])
        uidJ, uidK = uid_of(bJ["nickname"]), uid_of(bK["nickname"])
        nH = bH["nickname"]

        def txt_sha_of(uid):
            conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
            try:
                return conn.execute("SELECT alipay_txt_sha FROM users WHERE id=?", (uid,)).fetchone()[0]
            finally:
                conn.close()

        def lock_of(uid):
            conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
            try:
                return conn.execute("SELECT lottery_lock FROM users WHERE id=?", (uid,)).fetchone()[0]
            finally:
                conn.close()

        def has_file(uid):
            d = os.path.join(tmp, "data", "uploads")
            return any(f.startswith("alipay_%d." % uid) for f in os.listdir(d))

        # 非法 qrText（非字符串/超长/纯空白）一律视为未提供，不影响上传
        s, b, _ = upload(ckJ, PNG + b"\x04", ip="10.9.6.11", qr_text=123)
        check("contentdup-nonstr-ok", s == 200, (s, b))
        s, b, _ = upload(ckJ, PNG + b"\x04", ip="10.9.6.12", qr_text="x" * 513)
        check("contentdup-overlong-ok", s == 200, (s, b))
        s, b, _ = upload(ckJ, PNG + b"\x04", ip="10.9.6.13", qr_text="   ")
        check("contentdup-bad-ignored", s == 200 and txt_sha_of(uidJ) is None, (s, txt_sha_of(uidJ)))
        # H 先报名（保留）；I 字节不同但内容相同（带首尾空白 → 归一化后同 SHA）→ 锁盘拒收
        s, b, _ = upload(ckH, PNG + b"\x01", ip="10.9.6.14", qr_text=QR_TXT)
        check("contentdup-first-ok", s == 200 and b["entryCount"] == 2, (s, b))  # J 已在前面报名
        s, b, _ = upload(ckI, PNG + b"\x02\x03", ip="10.9.6.15", qr_text="  " + QR_TXT + "\n")
        check("lock-content-403", s == 403 and "锁定" in b.get("error", ""), (s, b))
        check("lock-content-cleared", lock_of(uidI) and nH in lock_of(uidI)
              and not has_file(uidI) and txt_sha_of(uidI) is None, lock_of(uidI))
        # K 与 H 字节级同图 → 同样锁盘（字节级兜底，不依赖客户端 qrText）
        s, b, _ = upload(ckK, PNG + b"\x01", ip="10.9.6.16", qr_text=None)
        check("lock-byte-403", s == 403 and "锁定" in b.get("error", ""), (s, b))
        check("lock-byte-cleared", lock_of(uidK) and not has_file(uidK), lock_of(uidK))
        # J 内容不同 → 正常报名
        s, b, _ = upload(ckJ, PNG + b"\x04", ip="10.9.6.17", qr_text="https://qr.alipay.com/other")
        check("contentdup-upload", s == 200 and b["entryCount"] == 2, (s, b))
        check("contentdup-normalize", txt_sha_of(uidH) == hashlib.sha256(QR_TXT.encode()).hexdigest()
              and txt_sha_of(uidH) != txt_sha_of(uidJ)
              and len(txt_sha_of(uidH) or "") == 64, (txt_sha_of(uidH), txt_sha_of(uidJ)))
        # 锁盘帐号：抽奖 / 换一张不同的码再传 均被拒（须站长解锁）
        s, b, _ = spin(ckI)
        check("lock-spin-403", s == 403 and "锁定" in b.get("error", ""), (s, b))
        s, b, _ = upload(ckI, PNG + b"\x09", ip="10.9.6.18", qr_text="https://qr.alipay.com/i-own")
        check("lock-upload-still-403", s == 403 and "锁定" in b.get("error", ""), (s, b))
        # me.locked 仅本人可见；公开 API 不泄漏锁定状态/原因/锁定名单
        s, b, _ = req("GET", "/api/lottery", cookie=ckI)
        s2, b2, _ = req("GET", "/api/lottery", cookie=ckH)
        check("lock-me-self", b["me"]["locked"] is True and b2["me"]["locked"] is False, (b, b2))
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        parts = {p["uid"]: p for p in b.get("participants", [])}
        locked = {u["uid"]: u for u in b.get("lockedUsers", [])}
        check("lock-admin-view", len(parts) == 2 and parts[uidH]["locked"] is None
              and parts[uidH]["dupWith"] == [] and parts[uidH]["dupText"] == []
              and set(locked) == {uidI, uidK}
              and nH in locked[uidI]["locked"] and nH in locked[uidK]["locked"], (parts, locked))
        s, b, _ = req("GET", "/api/lottery")
        check("contentdup-not-public", "dupText" not in json.dumps(b)
              and "txt_sha" not in json.dumps(b) and "qrText" not in json.dumps(b), b)
        check("lock-not-public", "locked" not in json.dumps(b)
              and "lottery_lock" not in json.dumps(b) and "lockedUsers" not in json.dumps(b), b)

        # 站长解锁（误判纠错）：鉴权 + 解锁 + 再传同码重新锁盘 + 换不同码可报名
        def unlock(cookie, target):
            return req("POST", "/api/lottery/unlock", {"uid": target}, cookie=cookie)

        s, b, _ = unlock(None, uidI)
        check("unlock-anon-401", s == 401, (s, b))
        s, b, _ = unlock(ckJ, uidI)
        check("unlock-peer-403", s == 403, (s, b))
        s, b, _ = unlock(ckA, uidH)  # H 未被锁定
        check("unlock-notlocked-400", s == 400, (s, b))
        s, b, _ = unlock(ckA, 99999)
        check("unlock-none-400", s == 400, (s, b))
        s, b, _ = unlock(ckA, uidI)
        s2, b2, _ = req("GET", "/api/lottery", cookie=ckI)
        check("unlock-ok", s == 200 and b.get("ok") and b2["me"]["locked"] is False, (s, b, b2))
        s, b, _ = upload(ckI, PNG + b"\x02\x03", ip="10.9.6.19", qr_text=QR_TXT)
        check("unlock-relock-403", s == 403 and lock_of(uidI), (s, b))
        s, b, _ = unlock(ckA, uidK)
        s2, b2, _ = upload(ckK, PNG + b"\x05", ip="10.9.6.20", qr_text="https://qr.alipay.com/k-own")
        check("unlock-rejoin", s == 200 and s2 == 200 and b2["entryCount"] == 3, (s, s2, b2))

        # 启动巡检：存量重复码（锁盘功能上线前已并存）→ 保留最早，未抽者锁+清，已抽者保留记录待核对
        sys.path.insert(0, tmp)
        import server as srv
        shaH = hashlib.sha256(PNG + b"\x01").hexdigest()
        shaJ = hashlib.sha256(PNG + b"\x04").hexdigest()
        conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
        conn.row_factory = sqlite3.Row  # _sweep_dup_codes 按列名取行（与服务端 db() 一致）
        try:
            # I 伪造存量报名：与 H 字节/内容相同但晚于 H（H 04:00 / I 05:00）
            conn.execute("UPDATE users SET alipay_at='2026-12-18T04:00:00+08:00' WHERE id=?", (uidH,))
            conn.execute("UPDATE users SET alipay_qr=?, alipay_at='2026-12-18T05:00:00+08:00',"
                         " alipay_sha=?, alipay_txt_sha=?, lottery_lock=NULL WHERE id=?",
                         ("alipay_%d.png" % uidI, shaH, txt_sha_of(uidH), uidI))
            conn.execute("INSERT OR IGNORE INTO lottery_entries (user_id,created_at) VALUES (?,?)",
                         (uidI, "2026-12-18T05:00:00+08:00"))
            with open(os.path.join(tmp, "data", "uploads", "alipay_%d.png" % uidI), "wb") as f:
                f.write(PNG + b"\x01")
            # K 伪造已抽的重复码：与 J 字节相同但晚于 J（J 04:30 / K 05:30）
            conn.execute("UPDATE users SET alipay_at='2026-12-18T04:30:00+08:00' WHERE id=?", (uidJ,))
            conn.execute("UPDATE users SET alipay_sha=?, alipay_at='2026-12-18T05:30:00+08:00' WHERE id=?",
                         (shaJ, uidK))
            conn.execute("INSERT OR IGNORE INTO lottery_spins (user_id,amount,spun_at) VALUES (?,?,?)",
                         (uidK, 5, "2026-12-18T05:40:00+08:00"))
            conn.commit()
            srv._sweep_dup_codes(conn)
            conn.commit()
            rowI = conn.execute("SELECT lottery_lock,alipay_qr FROM users WHERE id=?", (uidI,)).fetchone()
            rowH = conn.execute("SELECT lottery_lock,alipay_qr FROM users WHERE id=?", (uidH,)).fetchone()
            eI = conn.execute("SELECT 1 FROM lottery_entries WHERE user_id=?", (uidI,)).fetchone()
            rowK = conn.execute("SELECT lottery_lock,alipay_qr FROM users WHERE id=?", (uidK,)).fetchone()
            spK = conn.execute("SELECT amount FROM lottery_spins WHERE user_id=?", (uidK,)).fetchone()
            eK = conn.execute("SELECT 1 FROM lottery_entries WHERE user_id=?", (uidK,)).fetchone()
        finally:
            conn.close()
        check("sweep-keep-earliest", rowI[0] and nH in rowI[0] and rowI[1] is None and eI is None
              and not has_file(uidI) and rowH[0] is None and rowH[1] is not None,
              (tuple(rowI), tuple(rowH), eI))
        check("sweep-spun-kept", rowK[0] and rowK[1] is not None
              and spK and spK[0] == 5 and eK is not None and has_file(uidK), (tuple(rowK), spK, eK))
        s, b, _ = req("GET", "/api/lottery/admin", cookie=ckA)
        check("sweep-audit", any(a["action"] == "重复码锁盘" and a["actor"] == "系统"
                                 and "已抽·保留待核对" in (a.get("detail") or "")
                                 for a in b.get("audit", [])), b.get("audit"))
        # 撤回同步清内容指纹
        s, b, _ = req("DELETE", "/api/lottery/entry", cookie=ckJ)
        conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
        try:
            row = conn.execute("SELECT alipay_sha, alipay_txt_sha FROM users WHERE id=?",
                               (uidJ,)).fetchone()
        finally:
            conn.close()
        check("contentdup-withdraw-clear", s == 200 and row[0] is None and row[1] is None, (s, row))
        # 清场脚本同步清内容指纹列与锁盘状态
        r = subprocess.run([sys.executable, "-X", "utf8", "reset_lottery.py", "--yes"],
                           cwd=tmp, env=env, capture_output=True, timeout=60)
        conn = sqlite3.connect(os.path.join(tmp, "data", "newyear.db"))
        try:
            left = conn.execute("SELECT COUNT(*) FROM users WHERE alipay_txt_sha IS NOT NULL").fetchone()[0]
            lk = conn.execute("SELECT COUNT(*) FROM users WHERE lottery_lock IS NOT NULL").fetchone()[0]
        finally:
            conn.close()
        check("reset-txt-sha", r.returncode == 0 and left == 0, (r.returncode, left))
        check("reset-lock-clear", r.returncode == 0 and lk == 0, (r.returncode, lk))

        # 概率分布（直接调纯函数 2 万次，±2% 容差）
        sys.path.insert(0, tmp)
        import server as srv
        n = 20000
        freq = {}
        for _ in range(n):
            a = srv.pick_prize()
            freq[a] = freq.get(a, 0) + 1
        expect = {100: 0.01, 50: 0.06, 20: 0.23, 10: 0.25, 5: 0.45}
        ok = set(freq) == AMOUNTS and all(abs(freq[a] / n - p) < 0.02 for a, p in expect.items())
        check("distribution-20k", ok, {a: round(freq.get(a, 0) / n, 4) for a in expect})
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