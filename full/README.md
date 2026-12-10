# Discord 综合管理系统

一个部署在 **Cloudflare Workers** 上的 Discord 服务器管理平台，让服务器内多个管理员的信息互通，并向全体成员公示封禁记录。

**域名**：`https://fs.achenyan.xyz`

## 功能

### 面向全体成员（无需登录）
- **处罚公示栏**：公开展示全部处罚记录（踢出 / 警告 / 禁言 / 拔除身份组 / 自定义，含历史），每条显示用户名、处罚项明细（类型+时长）、原因、时间、操作人、状态（生效中 / 已到期待确认 / 已自动结束 / 已结束 / 已撤销）
- **点击任意用户卡片 → 弹出该用户的全部历史处罚档案**（含统计与时间线）
- 支持按用户名 / ID 搜索、按类型筛选，每 30 秒自动刷新
- 已过期的「警告」会自动结束并从公示栏消失（无需人工处理）
- **股票行情页**：`/gupiao/` 展示资历证券走势图、新闻滚动条、当前价格与手续费，每 30 秒自动刷新

### 面向管理员（右上角「管理员登录」→ Discord OAuth）
- **用户查询**：输入用户名 / ID → 综合档案（全部处罚时间线 + 统计）
- **处罚记录**：新增 / 确认结束 / 撤销 / 删除（owner）处罚记录，**一条记录支持多类型叠加并各自填写时长**（如"禁言 24小时 + 拔除身份组 12小时"），类型包含踢出 / 警告 / 禁言 / 拔除身份组 / 自定义（可自由输入类型名），可按类型、状态、用户筛选
- **警告自动结束**：警告类处罚到达设定时长后自动结束，无需管理员手动确认；选择"永久"则不过期
- **拔除身份组联动 Bot**：给出"拔除身份组"处罚时，配置了 Bot 后将自动移除指定的身份组，并给该用户添加「违例者特供」身份组（可在处罚项里分别填写两个角色 ID，留空则用环境变量默认值）
- **状态流转**：生效中 →（时长到期）→ 已到期待确认 →（管理员手动确认）→ 已结束；警告则自动转已自动结束；另有已撤销
- **默认排序**：生效中 → 已到期待确认 → 已结束/已自动结束 → 已撤销，每档内按时间倒序
- **管理员管理**（owner）：白名单增删、角色分配
- **操作日志**：所有管理员的每一步操作实时互通（含身份组自动操作结果）
- **Webhook 通知**：处罚新增 / 结束 / 撤销自动推送到 Discord 管理频道

### 资历系统
- **签到**：`/签到` 每日签到得资历，支持首签奖励、活动签到加成、延迟收益卡结算
- **抽奖**：`/抽奖 [count]` 拼手气抽奖，支持多抽、按权重概率抽取、中奖公告；后台提供「高级模式」饼图，可直接改权重即时查看概率变化
- **商店**：`/商店` 分页浏览、按钮购买、库存与限购、补货、拖动排序；支持身份组商品与延迟收益卡（每日收益结算）
- **荣誉柜**：`/荣誉柜` 查看并穿戴获得的身份组，同时只能穿一个；支持特权身份组自由穿脱、每页 5 个分页
- **发红包**：`/发红包` 拼手气红包，公开可见，带「抢红包」「查看领取详情」按钮；手气王可获得限时身份组；12 小时未领完自动退款
- **任务**：日榜前 N 名作者自动发放资历；支持热度机器人手动推送进入「待人工确认」后由管理员确认结算
- **限时活动**：按活动期统计抽奖时长排名并结算奖励
- **逐人权限**：owner 可为每个管理员分别勾选权限（查看板块 / 测试模式 / 商店 / 抽奖奖品 / 限时活动 / 任务 / 热度推送 / 失败待办 / 修改配置），未勾选即无权限，新增功能默认不开放

### 股票系统
- **行情控制**：黑底坐标系走势图（红线上涨 / 绿线下跌，左侧价值刻度、下方时间轴、地平线基准），支持输入 `+/-数字` 推进、回滚一次、手续费比例、做空配置与观望设置
- **做多**：`/股票建仓 方向:做多` 买入、`/股票结算 方向:做多` 卖出；买入免手续费，卖出按比例收取（手续费向下取整）
- **做空**：`/股票建仓 方向:做空` 保证金开空、`/股票结算 方向:做空` 平仓；保证金比例与三段阶梯平仓费率可配置，价格上升触发爆仓强平
- **观望**：`/股票观望` 查看做空者名单（保证金、爆仓点、已下注人数）或对做空者下注；`/股票信息` 行情摘要、`/股票攻略` 分页玩法说明
- **新闻**：涨跌与手续费调整可附带新闻，游客页滚动展示，供后续玩法适配


## 技术架构

```
fs.achenyan.xyz ──► Cloudflare Workers ──► D1 (SQLite)
      │                    │
      │                    └──► Discord Webhook → 管理频道
      └──► 静态资源 (Workers Assets)
```

