# Discord 综合管理（Discord Manage）

> 一个 Discord 服务器综合管理与处罚公示系统。包含 **全量部署版**（Cloudflare Workers + D1 + 网页管理面板 + Bot）与 **单 Bot 版**（独立本地运行，用于应急）。

> 版本：**v1.0.0** ｜ 许可证：**GPL-3.0-or-later**

<!-- TODO(作者): 在此补充项目简介、截图、徽章、社群链接等 -->

---

## ✨ 两个版本

| 版本 | 适用场景 | 组成 |
|---|---|---|
| **[全量部署版](./full)** | 常规生产 | Cloudflare Workers + D1 数据库 + 网页管理面板 + 处罚公示栏 + Discord Bot（HTTP 交互） |
| **[单 Bot 版](./bot-only)** | 云服务器受攻击时的本地应急 | 仅一个独立 Discord Bot（discord.js + Gateway），无需网站/数据库服务器 |

---

## 📦 目录结构

```
.
├─ full/        全量部署版（Cloudflare Workers 项目）
├─ bot-only/    单 Bot 版（本地独立运行）
├─ LICENSE      GPL-3.0
└─ README.md
```

---

## 🚀 全量部署版（full/）
1. 准备工作：安装 Node.js，注册 Cloudflare 账号，创建 Discord 应用与 D1 数据库。
2. 进入 `full/`，复制 `.dev.vars.example` 为 `.dev.vars` 并填写。
3. 本地一键启动：双击 `start-local.bat`（或 `start-local.ps1`）。
4. 生产部署：配置 Secrets → `wrangler deploy`。详见 [full/README](./full/README.md)。

<!-- TODO(作者): 补充详细的部署步骤、环境变量表、费用说明等 -->

---

## 🤖 单 Bot 版（bot-only/）
1. 进入 `bot-only/`，安装 Node.js ≥ 18。
2. 复制 `.env.example` → `.env`，填写 `DISCORD_TOKEN` / `CLIENT_ID` / `GUILD_ID` / `SITE_URL`。
3. 复制 `config/roles.example.json` → `config/roles.json`，填写身份组 ID。
4. 一键启动：`start.bat`（Windows）/ `./start.sh`（Linux/macOS）。
详见 [bot-only/README](./bot-only/README.md)。

---

## 🧩 功能概览

- 处罚公示栏（公开、搜索、按类型筛选、自动刷新）
- 用户档案与处罚时间线
- 处罚记录：封禁 / 踢出 / 禁言 / 拔除身份组 / 警告（多类型叠加、各自时长）
- `/处罚` 斜杠指令（自动执行 + 留档）
- 拔除身份组到期/结束/撤销后 **自动恢复**身份组
- 限时处罚到期 **自动结束**（无需人工确认）
- 管理员白名单、操作日志、Webhook 通知
- 管理面板「设置」配置各身份组 ID

<!-- TODO(作者): 补充更详细的功能说明与截图 -->

---

## 🛠 技术栈
- 全量版：TypeScript / Cloudflare Workers / D1 / 原生前端
- 单 Bot 版：Node.js / discord.js

---

## 🤝 贡献
欢迎提交 Issue / Pull Request。

<!-- TODO(作者): 编写贡献指南 -->

---

## 📄 许可证
本项目基于 **GNU General Public License v3.0 or later** 开源，详见 [LICENSE](./LICENSE)。

---

## ⚠️ 免责声明
本项目仅供学习与自建服务器管理使用。使用产生的任何后果由使用者自行承担。

<!-- TODO(作者): 按需完善免责声明 -->
