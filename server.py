# -*- coding: utf-8 -*-
"""新年祝福 — 新年灯墙祝福站（标准库实现，零第三方依赖）
仿圣诞树祝福站玩法：创建灯墙→好友免登入挂祝福→留言封存至 2027 跨年零点一起拆开。
port 8804，仅绑 127.0.0.1，外网经 Cloudflare 命名隧道 newyear.zzurvanaes.info。
API 形状与圣诞树站保持一致（/api/tree/、treeId），便于测试与前端逻辑复用；
面向用户的文案统一为「灯墙」。
"""
import hashlib
import hmac
import base64
import gzip
import json
import os
import random
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from html import escape as html_escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
DATA = os.path.join(BASE, "data")
LOGS = os.path.join(BASE, "logs")
DB_PATH = os.path.join(DATA, "newyear.db")
PORT = 8804
BJT = timezone(timedelta(hours=8))
REVEAL_AT = datetime(2027, 1, 1, 0, 0, 0, tzinfo=BJT)  # 2027 跨年零点 北京时间

_db_lock = threading.Lock()
STYLES = {"lantern", "redpacket", "firework", "koi", "sparkle"}  # 🏮🧧🎆🐟✨
MAX_ORNAMENTS = 300          # 每面灯墙挂饰上限
POST_COOLDOWN = 3.0          # 同 IP 提交间隔（秒）
_last_post = {}              # ip -> monotonic
_last_create = {}            # ip -> monotonic
CREATE_COOLDOWN = 10.0       # 同 IP 建灯墙间隔（秒）
ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # 去掉易混淆的 I/O/0/1
ADMIN_TTL = 7200             # 管理会话 2 小时
ADMIN_MAX_FAILS = 8          # 同 IP 连错 8 次锁 15 分钟
ADMIN_LOCK_SECS = 900
_admin_fails = {}            # ip -> [count, window_start]
ADMIN_SECRET = None          # main() 初始化，持久化于 data/admin-secret.key
SESSION_TTL = 7 * 86400      # 账号会话 7 天
SESSION_COOKIE = "newyear_session"
_auth_fails = {}             # 登入爆破计数（与管理密钥分开）
_last_register = {}          # ip -> monotonic
REGISTER_COOLDOWN = 10.0
ASSET_VER = None             # main() 按静态文件指纹计算，HTML 注入 ?v= 实现长缓存
LOG_KEEP_DAYS = 30

# 跨年抽奖：注册用户上传支付宝「收款码」即报名，码图只落盘本机 data/uploads，
# 仅站长（is_admin）可见；开奖用系统级随机源，一次定榜不可重抽。
UPLOADS = os.path.join(DATA, "uploads")
UPLOAD_MAX = 2 * 1024 * 1024        # 解码后图片上限 2MB
UPLOAD_BODY_MAX = 3 * 1024 * 1024   # base64 JSON 请求体上限 3MB
UPLOAD_COOLDOWN = 10.0
_last_upload = {}                   # ip -> monotonic
LOTTERY_PRIZES = ((100, 0.01), (50, 0.06), (20, 0.23), (10, 0.25), (5, 0.45))  # 金额→概率，和为 1

# 用户反馈：登入用户提交建议/问题，内容回传仅存本机数据库（feedback 表），
# 仅站长（is_admin）会话可见，绝不出现在任何公开 API；站长可回复，用户在本人反馈页看到。
FEEDBACK_COOLDOWN = 30.0     # 同 IP 提交间隔（秒）
FEEDBACK_DAILY_MAX = 10      # 每帐号每日提交上限
FEEDBACK_MAX = 2000          # 反馈内容字数上限
FEEDBACK_REPLY_MAX = 1000    # 站长回复字数上限
FEEDBACK_CATEGORIES = {"suggestion": "💡 建议", "bug": "🐞 问题", "other": "💬 其他"}
_last_feedback = {}          # ip -> monotonic

# 控制字符与双向覆盖字符（防昵称/留言视觉欺骗）；留言保留换行
_BAD_CHARS = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]")


def clean_text(s, keep_newline=False):
    s = _BAD_CHARS.sub("", s)
    if not keep_newline:
        s = s.replace("\n", " ").replace("\r", " ").replace("\t", " ")
    return s.strip()


def compute_asset_ver():
    h = hashlib.md5()
    for name in sorted(os.listdir(STATIC)):
        p = os.path.join(STATIC, name)
        if os.path.isfile(p):
            st = os.stat(p)
            h.update(("%s|%d|%d" % (name, st.st_size, st.st_mtime_ns)).encode())
    return h.hexdigest()[:12]


def prune_rate_tables():
    """限流/锁定表定期清理，防长期运行内存增长。"""
    while True:
        time.sleep(600)
        now = time.monotonic()
        for table, ttl in ((_last_post, POST_COOLDOWN * 4),
                           (_last_create, CREATE_COOLDOWN * 4),
                           (_last_register, REGISTER_COOLDOWN * 4),
                           (_last_upload, UPLOAD_COOLDOWN * 4),
                           (_last_feedback, FEEDBACK_COOLDOWN * 4)):
            for ip in [k for k, v in table.items() if now - v > ttl]:
                table.pop(ip, None)
        wt = time.time()
        for table in (_admin_fails, _auth_fails):
            for ip in [k for k, v in table.items() if wt - v[1] > ADMIN_LOCK_SECS * 2]:
                table.pop(ip, None)


def prune_old_logs():
    cutoff = time.time() - LOG_KEEP_DAYS * 86400
    try:
        for name in os.listdir(LOGS):
            p = os.path.join(LOGS, name)
            if name.startswith("access-") and os.path.getmtime(p) < cutoff:
                os.remove(p)
    except OSError:
        pass


def load_admin_secret():
    path = os.path.join(DATA, "admin-secret.key")
    if not os.path.isfile(path):
        with open(path, "w", encoding="ascii") as f:
            f.write(secrets.token_hex(32))
    with open(path, encoding="ascii") as f:
        return f.read().strip()


def make_admin_token(tree_id):
    exp = int(time.time()) + ADMIN_TTL
    sig = hmac.new(ADMIN_SECRET.encode(), ("%s|%d" % (tree_id, exp)).encode(), hashlib.sha256).hexdigest()
    return "%d.%s" % (exp, sig)


def make_session(uid):
    with _db_lock, db() as conn:
        row = conn.execute("SELECT token_epoch FROM users WHERE id=?", (uid,)).fetchone()
    epoch = row["token_epoch"] if row else 0
    exp = int(time.time()) + SESSION_TTL
    sig = hmac.new(ADMIN_SECRET.encode(), ("u|%d|%d|%d" % (uid, exp, epoch)).encode(), hashlib.sha256).hexdigest()
    return "%d.%d.%s" % (uid, exp, sig)


def check_session(value):
    try:
        uid_s, exp_s, sig = value.split(".", 2)
        uid, exp = int(uid_s), int(exp_s)
    except (ValueError, AttributeError):
        return None
    if exp < time.time():
        return None
    with _db_lock, db() as conn:
        row = conn.execute("SELECT token_epoch FROM users WHERE id=?", (uid,)).fetchone()
    if not row:
        return None
    expect = hmac.new(ADMIN_SECRET.encode(), ("u|%d|%d|%d" % (uid, exp, row["token_epoch"])).encode(), hashlib.sha256).hexdigest()
    return uid if hmac.compare_digest(expect, sig) else None


def register_user(nickname, password):
    with _db_lock, db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE nickname=?", (nickname,)).fetchone():
            return None, "该昵称已被注册，换一个或直接登入", 409
        now = datetime.now(BJT).isoformat()
        cur = conn.execute(
            "INSERT INTO users (nickname,pass_hash,created_at) VALUES (?,?,?)",
            (nickname, hash_key(password), now),
        )
        uid = cur.lastrowid
        # 全站尚无站长时，首个注册者即站长（与 init_db 的存量库种子互补）
        if not conn.execute("SELECT 1 FROM users WHERE is_admin=1").fetchone():
            conn.execute("UPDATE users SET is_admin=1 WHERE id=?", (uid,))
    return {"uid": uid, "nickname": nickname}, None, 200


def login_user(nickname, password, ip):
    rec = _auth_fails.get(ip)
    now = time.time()
    if rec and rec[0] >= ADMIN_MAX_FAILS:
        if now - rec[1] < ADMIN_LOCK_SECS:
            return None, "尝试次数过多，请 15 分钟后再试", 429
        _auth_fails.pop(ip, None)
    with _db_lock, db() as conn:
        u = conn.execute("SELECT * FROM users WHERE nickname=?", (nickname,)).fetchone()
    if not u or not verify_key(u["pass_hash"], password):
        rec = _auth_fails.setdefault(ip, [0, now])
        if now - rec[1] > ADMIN_LOCK_SECS:
            rec[:] = [0, now]
        rec[0] += 1
        time.sleep(0.4)  # 失败响应延迟，抬高爆破成本
        return None, "昵称或密码不正确", 401
    _auth_fails.pop(ip, None)
    return {"uid": u["id"], "nickname": u["nickname"]}, None, 200


