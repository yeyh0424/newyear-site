# -*- coding: utf-8 -*-
"""一键清空抽奖（活动正式上线前统一清场）。

清空内容：全部报名（lottery_entries）+ 全部抽奖记录（lottery_spins）
          + 所有帐号的收款码字段 + data/uploads/ 里的收款码图
          + 操作审计（lottery_audit）+ 活动设置（lottery_meta：预算上限/暂停/截止）。
帐号、灯墙、祝福留言一律不动。

安全设计：
- 默认先把记录快照成 JSON、码图归档到 data/backups/lottery-clear-<时间戳>/，可回滚；
  加 --purge 才永久删除码图（快照 JSON 仍保留）。
- 交互确认输入 YES 才执行；--yes 跳过确认（供自动化/双击 bat 后手动输 YES）。
- 服务运行中可直接执行（SQLite WAL，状态每次请求实时读库，无需重启）。

用法：
    python -X utf8 reset_lottery.py            # 交互确认后清空（自动备份）
    python -X utf8 reset_lottery.py --yes      # 免确认
    python -X utf8 reset_lottery.py --yes --purge  # 免确认且永久删码图
"""
import argparse
import json
import os
import shutil
import sqlite3
import sys
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(BASE, "data")
DB_PATH = os.path.join(DATA, "newyear.db")
UPLOADS = os.path.join(DATA, "uploads")
BJT = timezone(timedelta(hours=8))


def main():
    ap = argparse.ArgumentParser(description="清空全部抽奖报名与记录（不动帐号/灯墙/留言）")
    ap.add_argument("--yes", action="store_true", help="跳过交互确认")
    ap.add_argument("--purge", action="store_true", help="永久删除收款码图（默认归档可回滚）")
    args = ap.parse_args()

    if not os.path.isfile(DB_PATH):
        print("数据库不存在：%s（站点尚未初始化，无需清场）" % DB_PATH)
        return 0

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        have = {r["name"] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}
        entries = [dict(r) for r in conn.execute("SELECT * FROM lottery_entries")] \
            if "lottery_entries" in have else []
        spins = [dict(r) for r in conn.execute("SELECT * FROM lottery_spins")] \
            if "lottery_spins" in have else []
        qrs = [dict(r) for r in conn.execute(
            "SELECT id,nickname,alipay_qr,alipay_at FROM users WHERE alipay_qr IS NOT NULL")]
        audit = [dict(r) for r in conn.execute("SELECT * FROM lottery_audit")] \
            if "lottery_audit" in have else []
        meta = [dict(r) for r in conn.execute("SELECT * FROM lottery_meta")] \
            if "lottery_meta" in have else []
        files = sorted(f for f in os.listdir(UPLOADS) if f.startswith("alipay_")) \
            if os.path.isdir(UPLOADS) else []

        print("当前抽奖状态：报名 %d 人 · 抽奖 %d 条 · 收款码图 %d 张" % (
            len(entries), len(spins), len(files)))
        if not entries and not spins and not qrs and not files:
            print("已经是空的，无需清场。")
            return 0

        if not args.yes:
            print("将清空：全部报名 + 全部抽奖记录 + 所有收款码（帐号/灯墙/留言不动）。")
            print("码图%s。" % ("将被【永久删除】" if args.purge else "会先归档备份，可回滚"))
            try:
                answer = input("输入 YES 确认清空：").strip()
            except EOFError:
                answer = ""
            if answer != "YES":
                print("已取消，未做任何改动。")
                return 1

        stamp = datetime.now(BJT).strftime("%Y%m%d-%H%M%S")
        backup = os.path.join(DATA, "backups", "lottery-clear-%s" % stamp)
        os.makedirs(backup, exist_ok=True)
        snapshot = {"clearedAt": datetime.now(BJT).isoformat(),
                    "entries": entries, "spins": spins, "userQrs": qrs,
                    "audit": audit, "meta": meta}
        with open(os.path.join(backup, "snapshot.json"), "w", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False, indent=2)

        moved = 0
        if files:
            if args.purge:
                for name in files:
                    os.remove(os.path.join(UPLOADS, name))
            else:
                arc = os.path.join(backup, "uploads")
                os.makedirs(arc, exist_ok=True)
                for name in files:
                    shutil.move(os.path.join(UPLOADS, name), os.path.join(arc, name))
                    moved += 1

        with conn:
            if "lottery_entries" in have:
                conn.execute("DELETE FROM lottery_entries")
            if "lottery_spins" in have:
                conn.execute("DELETE FROM lottery_spins")
            if "lottery_audit" in have:
                conn.execute("DELETE FROM lottery_audit")
            if "lottery_meta" in have:
                conn.execute("DELETE FROM lottery_meta")  # 预算上限/暂停/截止一并归零
            ucols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
            sets = ["alipay_qr=NULL", "alipay_at=NULL"]
            if "alipay_sha" in ucols:
                sets.append("alipay_sha=NULL")
            if "alipay_txt_sha" in ucols:
                sets.append("alipay_txt_sha=NULL")  # 内容指纹一并归零
            if "lottery_lock" in ucols:
                sets.append("lottery_lock=NULL")  # 重复码锁盘一并解除
            conn.execute("UPDATE users SET " + ", ".join(sets))

        left = conn.execute("SELECT COUNT(*) c FROM lottery_entries").fetchone()["c"] \
            if "lottery_entries" in have else 0
        left += conn.execute("SELECT COUNT(*) c FROM lottery_spins").fetchone()["c"] \
            if "lottery_spins" in have else 0
        print("清场完成：剩余记录 %d 条。" % left)
        print("快照备份：%s" % os.path.join(backup, "snapshot.json"))
        if args.purge:
            print("收款码图已永久删除（%d 张）。" % len(files))
        else:
            print("收款码图已归档 %d 张：%s" % (moved, os.path.join(backup, "uploads")))
        print("服务无需重启，页面刷新即见空场。")
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())