- 后端：TypeScript（零依赖，自建轻量路由）
- 数据库：Cloudflare D1（SQLite）
- 前端：原生 HTML/CSS/JS（无构建步骤）
- 认证：Discord OAuth2 + HMAC 签名 Cookie（无状态会话）
- **引导机制**：首次部署后，第一个 OAuth 登录者自动成为 `owner`

## 本地开发

`wrangler.toml` 已内置 `[vars]` 本地开发占位值（生产部署时会被 `wrangler secret put` 的 Secret 覆盖），直接运行即可：

```bash
npm install
# 本地初始化数据库（schema.sql 为幂等，不会删除已有数据）
npm run db:init:local
# 需要清空本地数据重来：
# npm run db:reset:local
# 本地运行
npm run dev
```

本地访问 <http://localhost:8787>。注意：本地 OAuth 回调地址是 `https://fs.achenyan.xyz/api/auth/callback`（由 `ORIGIN` 控制，默认线上域名），要本地完整跑通登录，需在 Discord 应用回调中临时加 `http://localhost:8787/api/auth/callback`，并用 `npx wrangler secret put ORIGIN` 把 `ORIGIN` 设为 `http://localhost:8787`（生产部署后记得删掉）。

## 部署到生产（一次性步骤）

### 1. 创建 Discord 应用
1. 打开 <https://discord.com/developers/applications> → New Application
2. 进入 **OAuth2** 页面：
   - 记下 **Client ID** 和 **Client Secret**
   - 在 Redirects 中添加：`https://fs.achenyan.xyz/api/auth/callback`
3. **Scopes** 勾选 `identify`（无需 bot 权限，不是 Bot 应用）

### 2. 创建管理频道 Webhook
1. 在 Discord 服务器创建一个管理频道（如 `#管理日志`）
2. 频道设置 → 集成 → Webhooks → 新建
3. 复制 Webhook URL

### 3. 登录 Cloudflare 并创建数据库
```bash
wrangler login
wrangler d1 create discord-manage-db
```
把输出的 `database_id` 填入 `wrangler.toml`。

### 4. 初始化数据库
```bash
npm run db:init
```
> 已有旧库（v3）升级到 v4（新增拔除身份组角色字段）时，执行一次：
> `wrangler d1 execute discord-manage-db --remote --file=migration-v3-to-v4.sql`
> 全新库直接用 `schema.sql` 即可（已含新字段）。

### 5. 配置 Secrets
```bash
wrangler secret put DISCORD_CLIENT_ID      # Discord 应用 Client ID
wrangler secret put DISCORD_CLIENT_SECRET  # Discord 应用 Client Secret
wrangler secret put SESSION_SECRET         # 任意随机长字符串（用于签名会话）
wrangler secret put WEBHOOK_URL            # 管理频道 Webhook URL
# 可选：启用「登录即检测服务器权限、自动注册管理员」
wrangler secret put BOT_TOKEN              # Discord Bot Token
wrangler secret put GUILD_ID               # 目标服务器 ID
```

### 6. 部署
```bash
npm run deploy
```
部署时若提示确认自定义域名 `fs.achenyan.xyz`，在 Cloudflare 控制台确认即可（DNS 记录会自动/需手动添加 CNAME `fs` → 指向该 Worker，具体见控制台提示）。

### 7. 首次登录
1. 打开 `https://fs.achenyan.xyz`，点击右上角「管理员登录」
2. **第一个登录成功的 Discord 账号自动成为 owner**
3. owner 在「管理员」页添加其他管理员

> 说明：若不配置 `BOT_TOKEN` / `GUILD_ID`，除首位 owner 外，其他用户登录会得到「无管理权限」页，需由 owner 在「管理员」页手动添加；配置后则会按其服务器管理权限自动注册为 admin。

## 环境变量总表

| 变量 | 必填 | 说明 |
|---|---|---|
| `DISCORD_CLIENT_ID` | ✅ | Discord 应用 Client ID |
| `DISCORD_CLIENT_SECRET` | ✅ | Discord 应用 Client Secret |
| `SESSION_SECRET` | ✅ | 会话签名密钥（随机长字符串） |
| `WEBHOOK_URL` | ✅ | 管理频道 Webhook（不配置则无通知，功能不受影响） |
| `ORIGIN` | 本地 | 本地 dev 时填 `http://localhost:8787`，生产默认 `https://fs.achenyan.xyz` |
| `BOT_TOKEN` | 可选 | Discord Bot Token。配置后，非白名单用户登录会**自动检测服务器管理权限并注册为 admin**；同时也是「拔除身份组自动去/加角色」功能的执行凭据（需 Manage Roles 权限且机器人角色高于目标角色） |
| `GUILD_ID` | 可选 | 权限检测与身份组操作针对的 Discord 服务器 ID，配合 `BOT_TOKEN` 使用 |
| `UNROLE_ROLE_ID` | 可选 | 拔除身份组处罚的默认「要移除的角色 ID」（处罚项里未单独填写时使用） |
| `VIOLATOR_ROLE_ID` | 可选 | 拔除身份组处罚的默认「违例者特供角色 ID」（处罚项里未单独填写时使用） |