def change_password(uid, old, new, ip):
    """改密：验旧密码；成功后 token_epoch+1，全部旧会话立即失效。"""
    if not 8 <= len(new) <= 64:
        return None, "新密码需为 8–64 位", 400
    rec = _auth_fails.get(ip)
    now = time.time()
    if rec and rec[0] >= ADMIN_MAX_FAILS:
        if now - rec[1] < ADMIN_LOCK_SECS:
            return None, "尝试次数过多，请 15 分钟后再试", 429
        _auth_fails.pop(ip, None)
    with _db_lock, db() as conn:
        u = conn.execute("SELECT pass_hash FROM users WHERE id=?", (uid,)).fetchone()
        if not u:
            return None, "账号不存在", 401
        if not verify_key(u["pass_hash"], old):
            rec = _auth_fails.setdefault(ip, [0, now])
            if now - rec[1] > ADMIN_LOCK_SECS:
                rec[:] = [0, now]
            rec[0] += 1
            time.sleep(0.4)
            return None, "旧密码不正确", 401
        conn.execute(
            "UPDATE users SET pass_hash=?, token_epoch=token_epoch+1 WHERE id=?",
            (hash_key(new), uid),
        )
    _auth_fails.pop(ip, None)
    return {"ok": True}, None, 200


def user_trees(uid):
    """账号名下全部灯墙（新建在前），附挂饰数。每账号可建多面。"""
    with _db_lock, db() as conn:
        rows = conn.execute(
            "SELECT t.id,t.owner_name,t.created_at,"
            " (SELECT COUNT(*) FROM ornaments o WHERE o.tree_id=t.id) AS cnt"
            " FROM trees t WHERE t.user_id=? ORDER BY t.rowid DESC",
            (uid,),
        ).fetchall()
    return [
        {"treeId": r["id"], "ownerName": r["owner_name"],
         "ornamentCount": r["cnt"], "createdAt": r["created_at"]}
        for r in rows
    ]


def check_admin_token(tree_id, token):
    try:
        exp_s, sig = token.split(".", 1)
        exp = int(exp_s)
    except (ValueError, AttributeError):
        return False
    if exp < time.time():
        return False
    expect = hmac.new(ADMIN_SECRET.encode(), ("%s|%d" % (tree_id, exp)).encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expect, sig)


def hash_key(key, salt=None):
    salt = salt or secrets.token_hex(8)
    dk = hashlib.pbkdf2_hmac("sha256", key.encode("utf-8"), bytes.fromhex(salt), 100_000)
    return salt + "$" + dk.hex()


def verify_key(stored, key):
    if not stored:
        return False
    salt, _ = stored.split("$", 1)
    return secrets.compare_digest(stored, hash_key(key, salt))


def create_tree(owner_name, user_id=None):
    key = secrets.token_hex(8)  # 16 位十六进制管理密钥，仅在创建响应中出现一次
    with _db_lock, db() as conn:
        for _ in range(20):
            tree_id = "".join(random.choices(ID_ALPHABET, k=8))
            if not conn.execute("SELECT 1 FROM trees WHERE id=?", (tree_id,)).fetchone():
                break
        else:
            return None, "灯墙号生成失败，请重试"
        now = datetime.now(BJT).isoformat()
        conn.execute(
            "INSERT INTO trees (id,owner_name,owner_key_hash,created_at,reveal_at,user_id)"
            " VALUES (?,?,?,?,?,?)",
            (tree_id, owner_name, hash_key(key), now, REVEAL_AT.isoformat(), user_id),
        )
    return {"treeId": tree_id, "ownerKey": key, "revealAt": REVEAL_AT.isoformat()}, None


MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
}


