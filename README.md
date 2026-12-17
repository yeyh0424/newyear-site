# newyear-site · 新年祝福灯墙站

> 仿圣诞树祝福站的新年主题站：登入创建自己的灯墙，好友免登入挂祝福，留言封存至 2027 跨年零点拆红包。
> A New-Year blessing-wall site: create your own lantern wall, friends hang blessings without login, messages time-locked until the 2027 New Year countdown.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-newyear.zzurvanaes.info-e63946)](https://newyear.zzurvanaes.info)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-%E6%A0%87%E5%87%86%E5%BA%93%E9%9B%B6%E4%BE%9D%E8%B5%96-3776ab)
![SQLite](https://img.shields.io/badge/DB-SQLite-003b57)

## 🌐 在线演示

**https://newyear.zzurvanaes.info** （注册 / 登入后创建自己的灯墙）

## ✨ 功能特性

- **每帐号多面灯墙**：登入后优先创建灯墙，「我的灯墙」列表管理，`/create` 随时再建
- **好友免登入**：凭 `/t/<8位灯墙号>` 链接直接挂祝福（🏮🧧🎆🐟✨ 五款挂饰），零门槛分享
- **跨年时间锁**：留言封存至 **2027-01-01 00:00（北京时间）**，服务端时间锁，主人也不例外；跨年零点拆红包
- **帐号安全**：PBKDF2 加盐哈希、改密后旧会话全失效（token_epoch）、连错 8 次锁 15 分钟、注册/建墙/挂饰 IP 冷却
- **主人管理**：帐号会话免密钥管理（亦兼容 16 位管理密钥，HMAC 令牌 2 小时）、删墙级联清理
- **分享体验**：OG 分享卡片、跨年 `.ics` 日历提醒（提前 15 分钟 VALARM）、`?poster=1` 自动生成海报
- **🎡 跨年幸运转盘**：注册后上传**支付宝收款码**解锁转盘，每人转一次必中奖；奖金 **¥100/50/20/10/5**，概率 **1%/14%/20%/20%/45%**（服务端 `secrets.SystemRandom` 加权抽取，转盘动画仅呈现结果，防篡改）
  - 转盘 **100 格与概率一一对应**（100×1 / 50×14 / 20×20 / 10×20 / 5×45），**连续色带宽度＝概率**（👑 金色细缝＝¥100），页面公示概率表；Canvas 零依赖绘制（金圈灯泡闪烁 + ease-out 落针 + 中奖金币弹窗）
  - 收款码图仅存站长本机 `data/uploads/`，仅站长会话可见，绝不出现在公开 API；站长台账按「应付金额」向对应收款码转账
  - ⚠️ 页面醒目提示：**只传「收款码」，切勿上传「付款码」**（付款码等同钱包付款权限）
  - 上传校验：PNG/JPG/GIF/WebP 文件头嗅探（拒 SVG）、≤2MB、base64 专用通道 ≤3MB、IP 冷却 10s；抽奖前可撤回（连码图删除），抽奖后收款码锁定待发放；首个注册帐号自动成为站长
- **🔑 站长管理台**（`/lottery/admin`，仅站长会话可达，其他人 302 回转盘页）：报名者卡片网格展示**收款码大图 + 昵称 + 中奖金额**；统计卡（报名 / 已抽 / 已返款笔数 / 待返款金额）、筛选（全部 / 已抽 / 未抽 / 待返款 / 已返款）+ 昵称搜索 + 金额排序、点击灯箱放大核对、奖金分布返款台账、一键导出 CSV（含返款状态与时间，本机生成不经服务端）；**💸 已返款标记**：站长转账后一键打标（可撤销纠错），返款状态仅站长可见、绝不出现在公开 API；页面 `noindex` 不被搜索引擎收录

## 🎆 视觉（2026-12-18 第三轮精绘）

- **场景**：精绘 SVG 灯笼墙（砖纹 + 立体光影 + 翘角飞檐**琉璃瓦当** + 对联「福启新岁 / 万事顺遂」+ 金框匾额 + 流苏灯笼 + **两挂鞭炮**）、每盏灯下**暖光池**、全墙**暗角纵深**、远/近双层星空、三层光晕月亮、祥云缓移、城市灯火天际线
- **动效**：三段式 canvas 烟花（升空拖尾 → 绽放 → 余烬飘落，`lighter` 加色光晕 + 30% 二次绽放）、SVG 孔明灯（火苗摇曳 + 远近视差）、挂饰金光晕 + 描金名牌 + 弹跳落挂、红包金祥云纹 + 金印双环 + 16 金粒迸发
- **海报**：**1080×1920** 竖版（金双线边框 + 四角祥云 + **拖尾烟花** + 孔明灯 + 书法标题 + 离线 QR + **剪纸风羊年徽记「丁未羊年」** + **海水江崖纹** + 纸纹颗粒 + 暗角，挂饰上限 40）
- **拆信**：信笺栏线纸纹 + 双层描金内框 + **火漆福印**（绳圈 + 多层立体阴影）+ 拆开后**光泽扫过**动画
- 全部动画支持 `prefers-reduced-motion` 降级；零外部资源请求（SVG data-uri / 内联）

## 🛠 技术栈

- **后端**：纯 Python 标准库（`http.server.ThreadingHTTPServer` + `sqlite3` WAL），**无任何第三方依赖**
- **前端**：原生 JS + CSS（`static/`），QR 由内置 `qrcode.js` 离线生成
- **部署**：仅绑 127.0.0.1:8804 + Cloudflare 命名隧道；静态资源指纹长缓存 + gzip + CSP + HSTS + http→308

## 🚀 本地运行

```bash
python server.py
# 打开 http://127.0.0.1:8804
```

首次运行自动在 `data/` 建库并生成密钥文件。

## 🧪 测试

`tests/` 共 **138 项**通过：smoke 19 + admin 24 + auth 26 + hardening 12 + **lottery 57**（注册登入 / 建墙 / 挂祝福 / 跨年时间锁 / 改密失效 / 删墙级联 / OG 卡片 / gzip / CSP / 限速锁定 / 收款码上传校验·撤回·每人一次 spin·站长台账·**管理台鉴权门 302**·**返款打标/撤销/鉴权/不泄漏公开**·**一键清场脚本**·**2 万次概率分布 ±2%**）。

> 测试使用一次性帐号；**每套之间建议重启服务**清除内存态 IP 冷却 / 锁定表。
> `test_lottery.py` 在临时目录起独立实例（port 8814，全新数据库），**不触碰生产抽奖状态**，跑完自清理。

## 🧹 活动清场工具

正式上线前一键清空全部抽奖数据（**帐号 / 灯墙 / 祝福留言不动**）：

```bash
python -X utf8 reset_lottery.py          # 交互输入 YES 确认后清空
python -X utf8 reset_lottery.py --yes    # 免确认（自动化）
python -X utf8 reset_lottery.py --yes --purge  # 连收款码图永久删除
```

Windows 可直接双击 `reset-lottery.bat`。安全设计：清空前自动把记录快照成 JSON、收款码图**归档**到 `data/backups/lottery-clear-<时间戳>/`（可回滚；`--purge` 才永久删图）；非交互环境未输 YES 一律取消不动数据；SQLite WAL 下服务运行中可直接执行，**无需重启**。

## 🔒 安全说明

- 密码 PBKDF2 100k 次加盐哈希；管理密钥运行时随机生成（`data/admin-secret.key`，**不入库**）
- 仓库不含 `data/`（数据库 / 密钥 / **收款码 uploads/**）与 `logs/`；在线站的真实祝福留言与收款码图不随仓库分发
- 收款码图仅站长会话可读（`/api/lottery/qr/<uid>` 鉴权），公开状态只含昵称与报名数

## 📄 License

[MIT](LICENSE) © 2026 叶宥宏 (yeyh0424)