## API 一览

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/public/bans` | 公开 | 封禁公示栏（`?q=&page=&pageSize=`） |
| GET | `/api/auth/login` | 公开 | 跳转 Discord 授权 |
| GET | `/api/auth/callback` | 公开 | OAuth 回调 |
| GET | `/api/auth/me` | 公开 | 当前会话状态 |
| POST | `/api/auth/logout` | 公开 | 登出 |
| GET/POST | `/api/punishments` | 管理员 | 列表 / 新增（`items: [{type, duration, unit}]` 多选+时长） |
| POST | `/api/punishments/:id/revoke` | 管理员 | 撤销 |
| DELETE | `/api/punishments/:id` | owner | 物理删除 |
| GET | `/api/users/search?q=` | 管理员 | 用户搜索 |
| GET | `/api/users/:id` | 管理员 | 综合档案 |
| GET/POST | `/api/moderators` | 管理员/owner | 白名单列表 / 添加 |
| DELETE | `/api/moderators/:id` | owner | 移除管理员 |
| GET | `/api/audit` | 管理员 | 操作日志 |

## Bot Slash 指令：`/处罚`

Bot 通过 Discord **HTTP 交互端点**（`POST /api/discord/interactions`，Ed25519 验签）接收指令，无需常驻网关。

- **谁能用**：拥有「管理」或「版主」身份组的用户（在管理面板「设置」板块配置对应身份组 ID）；Bot 还会额外放行拥有 Discord「管理员」权限的人。未配置时回退为按名为「版主」的身份组匹配。
- **配置位置**：管理面板 → 设置（仅 owner）：可填「管理身份组 ID」「版主身份组 ID」「要移除的身份组 ID（两个）」「违例者身份组 ID」，保存后 Bot 立即读取生效。
- **用法**：
  ```
  /处罚 目标用户:<@用户>  处罚类型:<封禁/踢出/禁言/拔除身份组/警告>
        处罚持续时间:<单位：天，如 7；封禁填 0>  处罚原因:<...>  处罚附图:<图片，必填>
  ```
- **必填**：所有字段均为必填（附图必须上传；封禁的持续时间填 `0`）。
- **持续时间**：一律以「天」为单位（封禁填 0 表示永久）。
- **自动执行**：封禁→Discord 封禁（自动移出并禁止再加入）；踢出→踢出成员；禁言→设置超时（Timeout，最长 28 天）；拔除身份组→移除「设置」里配置的「要移除的身份组」，并按「违例者身份组」自动添加；警告→仅记录（按天数到期自动结束）。
- **拔除身份组定时恢复**：Bot 记录每条实际移除的身份组；当到达持续时间到期、或被管理员提前「结束 / 撤销」后，Cron 定时任务（每 5 分钟）会自动把原身份组加回、并移除「违例者身份组」。时长填 0（永久）则不自动恢复。
- **留档**：执行后在当前频道发送
  `处罚留档：<@用户> 因[处罚原因]，[类型][X天]，望各位引以为戒，具体处罚请打开[处罚公示栏](https://fs.achenyan.xyz)查看`
- **记录**：同时写入 D1（可在管理面板「处罚记录」与公示栏看到）。
- **初始化/重注册指令**：部署后访问 `GET /api/bot/setup`（幂等），会注册 guild 指令并把交互端点设为 `${ORIGIN}/api/discord/interactions`。

> 说明：数据模型无独立「封禁」类型，`封禁` 以「自定义(label=封禁)」存储并在界面显示为「封禁」。拔除身份组的「移除/违例者」身份组在管理面板「设置」里配置。

## 与热度查询机器人联动

本系统「任务」板块支持与 Discord 帖子热度查询机器人联动：

- 热度机器人每天 0 点日榜发布后，把前 N 名（含帖子作者 ID）经 HMAC-SHA256 签名推送到本系统接口；
- 本系统按「日榜前 N 名」任务自动给帖子作者发放资历，每人每任务每天最多一次；
- 手动推送（热度机器人的 `/heat push`）只登记为「待人工确认」，由管理员在后台确认后才结算；
- 推送内容仅包含帖子 ID、标题、热度与作者数字 ID，不含消息正文。

热度查询机器人仓库：<https://github.com/Achenyan/discord-heat-bot>

---

## 常见问题

- **如何更换 owner**：当前无法直接转让，需 owner 用 `wrangler d1 execute` 手动更新角色：
  ```bash
  wrangler d1 execute discord-manage-db --command "UPDATE moderators SET role='owner' WHERE discord_id='新ownerID'; UPDATE moderators SET role='admin' WHERE role='owner' AND discord_id!='新ownerID'"
  ```
- **移除管理员后**：其会话立即失效（每次请求都校验白名单）
- **Webhook 没收到通知**：检查 `WEBHOOK_URL` 是否已配置，通知失败不影响记录写入