@contextmanager
def db():
    # 连接必须关闭：sqlite3.Connection 的 with 只提交/回滚不 close，
    # 泄漏连接累积后 WAL 锁争用导致请求挂起（圣诞树站踩过的坑）。
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init_db():
    os.makedirs(DATA, exist_ok=True)
    with _db_lock, db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS trees (
                id TEXT PRIMARY KEY,
                owner_name TEXT NOT NULL,
                owner_key_hash TEXT,
                created_at TEXT NOT NULL,
                reveal_at TEXT NOT NULL,
                user_id INTEGER REFERENCES users(id)
            );
            CREATE TABLE IF NOT EXISTS ornaments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tree_id TEXT NOT NULL REFERENCES trees(id),
                nickname TEXT NOT NULL,
                message TEXT NOT NULL,
                style TEXT NOT NULL,
                pos_x REAL NOT NULL,
                pos_y REAL NOT NULL,
                created_at TEXT NOT NULL,
                opened_at TEXT
            );
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nickname TEXT NOT NULL UNIQUE,
                pass_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                token_epoch INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_ornaments_tree ON ornaments(tree_id);
            CREATE TABLE IF NOT EXISTS lottery_entries (
                user_id INTEGER PRIMARY KEY REFERENCES users(id),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS lottery_spins (
                user_id INTEGER PRIMARY KEY REFERENCES users(id),
                amount INTEGER NOT NULL,
                spun_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS feedback (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id),
                category TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL,
                ip TEXT,
                status TEXT NOT NULL DEFAULT 'open',
                reply TEXT,
                replied_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback(user_id);
            """
        )
        # 旧库迁移：users 补收款码/站长列
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)")}
        for col, ddl in (("alipay_qr", "TEXT"), ("alipay_at", "TEXT"),
                         ("is_admin", "INTEGER NOT NULL DEFAULT 0")):
            if col not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN %s %s" % (col, ddl))
        # 旧库迁移：users 补收款码指纹列（重复码检测），存量码图读盘回填
        if "alipay_sha" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN alipay_sha TEXT")
            for r in conn.execute("SELECT id,alipay_qr FROM users WHERE alipay_qr IS NOT NULL").fetchall():
                try:
                    with open(os.path.join(UPLOADS, os.path.basename(r["alipay_qr"])), "rb") as f:
                        sha = hashlib.sha256(f.read()).hexdigest()
                    conn.execute("UPDATE users SET alipay_sha=? WHERE id=?", (sha, r["id"]))
                except OSError:
                    pass
        # 旧库迁移：users 补收款码内容指纹列（同码不同图检测：重截图/重压缩/改尺寸后字节 SHA 不同，
        # 但 QR 解码内容相同；内容由上传端浏览器 jsQR 解码提供，服务端归一化后哈希）
        if "alipay_txt_sha" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN alipay_txt_sha TEXT")
        # 旧库迁移：users 补抽奖锁列（重复收款码 → 锁盘，NULL=正常；存锁定原因文本）
        if "lottery_lock" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN lottery_lock TEXT")
        # 站长设置（预算上限/活动开关/截止时间等）
        conn.execute("CREATE TABLE IF NOT EXISTS lottery_meta (k TEXT PRIMARY KEY, v TEXT)")
        # 站长操作审计（打标/撤销/预算/开关，仅站长可见）
        conn.execute(
            "CREATE TABLE IF NOT EXISTS lottery_audit ("
            "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,"
            " actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT)"
        )
        # 旧库迁移：lottery_spins 补返款标记列（NULL=待返款）
        spin_cols = {r["name"] for r in conn.execute("PRAGMA table_info(lottery_spins)")}
        if "paid_at" not in spin_cols:
            conn.execute("ALTER TABLE lottery_spins ADD COLUMN paid_at TEXT")
        # 首个注册帐号 = 站长（仅在尚无站长时种子一次）
        conn.execute(
            "UPDATE users SET is_admin=1 WHERE id=(SELECT MIN(id) FROM users)"
            " AND NOT EXISTS (SELECT 1 FROM users WHERE is_admin=1)"
        )
        # 旧「站长开奖」表退役（转盘版改用 lottery_spins）；仅空表才清理，有数据则保留
        if conn.execute("SELECT name FROM sqlite_master WHERE name='lottery_winners'").fetchone():
            if not conn.execute("SELECT 1 FROM lottery_winners LIMIT 1").fetchone():
                conn.execute("DROP TABLE lottery_winners")
        # 风控⑫：启动巡检存量重复收款码——保留最早报名者，锁定其余帐号并清除多余码图
        _sweep_dup_codes(conn)


def get_tree_public(tree_id):
    """公开数据：绝不包含留言正文（封存机制在服务端强制）。"""
    with _db_lock, db() as conn:
        tree = conn.execute("SELECT * FROM trees WHERE id=?", (tree_id,)).fetchone()
        if not tree:
            return None
        rows = conn.execute(
            "SELECT id,nickname,style,pos_x,pos_y,opened_at FROM ornaments"
            " WHERE tree_id=? ORDER BY id",
            (tree_id,),
        ).fetchall()
    return {
        "treeId": tree["id"],
        "ownerName": tree["owner_name"],
        "revealAt": tree["reveal_at"],
        "serverNow": datetime.now(BJT).isoformat(),
        "revealed": datetime.now(BJT) >= datetime.fromisoformat(tree["reveal_at"]),
        "ornaments": [
            {
                "id": r["id"],
                "nickname": r["nickname"],
                "style": r["style"],
                "x": r["pos_x"],
                "y": r["pos_y"],
                "opened": r["opened_at"] is not None,
            }
            for r in rows
        ],
    }


def pick_position(conn, tree_id):
    """灯墙为矩形幕布：在墙面范围内随机取点，尽量避开已有挂饰（百分比坐标）。"""
    rows = conn.execute(
        "SELECT pos_x,pos_y FROM ornaments WHERE tree_id=?", (tree_id,)
    ).fetchall()
    best, best_score = (50.0, 55.0), -1.0
    for _ in range(60):
        x = random.uniform(8, 92)
        y = random.uniform(20, 88)
        score = min(
            ((x - r["pos_x"]) ** 2 + ((y - r["pos_y"]) * 1.4) ** 2 for r in rows),
            default=1e9,
        )
        if score > best_score:
            best, best_score = (x, y), score
        if score > 90:
            break
    return round(best[0], 1), round(best[1], 1)


def add_ornament(tree_id, nickname, message, style):
    with _db_lock, db() as conn:
        if not conn.execute("SELECT 1 FROM trees WHERE id=?", (tree_id,)).fetchone():
            return None, "灯墙号不存在"
        count = conn.execute(
            "SELECT COUNT(*) c FROM ornaments WHERE tree_id=?", (tree_id,)
        ).fetchone()["c"]
        if count >= MAX_ORNAMENTS:
            return None, "这面灯墙已经挂满啦（%d 个上限）" % MAX_ORNAMENTS
        x, y = pick_position(conn, tree_id)
        now = datetime.now(BJT).isoformat()
        cur = conn.execute(
            "INSERT INTO ornaments (tree_id,nickname,message,style,pos_x,pos_y,created_at)"
            " VALUES (?,?,?,?,?,?,?)",
            (tree_id, nickname, message, style, x, y, now),
        )
        return {
            "id": cur.lastrowid, "nickname": nickname, "style": style,
            "x": x, "y": y, "opened": False,
        }, None


def open_message(tree_id, ornament_id):
    """时间锁在服务端强制：reveal_at 之前任何人（含主人）都拿不到正文。"""
    with _db_lock, db() as conn:
        tree = conn.execute("SELECT * FROM trees WHERE id=?", (tree_id,)).fetchone()
        if not tree:
            return None, "灯墙号不存在", 404
        row = conn.execute(
            "SELECT * FROM ornaments WHERE id=? AND tree_id=?", (ornament_id, tree_id)
        ).fetchone()
        if not row:
            return None, "挂饰不存在", 404
        now = datetime.now(BJT)
        if now < datetime.fromisoformat(tree["reveal_at"]):
            return None, "留言封存中，2027 跨年零点才能拆开", 403
        opened_at = row["opened_at"]
        if opened_at is None:
            opened_at = now.isoformat()
            conn.execute("UPDATE ornaments SET opened_at=? WHERE id=?", (opened_at, row["id"]))
        return {
            "id": row["id"],
            "nickname": row["nickname"],
            "message": row["message"],
            "style": row["style"],
            "createdAt": row["created_at"],
            "openedAt": opened_at,
        }, None, 200


def admin_login(tree_id, key, ip):
    rec = _admin_fails.get(ip)
    now = time.time()
    if rec and rec[0] >= ADMIN_MAX_FAILS:
        if now - rec[1] < ADMIN_LOCK_SECS:
            return None, "尝试次数过多，请 15 分钟后再试", 429
        _admin_fails.pop(ip, None)
    with _db_lock, db() as conn:
        tree = conn.execute("SELECT * FROM trees WHERE id=?", (tree_id,)).fetchone()
    if not tree:
        return None, "灯墙号不存在", 404
    if not verify_key(tree["owner_key_hash"], key):
        rec = _admin_fails.setdefault(ip, [0, now])
        if now - rec[1] > ADMIN_LOCK_SECS:
            rec[:] = [0, now]
        rec[0] += 1
        time.sleep(0.4)  # 失败响应延迟，抬高爆破成本
        return None, "管理密钥不正确", 401
    _admin_fails.pop(ip, None)
    return {"token": make_admin_token(tree_id), "expiresIn": ADMIN_TTL}, None, 200


def admin_messages(tree_id):
    with _db_lock, db() as conn:
        tree = conn.execute("SELECT * FROM trees WHERE id=?", (tree_id,)).fetchone()
        if not tree:
            return None, "灯墙号不存在", 404
        revealed = datetime.now(BJT) >= datetime.fromisoformat(tree["reveal_at"])
        rows = conn.execute(
            "SELECT * FROM ornaments WHERE tree_id=? ORDER BY id", (tree_id,)
        ).fetchall()
    return {
        "revealed": revealed,
        "ornaments": [
            {
                "id": r["id"], "nickname": r["nickname"], "style": r["style"],
                "message": r["message"] if revealed else None,
                "opened": r["opened_at"] is not None, "createdAt": r["created_at"],
            }
            for r in rows
        ],
    }, None, 200


def admin_open_all(tree_id):
    with _db_lock, db() as conn:
        tree = conn.execute("SELECT * FROM trees WHERE id=?", (tree_id,)).fetchone()
        if not tree:
            return None, "灯墙号不存在", 404
        if datetime.now(BJT) < datetime.fromisoformat(tree["reveal_at"]):
            return None, "留言仍在封存期，2027 跨年零点后才能拆开（主人也不例外）", 403
        now = datetime.now(BJT).isoformat()
        cur = conn.execute(
            "UPDATE ornaments SET opened_at=? WHERE tree_id=? AND opened_at IS NULL",
            (now, tree_id),
        )
    return {"openedCount": cur.rowcount}, None, 200


def admin_rename(tree_id, owner_name):
    with _db_lock, db() as conn:
        cur = conn.execute("UPDATE trees SET owner_name=? WHERE id=?", (owner_name, tree_id))
    if cur.rowcount == 0:
        return None, "灯墙号不存在", 404
    return {"ok": True, "ownerName": owner_name}, None, 200


def delete_tree(tree_id):
    """主人删整面灯墙：级联删全部挂饰，不可恢复（前端须输灯墙号双重确认）。"""
    with _db_lock, db() as conn:
        cur = conn.execute("DELETE FROM trees WHERE id=?", (tree_id,))
        if cur.rowcount == 0:
            return None, "灯墙号不存在", 404
        conn.execute("DELETE FROM ornaments WHERE tree_id=?", (tree_id,))
    return {"ok": True}, None, 200


def admin_delete(tree_id, ornament_id):
    with _db_lock, db() as conn:
        cur = conn.execute(
            "DELETE FROM ornaments WHERE id=? AND tree_id=?", (ornament_id, tree_id)
        )
    if cur.rowcount == 0:
        return None, "挂饰不存在", 404
    return {"ok": True}, None, 200


# ---------- 跨年抽奖 ----------

def sniff_image(b):
    """按文件头识别图片类型（拒绝 SVG 等可执行内容）；不信任扩展名与 dataURL 声明。"""
    if b.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if b.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if b.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return ".webp"
    return None


def _is_site_admin(conn, uid):
    if uid is None:
        return False
    row = conn.execute("SELECT is_admin FROM users WHERE id=?", (uid,)).fetchone()
    return bool(row and row["is_admin"])


def pick_prize():
    """加权随机金额：系统级随机源，概率见 LOTTERY_PRIZES（纯函数，便于分布测试）。"""
    r = secrets.SystemRandom().random()
    acc = 0.0
    for amount, p in LOTTERY_PRIZES:
        acc += p
        if r < acc:
            return amount
    return LOTTERY_PRIZES[-1][0]


def _lottery_controls(conn):
    """活动开关 + 报名/抽奖双窗口（lottery_meta）；返回 (controls dict, 报名拦截原因|None, 抽奖拦截原因|None)。
    start_at/deadline 只管报名；spin_start_at/spin_deadline 只管抽奖；paused 全局暂停。"""
    meta = {r["k"]: r["v"] for r in conn.execute(
        "SELECT k,v FROM lottery_meta WHERE k IN ('paused','deadline','start_at','spin_start_at','spin_deadline')")}
    ctrl = {"paused": meta.get("paused") == "1",
            "startAt": meta.get("start_at"), "deadline": meta.get("deadline"),
            "spinStartAt": meta.get("spin_start_at"), "spinDeadline": meta.get("spin_deadline")}
    now = datetime.now(BJT)
    signup = None
    if ctrl["paused"]:
        signup = "活动已暂停，请稍后再来"
    elif ctrl["startAt"] and now < datetime.fromisoformat(ctrl["startAt"]):
        signup = "报名尚未开始，敬请期待"
    elif ctrl["deadline"] and now >= datetime.fromisoformat(ctrl["deadline"]):
        signup = "报名已截止"
    spin = None
    if ctrl["paused"]:
        spin = "活动已暂停，请稍后再来"
    elif ctrl["spinStartAt"] and now < datetime.fromisoformat(ctrl["spinStartAt"]):
        spin = "抽奖尚未开始，敬请期待"
    elif ctrl["spinDeadline"] and now >= datetime.fromisoformat(ctrl["spinDeadline"]):
        spin = "抽奖已截止"
    return ctrl, signup, spin


def _audit(conn, uid, action, detail=""):
    """站长操作记入审计表（时间+操作人+动作+详情）；uid=None 记为「系统」。"""
    row = conn.execute("SELECT nickname FROM users WHERE id=?", (uid,)).fetchone() if uid is not None else None
    actor = row["nickname"] if row else ("系统" if uid is None else str(uid))
    conn.execute(
        "INSERT INTO lottery_audit (at,actor,action,detail) VALUES (?,?,?,?)",
        (datetime.now(BJT).isoformat(timespec="seconds"), actor, action, detail),
    )


def _sweep_dup_codes(conn):
    """风控⑫启动巡检：存量重复收款码（字节级或内容级）保留最早报名者，
    其余帐号锁盘并清除多余码图/报名；已抽奖的重复者保留记录（奖金已定格）仅锁盘待站长人工核对。
    用并查集把字节相同/内容相同的帐号连通成组，每组只留 alipay_at 最早（同刻取 id 小）的一位。"""
    rows = conn.execute(
        "SELECT id,nickname,alipay_qr,alipay_at,alipay_sha,alipay_txt_sha FROM users WHERE alipay_qr IS NOT NULL"
    ).fetchall()
    if len(rows) < 2:
        return
    parent = {r["id"]: r["id"] for r in rows}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    by_sha, by_txt = {}, {}
    for r in rows:
        if r["alipay_sha"]:
            if r["alipay_sha"] in by_sha:
                union(r["id"], by_sha[r["alipay_sha"]])
            else:
                by_sha[r["alipay_sha"]] = r["id"]
        if r["alipay_txt_sha"]:
            if r["alipay_txt_sha"] in by_txt:
                union(r["id"], by_txt[r["alipay_txt_sha"]])
            else:
                by_txt[r["alipay_txt_sha"]] = r["id"]
    groups = {}
    for r in rows:
        groups.setdefault(find(r["id"]), []).append(r)
    now = datetime.now(BJT).isoformat(timespec="seconds")
    kept, locked = [], []
    for members in groups.values():
        if len(members) < 2:
            continue
        members.sort(key=lambda r: (r["alipay_at"] or "", r["id"]))
        keep = members[0]
        kept.append(keep["nickname"])
        for r in members[1:]:
            reason = "重复收款码 · 与「%s」相同 · %s" % (keep["nickname"], now)
            conn.execute("UPDATE users SET lottery_lock=? WHERE id=?", (reason, r["id"]))
            if conn.execute("SELECT 1 FROM lottery_spins WHERE user_id=?", (r["id"],)).fetchone():
                locked.append(r["nickname"] + "（已抽·保留待核对）")
            else:
                conn.execute("DELETE FROM lottery_entries WHERE user_id=?", (r["id"],))
                conn.execute("UPDATE users SET alipay_qr=NULL,alipay_at=NULL,alipay_sha=NULL,alipay_txt_sha=NULL WHERE id=?", (r["id"],))
                try:
                    os.remove(os.path.join(UPLOADS, os.path.basename(r["alipay_qr"])))
                except OSError:
                    pass
                locked.append(r["nickname"])
    if locked:
        _audit(conn, None, "重复码锁盘",
               "巡检保留最早「%s」；锁定「%s」" % ("、".join(kept), "、".join(locked)))


def lottery_state(uid):
    """公开状态 + 登入者个人状态；收款码文件绝不出现在公开响应里。"""
    with _db_lock, db() as conn:
        ctrl, _, _ = _lottery_controls(conn)
        cnt = conn.execute("SELECT COUNT(*) c FROM lottery_entries").fetchone()["c"]
        spins = conn.execute(
            "SELECT s.user_id,s.amount,s.spun_at,u.nickname FROM lottery_spins s"
            " JOIN users u ON u.id=s.user_id ORDER BY s.spun_at DESC, s.user_id DESC LIMIT 50"
        ).fetchall()
        spin_cnt = conn.execute("SELECT COUNT(*) c FROM lottery_spins").fetchone()["c"]
        me = None
        if uid is not None:
            u = conn.execute("SELECT nickname,alipay_qr,is_admin,lottery_lock FROM users WHERE id=?", (uid,)).fetchone()
            if u:
                entered = conn.execute(
                    "SELECT 1 FROM lottery_entries WHERE user_id=?", (uid,)
                ).fetchone() is not None
                sp = conn.execute("SELECT amount,paid_at FROM lottery_spins WHERE user_id=?", (uid,)).fetchone()
                me = {
                    "nickname": u["nickname"],
                    "hasQr": u["alipay_qr"] is not None,
                    "entered": entered,
                    "spun": sp is not None,
                    "amount": sp["amount"] if sp else None,
                    "paidAt": sp["paid_at"] if sp else None,  # 仅本人可见自己的返款状态
                    "isAdmin": bool(u["is_admin"]),
                    "locked": bool(u["lottery_lock"]),  # 风控⑫：本人锁盘状态（原因仅站长可见）
                }
    return {
        "entryCount": cnt,
        "spinCount": spin_cnt,
        "paused": ctrl["paused"],      # 站长暂停活动（前端锁定上传/抽奖）
        "startAt": ctrl["startAt"],    # 报名开始时间（None=立即开放，未到点服务端拦截报名）
        "deadline": ctrl["deadline"],  # 报名截止时间（None=未设，到点服务端拦截报名）
        "spinStartAt": ctrl["spinStartAt"],    # 抽奖开始时间（None=立即开放，与报名窗口独立）
        "spinDeadline": ctrl["spinDeadline"],  # 抽奖截止时间（None=未设，与报名窗口独立）
        "prizes": [{"amount": a, "prob": p} for a, p in LOTTERY_PRIZES],
        "results": [{"nickname": r["nickname"], "amount": r["amount"], "at": r["spun_at"]} for r in spins],
        "me": me,
    }


def lottery_upload(uid, image, qr_text=None):
    m = re.fullmatch(r"data:image/(?:png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=]+)", image or "")
    if not m:
        return None, "请上传 PNG/JPG/GIF/WebP 图片（收款码截图）", 400
    try:
        raw = base64.b64decode(m.group(1), validate=True)
    except (ValueError, TypeError):
        return None, "图片数据无效", 400
    if len(raw) > UPLOAD_MAX:
        return None, "图片不能超过 2MB，请压缩后再传", 413
    ext = sniff_image(raw)
    if not ext:
        return None, "文件内容不是有效图片", 400
    with _db_lock, db() as conn:
        _, closed, _ = _lottery_controls(conn)
        if closed:
            return None, closed, 403
        if conn.execute("SELECT 1 FROM lottery_spins WHERE user_id=?", (uid,)).fetchone():
            return None, "已抽奖，收款码已锁定用于发放奖金", 403
        # 风控⑫：已锁盘帐号禁止再上传（须站长解锁）
        lk = conn.execute("SELECT lottery_lock FROM users WHERE id=?", (uid,)).fetchone()
        if lk and lk["lottery_lock"]:
            return None, "转盘已锁定：检测到重复收款码，请联系站长处理", 403
        now = datetime.now(BJT).isoformat()
        sha = hashlib.sha256(raw).hexdigest()
        # 内容指纹：上传端 jsQR 解码出的 QR 文本（归一化去首尾空白；非法/超长视为未提供）
        txt_sha = None
        if isinstance(qr_text, str):
            t = qr_text.strip()
            if 1 <= len(t) <= 512:
                txt_sha = hashlib.sha256(t.encode("utf-8")).hexdigest()
        # 风控⑫：与其他帐号的收款码字节相同或内容相同 → 锁盘 + 清除本帐号多余码图/报名，拒收新图
        dup = conn.execute(
            "SELECT nickname FROM users WHERE id<>? AND alipay_qr IS NOT NULL"
            " AND (alipay_sha=? OR (? IS NOT NULL AND alipay_txt_sha=?))",
            (uid, sha, txt_sha, txt_sha)).fetchone()
        if dup:
            old = conn.execute("SELECT alipay_qr FROM users WHERE id=?", (uid,)).fetchone()
            reason = "重复收款码 · 与「%s」相同 · %s" % (dup["nickname"], now)
            conn.execute("UPDATE users SET lottery_lock=? WHERE id=?", (reason, uid))
            conn.execute("DELETE FROM lottery_entries WHERE user_id=?", (uid,))
            conn.execute("UPDATE users SET alipay_qr=NULL,alipay_at=NULL,alipay_sha=NULL,alipay_txt_sha=NULL WHERE id=?", (uid,))
            _audit(conn, uid, "重复码锁盘", "与「%s」的收款码相同，转盘已锁定并清除多余码图" % dup["nickname"])
            if old and old["alipay_qr"]:
                try:
                    os.remove(os.path.join(UPLOADS, os.path.basename(old["alipay_qr"])))
                except OSError:
                    pass
            return None, "该收款码已被其他帐号使用，转盘已锁定（每人限一份奖金）", 403
        fname = "alipay_%d%s" % (uid, ext)
        os.makedirs(UPLOADS, exist_ok=True)
        for old in os.listdir(UPLOADS):
            if old.startswith("alipay_%d." % uid) and old != fname:
                try:
                    os.remove(os.path.join(UPLOADS, old))
                except OSError:
                    pass
        with open(os.path.join(UPLOADS, fname), "wb") as f:
            f.write(raw)
        conn.execute("UPDATE users SET alipay_qr=?, alipay_at=?, alipay_sha=?, alipay_txt_sha=? WHERE id=?",
                     (fname, now, sha, txt_sha, uid))
        conn.execute("INSERT OR IGNORE INTO lottery_entries (user_id,created_at) VALUES (?,?)", (uid, now))
        cnt = conn.execute("SELECT COUNT(*) c FROM lottery_entries").fetchone()["c"]
    return {"ok": True, "entered": True, "entryCount": cnt}, None, 200


def lottery_withdraw(uid):
    """撤回报名：删报名表行 + 本机码图，抽奖后不可撤回（奖金待发放）。"""
    with _db_lock, db() as conn:
        if conn.execute("SELECT 1 FROM lottery_spins WHERE user_id=?", (uid,)).fetchone():
            return None, "已抽奖，无法撤回；奖金将按收款码发放", 403
        row = conn.execute("SELECT alipay_qr FROM users WHERE id=?", (uid,)).fetchone()
        conn.execute("DELETE FROM lottery_entries WHERE user_id=?", (uid,))
        conn.execute("UPDATE users SET alipay_qr=NULL, alipay_at=NULL, alipay_sha=NULL, alipay_txt_sha=NULL WHERE id=?", (uid,))
    if row and row["alipay_qr"]:
        try:
            os.remove(os.path.join(UPLOADS, os.path.basename(row["alipay_qr"])))
        except OSError:
            pass
    return {"ok": True}, None, 200


def lottery_spin(uid):
    """转盘抽奖：须已上传收款码报名，每人一次，金额由服务端加权随机定死。"""
    with _db_lock, db() as conn:
        _, _, closed = _lottery_controls(conn)
        if closed:
            return None, closed, 403
        # 风控⑫：锁盘帐号禁止抽奖
        lk = conn.execute("SELECT lottery_lock FROM users WHERE id=?", (uid,)).fetchone()
        if lk and lk["lottery_lock"]:
            return None, "转盘已锁定：检测到重复收款码，请联系站长处理", 403
        if not conn.execute("SELECT 1 FROM lottery_entries WHERE user_id=?", (uid,)).fetchone():
            return None, "请先上传收款码报名再抽奖", 403
        if conn.execute("SELECT 1 FROM lottery_spins WHERE user_id=?", (uid,)).fetchone():
            return None, "每人只能抽一次，结果已定格", 409
        amount = pick_prize()
        now = datetime.now(BJT).isoformat()
        conn.execute("INSERT INTO lottery_spins (user_id,amount,spun_at) VALUES (?,?,?)", (uid, amount, now))
    return {"ok": True, "amount": amount}, None, 200


def lottery_admin_list(uid):
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可查看报名名单", 403
        rows = conn.execute(
            "SELECT e.user_id,u.nickname,u.alipay_at,u.alipay_sha,u.alipay_txt_sha,u.lottery_lock,s.amount,s.spun_at,s.paid_at FROM lottery_entries e"
            " JOIN users u ON u.id=e.user_id"
            " LEFT JOIN lottery_spins s ON s.user_id=e.user_id ORDER BY e.created_at"
        ).fetchall()
        # 风控⑫：被锁盘且已无报名的帐号（码图已清除）单列，供站长解锁
        locked_rows = conn.execute(
            "SELECT id,nickname,lottery_lock FROM users WHERE lottery_lock IS NOT NULL"
            " AND id NOT IN (SELECT user_id FROM lottery_entries) ORDER BY id"
        ).fetchall()
        lim = conn.execute("SELECT v FROM lottery_meta WHERE k='budget_limit'").fetchone()
        ctrl, _, _ = _lottery_controls(conn)
        audit = conn.execute(
            "SELECT at,actor,action,detail FROM lottery_audit ORDER BY id DESC LIMIT 50"
        ).fetchall()
    # 重复收款码检测：同 SHA256 的其他帐号昵称（仅站长可见）
    by_sha = {}
    for r in rows:
        if r["alipay_sha"]:
            by_sha.setdefault(r["alipay_sha"], []).append(r["nickname"])
    # 内容级重复：QR 解码内容同 SHA256 但图片字节不同（重截图/重压缩/改尺寸跨帐号复用同码）
    by_txt = {}
    for r in rows:
        if r["alipay_txt_sha"]:
            by_txt.setdefault(r["alipay_txt_sha"], []).append(r["nickname"])
    ev = round(sum(a * p for a, p in LOTTERY_PRIZES), 2)
    actual = sum(r["amount"] or 0 for r in rows)
    return {
        "participants": [
            {"uid": r["user_id"], "nickname": r["nickname"],
             "uploadedAt": r["alipay_at"], "amount": r["amount"], "spunAt": r["spun_at"],
             "paidAt": r["paid_at"], "locked": r["lottery_lock"],
             "dupWith": [n for n in by_sha.get(r["alipay_sha"], []) if n != r["nickname"]]
                        if r["alipay_sha"] else [],
             "dupText": [n for n in by_txt.get(r["alipay_txt_sha"], [])
                         if n != r["nickname"] and n not in by_sha.get(r["alipay_sha"], [])]
                        if r["alipay_txt_sha"] else []}
            for r in rows
        ],
        "lockedUsers": [{"uid": r["id"], "nickname": r["nickname"], "locked": r["lottery_lock"]}
                        for r in locked_rows],
        "budget": {
            "ev": ev,                                   # 每次抽奖期望支出
            "expected": round(ev * len(rows), 2),       # 报名人数 × 期望
            "actual": actual,                           # 实际已抽总额
            "unpaid": sum(r["amount"] or 0 for r in rows if r["amount"] is not None and not r["paid_at"]),
            "limit": float(lim["v"]) if lim else None,  # 站长设置的预算上限（None=未设）
        },
        "controls": ctrl,
        "audit": [{"at": a["at"], "actor": a["actor"], "action": a["action"], "detail": a["detail"]}
                  for a in audit],
    }, None, 200


def lottery_set_budget(uid, limit):
    """站长设置预算上限（None=清除）；仅用于管理台预警，不拦截抽奖。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可设置预算上限", 403
        if limit is None:
            conn.execute("DELETE FROM lottery_meta WHERE k='budget_limit'")
            _audit(conn, uid, "清除预算上限")
        else:
            conn.execute("INSERT OR REPLACE INTO lottery_meta (k,v) VALUES ('budget_limit',?)",
                         (str(float(limit)),))
            _audit(conn, uid, "设置预算上限", "¥%g" % limit)
    return {"ok": True, "limit": limit}, None, 200


def lottery_set_controls(uid, paused, deadline, start_at=None, spin_start_at=None, spin_deadline=None):
    """站长双窗口：paused 全局暂停；start_at/deadline 报名窗口；spin_start_at/spin_deadline 抽奖窗口。
    两窗口互不影响（均 None=清除）。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可操作活动开关", 403
        if paused:
            conn.execute("INSERT OR REPLACE INTO lottery_meta (k,v) VALUES ('paused','1')")
        else:
            conn.execute("DELETE FROM lottery_meta WHERE k='paused'")
        for key, val in (("deadline", deadline), ("start_at", start_at),
                         ("spin_start_at", spin_start_at), ("spin_deadline", spin_deadline)):
            if val is None:
                conn.execute("DELETE FROM lottery_meta WHERE k=?", (key,))
            else:
                conn.execute("INSERT OR REPLACE INTO lottery_meta (k,v) VALUES (?,?)", (key, val))
        _audit(conn, uid, "活动设置",
               ("已暂停" if paused else "进行中")
               + " · 报名开始 " + (start_at or "立即") + " · 报名截止 " + (deadline or "未设")
               + " · 抽奖开始 " + (spin_start_at or "立即") + " · 抽奖截止 " + (spin_deadline or "未设"))
    return {"ok": True, "paused": paused, "deadline": deadline, "startAt": start_at,
            "spinStartAt": spin_start_at, "spinDeadline": spin_deadline}, None, 200


def lottery_set_paid(uid, target_uid, paid):
    """站长标记/撤销返款（台账操作，可反复纠错）；须已有抽奖记录才有奖金可返。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可标记返款", 403
        row = conn.execute(
            "SELECT s.amount,u.nickname FROM lottery_spins s JOIN users u ON u.id=s.user_id"
            " WHERE s.user_id=?", (target_uid,)
        ).fetchone()
        if not row:
            return None, "该用户尚未抽奖，无奖金可返", 400
        paid_at = datetime.now(BJT).isoformat() if paid else None
        conn.execute("UPDATE lottery_spins SET paid_at=? WHERE user_id=?", (paid_at, target_uid))
        _audit(conn, uid, "标记返款" if paid else "撤销返款",
               "%s ¥%d" % (row["nickname"], row["amount"]))
    return {"ok": True, "uid": target_uid, "paidAt": paid_at}, None, 200


def lottery_unlock(uid, target_uid):
    """风控⑫：站长解除重复码锁盘（误判纠错用）；解锁后若再传同码仍会重新锁盘。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可解除锁定", 403
        row = conn.execute("SELECT nickname,lottery_lock FROM users WHERE id=?", (target_uid,)).fetchone()
        if not row or not row["lottery_lock"]:
            return None, "该帐号未被锁定", 400
        conn.execute("UPDATE users SET lottery_lock=NULL WHERE id=?", (target_uid,))
        _audit(conn, uid, "解除锁定", "「%s」重复码锁盘已解除" % row["nickname"])
    return {"ok": True, "uid": target_uid}, None, 200


# ---------- 用户反馈（内容回传本机，仅站长可见） ----------

def feedback_submit(uid, category, content, ip):
    """提交反馈：只落本机数据库，绝不进公开响应；每帐号每日上限防灌水。"""
    with _db_lock, db() as conn:
        today = datetime.now(BJT).strftime("%Y-%m-%d")
        cnt = conn.execute(
            "SELECT COUNT(*) c FROM feedback WHERE user_id=? AND substr(created_at,1,10)=?",
            (uid, today)).fetchone()["c"]
        if cnt >= FEEDBACK_DAILY_MAX:
            return None, "今日反馈已达上限（%d 条），请明天再来" % FEEDBACK_DAILY_MAX, 429
        now = datetime.now(BJT).isoformat()
        cur = conn.execute(
            "INSERT INTO feedback (user_id,category,content,created_at,ip) VALUES (?,?,?,?,?)",
            (uid, category, content, now, ip))
        fid = cur.lastrowid
    return {"ok": True, "id": fid}, None, 200


def feedback_mine(uid):
    """仅返回本人反馈（含站长回复）；绝不含他人内容，也不回传 IP。"""
    with _db_lock, db() as conn:
        rows = conn.execute(
            "SELECT id,category,content,created_at,status,reply,replied_at FROM feedback"
            " WHERE user_id=? ORDER BY id DESC", (uid,)).fetchall()
    return {"items": [
        {"id": r["id"], "category": r["category"], "content": r["content"],
         "createdAt": r["created_at"], "status": r["status"],
         "reply": r["reply"], "repliedAt": r["replied_at"]} for r in rows]}, None, 200


def feedback_admin_list(uid):
    """站长台账：全部反馈 + 昵称/IP + 统计（仅站长会话可见）。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可查看用户反馈", 403
        rows = conn.execute(
            "SELECT f.id,f.user_id,u.nickname,f.category,f.content,f.created_at,f.ip,"
            "f.status,f.reply,f.replied_at FROM feedback f"
            " LEFT JOIN users u ON u.id=f.user_id ORDER BY f.id DESC").fetchall()
        today = datetime.now(BJT).strftime("%Y-%m-%d")
    return {
        "items": [
            {"id": r["id"], "uid": r["user_id"], "nickname": r["nickname"] or "（已删除帐号）",
             "category": r["category"], "content": r["content"], "createdAt": r["created_at"],
             "ip": r["ip"], "status": r["status"], "reply": r["reply"], "repliedAt": r["replied_at"]}
            for r in rows],
        "stats": {
            "total": len(rows),
            "open": sum(1 for r in rows if r["status"] == "open"),
            "handled": sum(1 for r in rows if r["status"] == "handled"),
            "today": sum(1 for r in rows if (r["created_at"] or "")[:10] == today),
        },
    }, None, 200


def feedback_handle(uid, fid, status):
    """站长标记已处理 / 恢复待处理（可反复纠错）。"""
    if status not in ("open", "handled"):
        return None, "状态无效", 400
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可处理反馈", 403
        cur = conn.execute("UPDATE feedback SET status=? WHERE id=?", (status, fid))
        if cur.rowcount == 0:
            return None, "反馈不存在", 404
    return {"ok": True, "id": fid, "status": status}, None, 200


def feedback_reply(uid, fid, reply):
    """站长回复反馈（自动标记已处理）；用户在本人反馈页看到回复。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可回复反馈", 403
        if not conn.execute("SELECT 1 FROM feedback WHERE id=?", (fid,)).fetchone():
            return None, "反馈不存在", 404
        now = datetime.now(BJT).isoformat()
        conn.execute("UPDATE feedback SET reply=?,replied_at=?,status='handled' WHERE id=?",
                     (reply, now, fid))
    return {"ok": True, "id": fid, "repliedAt": now}, None, 200


def feedback_delete(uid, fid):
    """站长删除反馈（不可恢复，前端须确认）。"""
    with _db_lock, db() as conn:
        if not _is_site_admin(conn, uid):
            return None, "仅站长可删除反馈", 403
        cur = conn.execute("DELETE FROM feedback WHERE id=?", (fid,))
        if cur.rowcount == 0:
            return None, "反馈不存在", 404
    return {"ok": True}, None, 200


class Handler(BaseHTTPRequestHandler):
    server_version = "NewYearWall/1.0"

    def log_message(self, fmt, *args):
        # 访问日志按日轮转，记录隧道后的真实访客 IP
        try:
            day = datetime.now(BJT).strftime("%Y%m%d")
            line = "%s %s %s\n" % (
                datetime.now(BJT).isoformat(timespec="seconds"),
                self._client_ip(), fmt % args,
            )
            with open(os.path.join(LOGS, "access-%s.log" % day), "a", encoding="utf-8") as f:
                f.write(line)
        except OSError:
            pass

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        extra = extra or {}
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        if "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if ctype.startswith("text/html"):
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                             "img-src 'self' data:; connect-src 'self'; font-src 'self'; "
                             "base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
            self.send_header("X-Frame-Options", "DENY")
        if self.headers.get("X-Forwarded-Proto") == "https":
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _client_ip(self):
        # 经隧道进来时 peer 恒为 127.0.0.1，取 CF 真实访客 IP
        return (
            self.headers.get("CF-Connecting-IP")
            or (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
            or self.client_address[0]
        )

    def _session_uid(self):
        m = re.search(r"(?:^|;\s*)%s=([^;]+)" % SESSION_COOKIE, self.headers.get("Cookie") or "")
        return check_session(m.group(1)) if m else None

    def _session_cookie(self, value, max_age):
        parts = [
            "%s=%s" % (SESSION_COOKIE, value), "Path=/", "HttpOnly", "SameSite=Lax",
            "Max-Age=%d" % max_age,
        ]
        if self.headers.get("X-Forwarded-Proto") == "https":
            parts.append("Secure")
        return "; ".join(parts)

    def _admin_ok(self, tree_id):
        """管理授权：旧式密钥令牌 或 账号会话且为该灯墙主人。"""
        if check_admin_token(tree_id, self.headers.get("X-Admin-Token") or ""):
            return True
        uid = self._session_uid()
        if uid is None:
            return False
        with _db_lock, db() as conn:
            row = conn.execute("SELECT user_id FROM trees WHERE id=?", (tree_id,)).fetchone()
        return bool(row and row["user_id"] == uid)

    def _https_redirect(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        if host.endswith("zzurvanaes.info") and self.headers.get("X-Forwarded-Proto") == "http":
            self._send(308, "", extra={"Location": "https://" + host + self.path})
            return True
        return False

    def do_GET(self):
        if self._https_redirect():
            return
        path = urlparse(self.path).path
        if path == "/api/health":
            self._json(200, {"ok": True, "service": "newyear-wall", "port": PORT})
            return
        if path == "/api/auth/me":
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            with _db_lock, db() as conn:
                u = conn.execute("SELECT nickname FROM users WHERE id=?", (uid,)).fetchone()
            if not u:
                self._json(401, {"error": "账号不存在"})
                return
            trees = user_trees(uid)
            self._json(200, {"nickname": u["nickname"],
                             "treeId": trees[0]["treeId"] if trees else None,
                             "trees": trees})
            return
        if path == "/api/lottery":
            # 轮询省流：内容指纹 ETag + If-None-Match→304（含 me 故天然按用户区分）
            body = json.dumps(lottery_state(self._session_uid()), ensure_ascii=False).encode("utf-8")
            etag = '"' + hashlib.sha256(body).hexdigest()[:16] + '"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                return
            self._send(200, body, extra={"ETag": etag, "Cache-Control": "no-cache"})
            return
        if path == "/api/lottery/admin":
            data, err, code = lottery_admin_list(self._session_uid())
            self._json(code, data if err is None else {"error": err})
            return
        if path == "/api/feedback/mine":
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            data, err, code = feedback_mine(uid)
            self._json(code, data if err is None else {"error": err})
            return
        if path == "/api/feedback/admin":
            data, err, code = feedback_admin_list(self._session_uid())
            self._json(code, data if err is None else {"error": err})
            return
        m = re.fullmatch(r"/api/lottery/qr/(\d+)", path)
        if m:
            # 收款码图仅站长可见（会话鉴权），按落盘文件头类型回传
            uid = self._session_uid()
            with _db_lock, db() as conn:
                if not _is_site_admin(conn, uid):
                    self._json(403, {"error": "仅站长可查看收款码"})
                    return
                row = conn.execute("SELECT alipay_qr FROM users WHERE id=?", (int(m.group(1)),)).fetchone()
            fname = os.path.basename(row["alipay_qr"]) if row and row["alipay_qr"] else ""
            full = os.path.join(UPLOADS, fname)
            if not fname or not os.path.isfile(full):
                self._json(404, {"error": "该用户尚未上传收款码"})
                return
            with open(full, "rb") as f:
                body = f.read()
            ctype = MIME.get(os.path.splitext(fname)[1].lower(), "application/octet-stream")
            self._send(200, body, ctype, extra={"Content-Disposition": 'inline; filename="%s"' % fname})
            return
        m = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})", path)
        if m:
            data = get_tree_public(m.group(1))
            if data is None:
                self._json(404, {"error": "灯墙号不存在"})
            else:
                self._json(200, data)
            return
        m = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/admin/messages", path)
        if m:
            if not self._admin_ok(m.group(1)):
                self._json(401, {"error": "密钥无效或会话已过期"})
                return
            data, err, code = admin_messages(m.group(1))
            self._json(code, data if err is None else {"error": err})
            return
        m = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/ornaments/(\d+)/message", path)
        if m:
            data, err, code = open_message(m.group(1), int(m.group(2)))
            if err:
                self._json(code, {"error": err})
            else:
                self._json(200, data)
            return
        if path == "/":
            # 入口三分支：无会话→登入注册页；有会话无墙→创建优先页；有会话有墙→我的灯墙列表
            uid = self._session_uid()
            if uid is not None:
                if user_trees(uid):
                    self._file("my-trees.html")
                    return
                self._file("create.html")
                return
            self._file("auth.html")
            return
        if path == "/create":
            # 再建一面：须登入；无会话回入口
            if self._session_uid() is None:
                self._send(302, "", extra={"Location": "/"})
                return
            self._file("create.html")
            return
        if path == "/password":
            if self._session_uid() is None:
                self._send(302, "", extra={"Location": "/"})
                return
            self._file("password.html")
            return
        if path == "/feedback/admin":
            # 站长专属反馈管理页：反馈内容仅存本机，非站长一律回反馈页
            uid = self._session_uid()
            with _db_lock, db() as conn:
                ok = _is_site_admin(conn, uid)
            if not ok:
                self._send(302, "", extra={"Location": "/feedback"})
                return
            self._file("feedback-admin.html")
            return
        if path == "/feedback":
            self._file("feedback.html")
            return
        if path == "/lottery/admin":
            # 站长专属管理页：收款码大图 + 昵称 + 中奖金额；非站长一律回转盘页
            uid = self._session_uid()
            with _db_lock, db() as conn:
                ok = _is_site_admin(conn, uid)
            if not ok:
                self._send(302, "", extra={"Location": "/lottery"})
                return
            self._file("lottery-admin.html")
            return
        if path == "/lottery":
            self._file("lottery.html")
            return
        m = re.fullmatch(r"/t/([A-Za-z0-9]{4,16})", path)
        if m:
            # 分享卡片：服务端注入主人昵称与灯墙号（绝不涉及留言内容）
            tid = m.group(1)
            with _db_lock, db() as conn:
                row = conn.execute("SELECT owner_name FROM trees WHERE id=?", (tid,)).fetchone()
            og = None
            if row:
                og = {
                    "title": "给「%s」的新年灯墙挂个祝福吧" % row["owner_name"],
                    "desc": "留言封存至 2027 跨年零点一起拆开 · 灯墙号 %s · 免登入即可挂祝福" % tid,
                    "url": "https://newyear.zzurvanaes.info/t/" + tid,
                }
            self._file("index.html", og=og)
            return
        rel = path.lstrip("/")
        if rel.startswith("static/"):
            rel = rel[len("static/"):]
        self._file(rel)

    def do_POST(self):
        if self._https_redirect():
            return
        path = urlparse(self.path).path
        m = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/ornaments", path)
        is_create = path == "/api/trees"
        m_login = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/admin/login", path)
        m_openall = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/admin/open-all", path)
        m_rename = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})/admin/rename", path)
        m_reg = path == "/api/auth/register"
        m_alogin = path == "/api/auth/login"
        m_pwd = path == "/api/auth/password"
        m_logout = path == "/api/auth/logout"
        m_upload = path == "/api/lottery/upload"
        m_spin = path == "/api/lottery/spin"
        m_paid = path == "/api/lottery/paid"
        m_unlock = path == "/api/lottery/unlock"
        m_budget = path == "/api/lottery/budget"
        m_controls = path == "/api/lottery/controls"
        m_feedback = path == "/api/feedback"
        m_fb_handle = path == "/api/feedback/handle"
        m_fb_reply = path == "/api/feedback/reply"
        m_fb_delete = path == "/api/feedback/delete"
        if not (m or is_create or m_login or m_openall or m_rename or m_reg or m_alogin or m_pwd or m_logout
                or m_upload or m_spin or m_paid or m_unlock or m_budget or m_controls
                or m_feedback or m_fb_handle or m_fb_reply or m_fb_delete):
            self._json(404, {"error": "not found"})
            return
        if m_logout:
            # 登出无需请求体，先于 body 校验处理
            self._send(200, json.dumps({"ok": True}),
                       extra={"Set-Cookie": self._session_cookie("", 0)})
            return
        if m_upload:
            # 收款码上传：独立大请求体通道（base64 图片），先鉴权再读体
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "请先登入再上传收款码"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > UPLOAD_BODY_MAX:
                self._json(413, {"error": "请求体为空或过大（图片请控制在 2MB 内）"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._json(400, {"error": "JSON 解析失败"})
                return
            ip = self._client_ip()
            now = time.monotonic()
            if now - _last_upload.get(ip, -1e9) < UPLOAD_COOLDOWN:
                self._json(429, {"error": "上传太频繁啦，稍等几秒再试"})
                return
            _last_upload[ip] = now
            data, err, code = lottery_upload(uid, str(payload.get("image") or ""), payload.get("qrText"))
            self._json(code, data if err is None else {"error": err})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 8192:
            self._json(413, {"error": "请求体为空或过大"})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"error": "JSON 解析失败"})
            return
        ip = self._client_ip()
        now = time.monotonic()
        if m_reg:
            nickname = clean_text(str(payload.get("nickname") or ""))
            password = str(payload.get("password") or "")
            if not 1 <= len(nickname) <= 16:
                self._json(400, {"error": "昵称需为 1–16 个字符"})
                return
            if not 8 <= len(password) <= 64:
                self._json(400, {"error": "密码需为 8–64 位"})
                return
            with _db_lock, db() as conn:
                dup = conn.execute("SELECT 1 FROM users WHERE nickname=?", (nickname,)).fetchone()
            if dup:
                self._json(409, {"error": "该昵称已被注册，换一个或直接登入"})
                return
            if now - _last_register.get(ip, -1e9) < REGISTER_COOLDOWN:
                self._json(429, {"error": "注册太频繁啦，稍等几秒再试"})
                return
            _last_register[ip] = now
            data, err, code = register_user(nickname, password)
            if err:
                self._json(code, {"error": err})
                return
            self._send(200, json.dumps({"ok": True, "nickname": nickname, "treeId": None}, ensure_ascii=False),
                       extra={"Set-Cookie": self._session_cookie(make_session(data["uid"]), SESSION_TTL)})
            return
        if m_alogin:
            nickname = str(payload.get("nickname") or "").strip()
            password = str(payload.get("password") or "")
            data, err, code = login_user(nickname, password, ip)
            if err:
                self._json(code, {"error": err})
                return
            trees = user_trees(data["uid"])
            self._send(200, json.dumps({"ok": True, "nickname": data["nickname"],
                                        "treeId": trees[0]["treeId"] if trees else None}, ensure_ascii=False),
                       extra={"Set-Cookie": self._session_cookie(make_session(data["uid"]), SESSION_TTL)})
            return
        if m_pwd:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            old = str(payload.get("oldPassword") or "")
            new = str(payload.get("newPassword") or "")
            data, err, code = change_password(uid, old, new, ip)
            if err:
                self._json(code, {"error": err})
                return
            # 改密成功：旧会话已全部失效，清客户端 Cookie，前端引导重新登入
            self._send(200, json.dumps({"ok": True}),
                       extra={"Set-Cookie": self._session_cookie("", 0)})
            return
        if m_spin:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            data, err, code = lottery_spin(uid)
            self._json(code, data if err is None else {"error": err})
            return
        if m_paid:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            try:
                target = int(payload.get("uid"))
            except (TypeError, ValueError):
                self._json(400, {"error": "uid 无效"})
                return
            data, err, code = lottery_set_paid(uid, target, bool(payload.get("paid")))
            self._json(code, data if err is None else {"error": err})
            return
        if m_unlock:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            try:
                target = int(payload.get("uid"))
            except (TypeError, ValueError):
                self._json(400, {"error": "uid 无效"})
                return
            data, err, code = lottery_unlock(uid, target)
            self._json(code, data if err is None else {"error": err})
            return
        if m_budget:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            raw = payload.get("limit")
            if raw is None or raw == "":
                limit = None
            else:
                try:
                    limit = float(raw)
                except (TypeError, ValueError):
                    self._json(400, {"error": "预算上限须为数字"})
                    return
                if not 0 <= limit <= 1_000_000:
                    self._json(400, {"error": "预算上限须在 0–1000000 元之间"})
                    return
            data, err, code = lottery_set_budget(uid, limit)
            self._json(code, data if err is None else {"error": err})
            return
        if m_controls:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            times = {}
            for field in ("deadline", "startAt", "spinStartAt", "spinDeadline"):
                raw = payload.get(field)
                if raw is None or raw == "":
                    times[field] = None
                    continue
                try:
                    d = datetime.fromisoformat(str(raw))
                except ValueError:
                    self._json(400, {"error": "时间格式无效（如 2026-12-31T23:59）"})
                    return
                if d.tzinfo is None:
                    d = d.replace(tzinfo=BJT)  # 无时区按北京时间
                times[field] = d
            if times["deadline"] and times["startAt"] and times["startAt"] >= times["deadline"]:
                self._json(400, {"error": "报名开始须早于报名截止"})
                return
            if times["spinDeadline"] and times["spinStartAt"] and times["spinStartAt"] >= times["spinDeadline"]:
                self._json(400, {"error": "抽奖开始须早于抽奖截止"})
                return
            data, err, code = lottery_set_controls(
                uid, bool(payload.get("paused")),
                times["deadline"].isoformat() if times["deadline"] else None,
                times["startAt"].isoformat() if times["startAt"] else None,
                times["spinStartAt"].isoformat() if times["spinStartAt"] else None,
                times["spinDeadline"].isoformat() if times["spinDeadline"] else None)
            self._json(code, data if err is None else {"error": err})
            return
        if m_feedback:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "请先登入再提交反馈"})
                return
            category = str(payload.get("category") or "")
            if category not in FEEDBACK_CATEGORIES:
                self._json(400, {"error": "请选择有效的反馈类别"})
                return
            content = payload.get("content")
            if not isinstance(content, str):
                self._json(400, {"error": "反馈内容须为文字"})
                return
            content = clean_text(content, keep_newline=True)
            if not 1 <= len(content) <= FEEDBACK_MAX:
                self._json(400, {"error": "反馈内容须为 1–%d 个字符" % FEEDBACK_MAX})
                return
            if now - _last_feedback.get(ip, -1e9) < FEEDBACK_COOLDOWN:
                self._json(429, {"error": "提交太频繁啦，稍等片刻再试"})
                return
            data, err, code = feedback_submit(uid, category, content, ip)
            if err is None:
                _last_feedback[ip] = now
            self._json(code, data if err is None else {"error": err})
            return
        if m_fb_handle or m_fb_reply or m_fb_delete:
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            try:
                fid = int(payload.get("id"))
            except (TypeError, ValueError):
                self._json(400, {"error": "反馈 id 无效"})
                return
            if m_fb_handle:
                data, err, code = feedback_handle(uid, fid, str(payload.get("status") or ""))
            elif m_fb_reply:
                reply = clean_text(str(payload.get("reply") or ""), keep_newline=True)
                if not 1 <= len(reply) <= FEEDBACK_REPLY_MAX:
                    self._json(400, {"error": "回复须为 1–%d 个字符" % FEEDBACK_REPLY_MAX})
                    return
                data, err, code = feedback_reply(uid, fid, reply)
            else:
                data, err, code = feedback_delete(uid, fid)
            self._json(code, data if err is None else {"error": err})
            return
        if m_login:
            key = str(payload.get("key") or "").strip()
            data, err, code = admin_login(m_login.group(1), key, ip)
            self._json(code, data if err is None else {"error": err})
            return
        if m_openall:
            if not self._admin_ok(m_openall.group(1)):
                self._json(401, {"error": "密钥无效或会话已过期"})
                return
            data, err, code = admin_open_all(m_openall.group(1))
            self._json(code, data if err is None else {"error": err})
            return
        if m_rename:
            if not self._admin_ok(m_rename.group(1)):
                self._json(401, {"error": "密钥无效或会话已过期"})
                return
            owner_name = clean_text(str(payload.get("ownerName") or ""))
            if not 1 <= len(owner_name) <= 16:
                self._json(400, {"error": "昵称需为 1–16 个字符"})
                return
            data, err, code = admin_rename(m_rename.group(1), owner_name)
            self._json(code, data if err is None else {"error": err})
            return
        if is_create:
            owner_name = clean_text(str(payload.get("ownerName") or ""))
            if not 1 <= len(owner_name) <= 16:
                self._json(400, {"error": "昵称需为 1–16 个字符"})
                return
            uid = self._session_uid()
            if now - _last_create.get(ip, -1e9) < CREATE_COOLDOWN:
                self._json(429, {"error": "建灯墙太频繁啦，稍等几秒再试"})
                return
            _last_create[ip] = now
            data, err = create_tree(owner_name, uid)
            if err:
                self._json(500, {"error": err})
            else:
                self._json(200, dict(ok=True, **data))
            return
        nickname = clean_text(str(payload.get("nickname") or ""))
        message = clean_text(str(payload.get("message") or ""), keep_newline=True)
        style = str(payload.get("style") or "")
        if not 1 <= len(nickname) <= 16:
            self._json(400, {"error": "昵称需为 1–16 个字符"})
            return
        if not 1 <= len(message) <= 200:
            self._json(400, {"error": "祝福语需为 1–200 个字符"})
            return
        if style not in STYLES:
            self._json(400, {"error": "请选择有效的挂饰样式"})
            return
        if now - _last_post.get(ip, -1e9) < POST_COOLDOWN:
            self._json(429, {"error": "挂得太快啦，稍等几秒再试"})
            return
        _last_post[ip] = now
        ornament, err = add_ornament(m.group(1), nickname, message, style)
        if err:
            self._json(404 if err == "灯墙号不存在" else 403, {"error": err})
            return
        self._json(200, {"ok": True, "ornament": ornament})

    def do_DELETE(self):
        if self._https_redirect():
            return
        path = urlparse(self.path).path
        if path == "/api/lottery/entry":
            uid = self._session_uid()
            if uid is None:
                self._json(401, {"error": "未登入"})
                return
            data, err, code = lottery_withdraw(uid)
            self._json(code, data if err is None else {"error": err})
            return
        mt = re.fullmatch(r"/api/tree/([A-Za-z0-9]{4,16})", path)
        if mt:
            if not self._admin_ok(mt.group(1)):
                self._json(401, {"error": "密钥无效或会话已过期"})
                return
            data, err, code = delete_tree(mt.group(1))
            self._json(code, data if err is None else {"error": err})
            return
        m = re.fullmatch(
            r"/api/tree/([A-Za-z0-9]{4,16})/admin/ornaments/(\d+)", path
        )
        if not m:
            self._json(404, {"error": "not found"})
            return
        if not self._admin_ok(m.group(1)):
            self._json(401, {"error": "密钥无效或会话已过期"})
            return
        data, err, code = admin_delete(m.group(1), int(m.group(2)))
        self._json(code, data if err is None else {"error": err})

    def _file(self, rel, og=None):
        full = os.path.normpath(os.path.join(STATIC, rel))
        if not full.startswith(STATIC + os.sep) or not os.path.isfile(full):
            self._json(404, {"error": "not found"})
            return
        ext = os.path.splitext(full)[1].lower()
        with open(full, "rb") as f:
            body = f.read()
        ctype = MIME.get(ext, "application/octet-stream")
        extra = {}
        if ext == ".html" or rel == "sw.js":
            # HTML 不缓存，但注入资源指纹 ?v= 让 js/css 命中长缓存；SW 脚本同样注入版本号 keyed cache
            body = body.replace(b"__V__", (ASSET_VER or "dev").encode())
            if rel == "index.html":
                title = og["title"] if og else "新年祝福 · 来挂个祝福吧"
                desc = og["desc"] if og else "创建自己的新年灯墙，收集朋友的祝福，2027 跨年零点一起拆开"
                url = og["url"] if og else "https://newyear.zzurvanaes.info/"
                body = (body.replace(b"__TITLE__", html_escape(title).encode())
                            .replace(b"__OG_TITLE__", html_escape(title).encode())
                            .replace(b"__OG_DESC__", html_escape(desc).encode())
                            .replace(b"__OG_URL__", html_escape(url).encode()))
        elif parse_qs(urlparse(self.path).query).get("v", [None])[0] == ASSET_VER:
            extra["Cache-Control"] = "public, max-age=31536000, immutable"
        if (len(body) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or "")
                and ctype.startswith(("text/", "application/javascript", "image/svg"))):
            body = gzip.compress(body, 6)
            extra["Content-Encoding"] = "gzip"
            extra["Vary"] = "Accept-Encoding"
        self._send(200, body, ctype, extra=extra)


def main():
    global ADMIN_SECRET, ASSET_VER
    os.makedirs(LOGS, exist_ok=True)
    init_db()
    ADMIN_SECRET = load_admin_secret()
    ASSET_VER = compute_asset_ver()
    prune_old_logs()
    threading.Thread(target=prune_rate_tables, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print("newyear-wall listening on 127.0.0.1:%d (assets v=%s)" % (PORT, ASSET_VER), flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()