# -*- coding: utf-8 -*-
"""用户反馈测试：在临时目录起独立实例（port 8815，全新数据库），
覆盖 提交校验/同 IP 冷却/每日上限/我的反馈隔离/站长回复·处理·删除/
公开接口零泄漏/静态标记/入口链接/内容仅存本机/reset 不清反馈。
绝不触碰生产 8804 的数据。跑完自清理。"""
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
PORT = 8815
BASE = "http://127.0.0.1:%d" % PORT
PASS = []
FAIL = []

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


def req(method, path, body=None, cookie=None, headers=None):
    r = urllib.request.Request(BASE + path, method=method)
    r.add_header("Content-Type", "application/json")
    if cookie:
        r.add_header("Cookie", cookie)
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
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


def submit(cookie, category, content, ip):
    return req("POST", "/api/feedback", {"category": category, "content": content},
               cookie=cookie, headers={"CF-Connecting-IP": ip})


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
    tmp = tempfile.mkdtemp(prefix="ny-feedback-test-")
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

        # ---- 页面与鉴权门 ----
        s, html, _ = page("/feedback")
        check("feedback-page-anon", s == 200 and all(
            m in html for m in ("fbCategory", "fbContent", "fbSubmit", "fbList", "loginHint",
                                "仅站长可见", "feedback.js")) and "__V__" not in html, s)
        s, _, h = page("/feedback/admin")
        check("admin-page-anon-302", s == 302 and h.get("Location") == "/feedback", (s, h.get("Location")))

        stamp = int(time.time()) % 100000
        nickA, nickB, nickC = "反馈站长%d" % stamp, "反馈甲%d" % stamp, "反馈乙%d" % stamp
        sA, bA, ckA = register(nickA, "10.8.0.11")
        sB, bB, ckB = register(nickB, "10.8.0.12")
        sC, bC, ckC = register(nickC, "10.8.0.13")
        check("register-3", sA == sB == sC == 200 and all([ckA, ckB, ckC]), (sA, sB, sC))
        s, _, h = page("/feedback/admin", ckB)
        check("admin-page-peer-302", s == 302 and h.get("Location") == "/feedback", s)
        s, html, _ = page("/feedback/admin", ckA)
        check("admin-page-admin", s == 200 and all(
            m in html for m in ("faGrid", "faStats", "statOpen", "faSearch", "faExport",
                                "noindex", "feedback-admin.js")) and "__V__" not in html, s)

        # ---- 提交校验（校验先于冷却：400 不烧冷却） ----
        s, b, _ = submit(None, "suggestion", "匿名反馈", "10.8.1.1")
        check("submit-anon-401", s == 401, (s, b))
        s, b, _ = submit(ckB, "hack", "内容", "10.8.1.1")
        check("submit-bad-category", s == 400, (s, b))
        s, b, _ = submit(ckB, "suggestion", "", "10.8.1.1")
        check("submit-empty", s == 400, (s, b))
        s, b, _ = submit(ckB, "suggestion", "   \n  ", "10.8.1.1")
        check("submit-whitespace", s == 400, (s, b))
        s, b, _ = submit(ckB, "suggestion", 123, "10.8.1.1")
        check("submit-non-str", s == 400, (s, b))
        s, b, _ = submit(ckB, "suggestion", "长" * 2001, "10.8.1.1")
        check("submit-overlong", s == 400, (s, b))
        markerB1 = "建议内容甲%d：希望灯墙更亮" % stamp
        s, b, _ = submit(ckB, "suggestion", markerB1, "10.8.1.1")
        check("submit-valid-b1", s == 200 and b.get("ok") and isinstance(b.get("id"), int), (s, b))
        idB1 = b.get("id")
        s, b, _ = submit(ckB, "bug", "冷却重试%d" % stamp, "10.8.1.1")
        check("submit-cooldown-429", s == 429 and "频繁" in b.get("error", ""), (s, b))
        markerB2 = "问题内容甲%d：转盘偶尔卡顿" % stamp
        s, b, _ = submit(ckB, "bug", markerB2, "10.8.1.2")
        check("submit-valid-b2", s == 200 and b.get("ok"), (s, b))
        idB2 = b.get("id")
        markerC = "其他内容乙%d\n第二行保留换行" % stamp
        s, b, _ = submit(ckC, "other", markerC, "10.8.1.3")
        check("submit-valid-c", s == 200 and b.get("ok"), (s, b))
        idC = b.get("id")

        # ---- 我的反馈（本人可见 + 隔离 + 不含 IP） ----
        s, b, _ = req("GET", "/api/feedback/mine")
        check("mine-anon-401", s == 401, s)
        s, b, _ = req("GET", "/api/feedback/mine", cookie=ckB)
        itemsB = b.get("items", [])
        check("mine-b", s == 200 and len(itemsB) == 2
              and [it["id"] for it in itemsB] == [idB2, idB1]
              and itemsB[1]["content"] == markerB1
              and all("ip" not in it for it in itemsB)
              and markerC not in json.dumps(b, ensure_ascii=False), (s, b))
        s, b, _ = req("GET", "/api/feedback/mine", cookie=ckC)
        itemsC = b.get("items", [])
        check("mine-c", s == 200 and len(itemsC) == 1
              and itemsC[0]["content"] == markerC
              and markerB1 not in json.dumps(b, ensure_ascii=False), (s, b))

        # ---- 站长台账（仅站长；含昵称/IP/统计） ----
        s, b, _ = req("GET", "/api/feedback/admin")
        check("admin-api-anon-403", s == 403, s)
        s, b, _ = req("GET", "/api/feedback/admin", cookie=ckB)
        check("admin-api-peer-403", s == 403, s)
        s, b, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        items = b.get("items", [])
        byId = {it["id"]: it for it in items}
        check("admin-api-list", s == 200 and len(items) == 3
              and b.get("stats") == {"total": 3, "open": 3, "handled": 0, "today": 3}
              and items[0]["id"] == idC
              and byId[idB1]["nickname"] == nickB and byId[idB1]["ip"] == "10.8.1.1"
              and byId[idC]["nickname"] == nickC, (s, b))

        # ---- 标记已处理 / 恢复（可反复纠错） ----
        s, b, _ = req("POST", "/api/feedback/handle", {"id": idB1, "status": "handled"})
        check("handle-anon-401", s == 401, s)
        s, b, _ = req("POST", "/api/feedback/handle", {"id": idB1, "status": "handled"}, cookie=ckB)
        check("handle-peer-403", s == 403, s)
        s, b, _ = req("POST", "/api/feedback/handle", {"id": idB1, "status": "done"}, cookie=ckA)
        check("handle-bad-status", s == 400, (s, b))
        s, b, _ = req("POST", "/api/feedback/handle", {"id": 99999, "status": "handled"}, cookie=ckA)
        check("handle-missing-404", s == 404, (s, b))
        s, b, _ = req("POST", "/api/feedback/handle", {"id": "abc", "status": "handled"}, cookie=ckA)
        check("handle-bad-id", s == 400, (s, b))
        s, b, _ = req("POST", "/api/feedback/handle", {"id": idB1, "status": "handled"}, cookie=ckA)
        s2, b2, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        check("handle-done", s == 200 and b.get("status") == "handled"
              and b2["stats"]["open"] == 2 and b2["stats"]["handled"] == 1, (s, b, b2.get("stats")))
        s, b, _ = req("GET", "/api/feedback/mine", cookie=ckB)
        check("mine-shows-handled", s == 200
              and next(it for it in b["items"] if it["id"] == idB1)["status"] == "handled", (s, b))
        s, b, _ = req("POST", "/api/feedback/handle", {"id": idB1, "status": "open"}, cookie=ckA)
        s2, b2, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        check("handle-revert", s == 200 and b2["stats"]["open"] == 3 and b2["stats"]["handled"] == 0,
              (s, b2.get("stats")))

        # ---- 站长回复（自动已处理；用户可见；可覆盖） ----
        reply1 = "收到，已修复%d" % stamp
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": reply1})
        check("reply-anon-401", s == 401, s)
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": reply1}, cookie=ckB)
        check("reply-peer-403", s == 403, s)
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": "  "}, cookie=ckA)
        check("reply-empty", s == 400, (s, b))
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": "复" * 1001}, cookie=ckA)
        check("reply-overlong", s == 400, (s, b))
        s, b, _ = req("POST", "/api/feedback/reply", {"id": 99999, "reply": reply1}, cookie=ckA)
        check("reply-missing-404", s == 404, (s, b))
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": reply1}, cookie=ckA)
        s2, b2, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        check("reply-ok-auto-handled", s == 200 and b.get("repliedAt")
              and b2["stats"]["handled"] == 1 and b2["stats"]["open"] == 2, (s, b, b2.get("stats")))
        s, b, _ = req("GET", "/api/feedback/mine", cookie=ckB)
        itB2 = next(it for it in b["items"] if it["id"] == idB2)
        check("mine-shows-reply", s == 200 and itB2["reply"] == reply1
              and itB2["status"] == "handled" and itB2["repliedAt"], (s, itB2))
        s, b, _ = req("GET", "/api/feedback/mine", cookie=ckC)
        check("mine-reply-isolation", s == 200 and b["items"][0]["reply"] is None, (s, b))
        reply2 = "补充回复%d" % stamp
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idB2, "reply": reply2}, cookie=ckA)
        s2, b2, _ = req("GET", "/api/feedback/mine", cookie=ckB)
        check("reply-overwrite", s == 200
              and next(it for it in b2["items"] if it["id"] == idB2)["reply"] == reply2, (s, b))

        # ---- 站长删除（确认门在前端；后端 404/403） ----
        s, b, _ = req("POST", "/api/feedback/delete", {"id": idC})
        check("delete-anon-401", s == 401, s)
        s, b, _ = req("POST", "/api/feedback/delete", {"id": idC}, cookie=ckB)
        check("delete-peer-403", s == 403, s)
        s, b, _ = req("POST", "/api/feedback/delete", {"id": 99999}, cookie=ckA)
        check("delete-missing-404", s == 404, (s, b))
        s, b, _ = req("POST", "/api/feedback/delete", {"id": idC}, cookie=ckA)
        s2, b2, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        s3, b3, _ = req("GET", "/api/feedback/mine", cookie=ckC)
        check("delete-ok", s == 200 and b2["stats"]["total"] == 2 and b3["items"] == [],
              (s, b2.get("stats"), b3))
        s, b, _ = req("POST", "/api/feedback/reply", {"id": idC, "reply": "已删"}, cookie=ckA)
        check("reply-deleted-404", s == 404, (s, b))

        # ---- 每日上限（每帐号 10 条；不同 IP 绕开冷却） ----
        oks = []
        for i in range(1, 9):
            s, b, _ = submit(ckB, "other", "灌水%d-%d" % (stamp, i), "10.8.3.%d" % i)
            oks.append(s)
        check("daily-8-ok", oks == [200] * 8, oks)
        s, b, _ = submit(ckB, "other", "第十一条%d" % stamp, "10.8.3.9")
        check("daily-cap-429", s == 429 and "上限" in b.get("error", ""), (s, b))
        s, b, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        check("stats-10", s == 200 and b["stats"]["total"] == 10, (s, b.get("stats")))

        # ---- 公开接口零泄漏（反馈内容绝不进公开 API / 首页） ----
        s, b, _ = req("GET", "/api/lottery")
        dump = json.dumps(b, ensure_ascii=False)
        check("not-public-api", s == 200 and markerB1 not in dump and markerB2 not in dump
              and markerC not in dump and "feedback" not in dump, s)
        s, html, _ = page("/")
        check("not-public-html", s == 200 and markerB1 not in html and markerB2 not in html
              and markerC not in html, s)

        # ---- 静态标记（用户页 JS / 管理台 JS / CSS / 四页入口） ----
        def static_text(name):
            with open(os.path.join(tmp, "static", name), encoding="utf-8") as f:
                return f.read()

        js = static_text("feedback.js")
        check("js-user-markers", all(m in js for m in (
            "fbSubmit", "renderMine", "/api/feedback/mine", "fbCounter", "adminBox")))
        jsa = static_text("feedback-admin.js")
        check("js-admin-markers", all(m in jsa for m in (
            "/api/feedback/handle", "/api/feedback/reply", "/api/feedback/delete",
            "renderGrid", "csvCell", "faExport", "30000", "faGrid")))
        css = static_text("style.css")
        check("css-markers", all(m in css for m in (
            ".fb-item", ".fb-reply", ".fa-actions", ".fa-reply-box[hidden]")))
        check("entry-links", all('href="/feedback"' in static_text(n) for n in (
            "my-trees.html", "index.html", "auth.html", "lottery.html")))

        # ---- 内容仅存本机数据库 + reset 清抽奖但不清反馈 ----
        db_path = os.path.join(tmp, "data", "newyear.db")
        conn = sqlite3.connect(db_path)
        try:
            n = conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0]
            ip_ok = conn.execute("SELECT ip FROM feedback WHERE id=?", (idB1,)).fetchone()[0]
        finally:
            conn.close()
        check("stored-local", n == 10 and ip_ok == "10.8.1.1", (n, ip_ok))
        data_url = "data:image/png;base64," + base64.b64encode(PNG).decode()
        s, b, _ = req("POST", "/api/lottery/upload", {"image": data_url}, cookie=ckB,
                      headers={"CF-Connecting-IP": "10.8.2.1"})
        check("lottery-upload-for-reset", s == 200, (s, b))
        shutil.copy(os.path.join(ROOT, "reset_lottery.py"), tmp)
        r = subprocess.run([sys.executable, "-X", "utf8", "reset_lottery.py", "--yes"],
                           cwd=tmp, capture_output=True, timeout=60)
        check("reset-ok", r.returncode == 0, r.stdout.decode(errors="replace")[-300:])
        conn = sqlite3.connect(db_path)
        try:
            n = conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0]
            e = conn.execute("SELECT COUNT(*) FROM lottery_entries").fetchone()[0]
        finally:
            conn.close()
        check("reset-keeps-feedback", n == 10 and e == 0, (n, e))
        s, b, _ = req("GET", "/api/feedback/admin", cookie=ckA)
        check("reset-api-intact", s == 200 and b["stats"]["total"] == 10, (s, b.get("stats")))
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)

    print("\n%d PASS / %d FAIL" % (len(PASS), len(FAIL)))
    if FAIL:
        print("失败项：" + ", ".join(FAIL))
        sys.exit(1)


if __name__ == "__main__":
    main()