# Discord 综合管理（Discord Manage）

> 一个 Discord 服务器综合管理与处罚公示系统。包含 **全量部署版**（Cloudflare Workers + D1 + 网页管理面板 + Bot）与 **单 Bot 版**（独立本地运行，用于应急）。

> 版本：**v1.3.0** ｜ 许可证：**GPL-3.0-or-later**

<!-- TODO(作者): 在此补充项目简介、截图、徽章、社群链接等 -->

---

##  两个版本

| 版本 | 适用场景 | 组成 |
|---|---|---|
| **[全量部署版](./full)** | 常规生产 | Cloudflare Workers + D1 数据库 + 网页管理面板 + 处罚公示栏 + Discord Bot（HTTP 交互） |
| **[单 Bot 版](./bot-only)** | 云服务器受攻击时的本地应急 | 仅一个独立 Discord Bot（discord.js + Gateway），无需网站/数据库服务器 |

---

##  目录结构

```
.
├─ full/        全量部署版（Cloudflare Workers 项目）
├─ bot-only/    单 Bot 版（本地独立运行）
├─ LICENSE      GPL-3.0
└─ README.md
```

---

##  全量部署版（full/）
1. 准备工作：安装 Node.js，注册 Cloudflare 账号，创建 Discord 应用与 D1 数据库。
2. 进入 `full/`，复制 `.dev.vars.example` 为 `.dev.vars` 并填写。
3. 本地一键启动：双击 `start-local.bat`（或 `start-local.ps1`）。
4. 生产部署：配置 Secrets → `wrangler deploy`。详见 [full/README](./full/README.md)。

<!-- TODO(作者): 补充详细的部署步骤、环境变量表、费用说明等 -->

---

##  单 Bot 版（bot-only/）
1. 进入 `bot-only/`，安装 Node.js ≥ 18。
2. 复制 `.env.example` → `.env`，填写 `DISCORD_TOKEN` / `CLIENT_ID` / `GUILD_ID` / `SITE_URL`。
3. 复制 `config/roles.example.json` → `config/roles.json`，填写身份组 ID。
4. 一键启动：`start.bat`（Windows）/ `./start.sh`（Linux/macOS）。
详见 [bot-only/README](./bot-only/README.md)。

---

##  功能概览

### 处罚与公示
- 处罚公示栏（公开、搜索、按类型筛选、自动刷新）
- 用户档案与处罚时间线
- 处罚记录：封禁 / 踢出 / 禁言 / 拔除身份组 / 警告（多类型叠加、各自时长）
- `/处罚` 斜杠指令（自动执行 + 留档）
- 拔除身份组到期/结束/撤销后 **自动恢复**身份组
- 限时处罚到期 **自动结束**（无需人工确认）
- 管理员白名单、操作日志、Webhook 通知
- 管理面板「设置」配置各身份组 ID
- `/申诉` 斜杠指令，允许服务器成员公投解决问题

### 资历系统
- `/签到`：每日签到得资历，支持首签奖励、活动加成、延迟收益卡结算
- `/抽奖`：按权重抽取奖品，支持多抽、中奖公告；后台高级模式提供概率饼图与即时权重调整
- `/商店`：分页浏览、库存与限购、补货、拖动排序，支持身份组商品与延迟收益卡
- `/荣誉柜`：查看并穿戴获得的身份组（同时只能穿一个），支持特权身份组自由穿脱
- `/发红包`：拼手气红包，公开可见，手气王限时身份组，12 小时未领完自动退款
- 任务系统：日榜前 N 名作者自动发放资历，支持手动推送待人工确认
- 限时活动：按活动期抽奖时长排名并结算奖励
- 逐人权限：owner 可为管理员逐项勾选权限，未勾选即无权限

### 股票系统
- 管理端行情控制：黑底坐标走势图（红涨绿跌）、`+/-数字` 推进、回滚一次、手续费与做空/观望配置
- `/股票信息`、`/股票攻略`（分页说明）、`/股票建仓`（做多/做空）、`/股票结算`（卖出/平仓）
- `/股票观望`：查看做空者（保证金、爆仓点、已下注人数）并对做空者下注
- 游客端行情页 `/gupiao/`：走势图、新闻滚动条、当前价格与手续费

### 与热度机器人联动
- 支持 [Discord 帖子热度查询机器人](https://github.com/Achenyan/discord-heat-bot) 每天推送日榜前 N 名，自动为帖子作者发放资历；手动推送进入「待人工确认」再结算


<!-- TODO(作者): 补充更详细的功能说明与截图 -->

---

##  相关项目

- [Discord 帖子热度查询机器人](https://github.com/Achenyan/discord-heat-bot)：论坛帖子热度榜单，可与本系统的「任务」板块联动发放资历。

---

##  技术栈
- 全量版：TypeScript / Cloudflare Workers / D1 / 原生前端
- 单 Bot 版：Node.js / discord.js

---

##  贡献

开发者：Achenyan

---

##  许可证
本项目基于 **GNU General Public License v3.0 or later** 开源，详见 [LICENSE](./LICENSE)。

---

##  免责声明
本项目仅供学习与自建服务器管理使用。使用产生的任何后果由使用者自行承担。

<!-- TODO(作者): 按需完善免责声明 -->
