# Discord 单 Bot 版（本地应急）

一个**独立运行的 Discord 机器人**，不依赖 Cloudflare / 网站 / D1。适合云服务器遭受攻击时，部署在本地或另一台机器上继续执行处罚。

- 使用 **discord.js + Gateway 常驻连接**（与全量版的 HTTP 交互不同，本版是真正“在线”的机器人）。
- 处罚记录与恢复计划保存在本地 `data/db.json`。
- 到期的「拔除身份组」会自动恢复（每 60 秒检查一次）。

## 功能
- `/处罚` 斜杠指令（字段：目标用户 / 处罚类型 / 持续时间(天) / 原因 / 附图）
- 处罚类型对应动作：封禁、踢出、禁言(Timeout)、拔除身份组(移除+加违例者)、警告(仅记录)
- 权限：拥有「管理」或「版主」身份组，或 Discord 管理员
- 自动发送「处罚留档」消息（含公示栏超链接、附图）
- 拔除身份组到期 / 结束 / 撤销后自动恢复原身份组

## 目录
```
bot-only/
├─ src/index.js            # 机器人主程序
├─ config/roles.example.json  # 身份组配置模板（复制为 roles.json 填写）
├─ .env.example            # Token / 服务器ID / 站点地址模板
├─ start.bat / start.ps1 / start.sh   # 一键启动脚本
└─ data/                   # 运行时数据（db.json，自动生成）
```

## 快速开始
1. 安装 **Node.js ≥ 18**。
2. 复制 `.env.example` → `.env`，填写：
   - `DISCORD_TOKEN`：机器人 Token（Discord 开发者后台 → Bot）
   - `CLIENT_ID`：应用 ID
   - `GUILD_ID`：目标服务器 ID
   - `SITE_URL`：处罚公示栏网址（留档超链接用）
3. 复制 `config/roles.example.json` → `config/roles.json`，填写身份组 ID：
   - `adminRoleId`：管理身份组 ID（可执行 /处罚）
   - `modRoleId`：版主身份组 ID（可执行 /处罚）
   - `removeRoleIds`：拔除身份组时要移除的身份组（可两个）
   - `violatorRoleId`：拔除时自动添加的「违例者」身份组
4. 一键启动：Windows 双击 `start.bat`；Linux/macOS 运行 `./start.sh`（或 `start.ps1`）。
   脚本会自动检测环境、`npm install`、生成缺失的配置文件，然后启动。

## 机器人需要的权限
在 Discord 开发者后台 → Bot / 或服务器角色中，给机器人：
- **封禁成员 / 踢出成员 / 超时成员 / 管理身份组 / 发送消息 / 嵌入链接 / 查看频道**
- 或直接给「管理员(Administrator)」
- 且机器人自身身份组**位置要高于**目标成员与要操作的身份组
- （本版用 Gateway 连接，无需开启 Message Content 等特权 Intent；只需 `Guilds`）

## 说明
- 禁言用 Discord 原生 Timeout，**到期由 Discord 自动解除**。
- 永久处罚（时长填 0 或封禁）不会自动恢复。
- 用户若已离开服务器，恢复加角色会失败（记日志，不阻断）。

## 许可证
GPL-3.0-or-later
