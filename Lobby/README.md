# Lobby — 游戏大厅（常驻基建）

为所有游戏提供身份、房间、匹配与实时通讯转发，让游戏不必自建大厅、联机与通讯逻辑。

> **架构依据**：不变量、判决权席位模型、升级路径见 [ARCHITECTURE.md](./ARCHITECTURE.md)。本文档只管操作。

## 定位

- **常驻**：一次构建部署后长期运行，是本仓库唯一的后台服务组件。
- **契约统一、实现解耦**：游戏只依赖 SDK（`frontend/packages/game-sdk`），不感知服务器内部结构；玩法模拟永远在游戏侧，大厅只负责"把人聚齐、把消息送到"。
- **新游戏接入标准**：实现 3 个钩子（取身份、报成绩、可选开启实时会话），不改大厅代码。

## 结构

```
Lobby/
├── backend/                 # Rust workspace（Axum）
│   ├── gateway/             # 入口服务：REST (/health, /api/games) + WebSocket (/ws)，端口 7080
│   ├── protocol/            # 消息协议定义（WSMessage / MessageType 等）
│   └── utils/
└── frontend/                # React + Vite
    ├── src/                 # 大厅 UI + 内置体感游戏（first-party）
    ├── apps/portal/         # 大厅 Vite 入口（:3000，渲染 ../src 的 App）
    ├── apps/games/paddle-snacks/
    └── packages/
        ├── game-sdk/        # 游戏接入 SDK：WS 客户端 + 协议 TS 类型（单源）
        └── ui/
```

## 快速开始

```bash
# 后端网关 (http://0.0.0.0:7080)
cd backend
cargo run -p gateway

# 前端门户 (http://localhost:5178)
cd frontend
npm install
npm run dev        # /api 与 /ws 已代理到 localhost:7080
```

## 通信协议

WebSocket 消息结构（Rust 侧权威定义在 `backend/protocol/src/lib.rs`，TS 侧对齐在 `frontend/packages/game-sdk/src/index.ts`，两侧保持一致）：

```jsonc
{
  "msg_type": "join_game",
  "player_id": null,       // 中继类消息由服务端填上发送者 id
  "payload": {}
}
```

| 消息 | 方向 | 语义 |
|------|------|------|
| `ping` / `pong` | C→S / S→C | 心跳，pong 原样回带 payload 供客户端算延迟 |
| `join_game` | C→S | 进房 `{player_name, game_type, max_players?}`；分配未满房间或新建（容量 1-8，默认 4，由建房者指定） |
| `join_room` | C→S | 定向加入 `{room_id, player_name}`（大厅实时房间的加入按钮）；房间不存在/已满回 error |
| `match_found` | S→C | 回给本人：`{room_id, player_id, players, max_players}` |
| `peer_joined` / `peer_left` | S→C | 房内其他人进/出通知 |
| `room_state` | S→C | 全量花名册广播，每次成员变动推送 |
| `player_action` | C→S | 输入上行，大厅原样转发给房内其他人（`peer_action`，带来源 id） |
| `game_state` | C→S | 快照广播（权威主机用），原样转发（带来源 id） |
| `chat` | C→S | 转发（带来源 id） |
| `leave_game` | C→S | 退房；房空即解散 |
| `error` | S→C | `{code, message}` |

REST：`GET /health`、`GET /api/games`、`GET /api/rooms`（当前房间与人数）。

**大厅是哑中继**：不存储任何玩法状态，消息到齐只做转发——模拟与判定永远在游戏侧。

## 账号系统（SQLite）

数据文件：`Lobby/backend/data/mygames.db`（自动创建，已 gitignore）。
密码 argon2 散列；会话令牌 64 位十六进制，7 天有效。

| 接口 | 说明 |
|------|------|
| `POST /api/auth/register` | `{username, password}`，用户名 2-20 字符（中文/字母/数字/下划线），密码 ≥6 位 |
| `POST /api/auth/login` | 返回 `{token, user_id, username, expires_at}` |
| `POST /api/auth/logout` | 作废会话（Bearer 令牌） |
| `GET /api/auth/me` | 校验令牌，返回当前用户；未登录 401 |
| `POST /api/scores` | 可带 Bearer 令牌，成绩关联账号并**持久化入库** |
| `GET /api/leaderboard?game_type=X` | 从 SQLite 读取前 10 名 |

前端登录态存 localStorage（`mygames_token`），Header 显示账号芯片与退出按钮；
登录后玩家名自动使用账号名，游戏成绩自动入库。

## 游戏目录（数据化）

游戏目录存在 SQLite `games` 表，**上架不再需要改大厅代码**：

| 接口 | 说明 |
|------|------|
| `GET /api/games` | 全部已上架游戏（内置种子 + 自助登记） |
| `POST /api/games/submit` | 自助登记外部单机游戏：`{id(小写slug), name, url, icon?, players?, color1?, color2?, cats?, description?, instructions?, allowScores?}`，字段服务端校验；**管理员提交即时上架，其他人进入待审队列** |
| `GET /api/admin/games` | 管理员审核台（待审优先 + 全部记录） |
| `POST /api/admin/games/:id/review` | 审核动作 `{action: approve\|reject\|offline\|restore, note?}`：通过 / 驳回 / **下架** / 重新上架 |
| `POST /api/admin/games/:id/delete` | 管理员彻底删除（有成绩关联时拒绝，防数据断链） |
| `GET /api/mine/games` | 提交者查询自己的游戏与审核状态 |
| `POST /api/mine/games/:id` | 作者自助操作 `{action: edit\|unpublish\|republish\|remove\|restore}` |

**审核状态机**：`pending`(待审) → `approved`(已上架) → `offline`(已下架)；`rejected`(已驳回) / `deleted`(已移除)。
治理边界：**改 URL 回待审**（平台不替作者担保新地址）；**管理员强制下架的作品作者不能自行恢复**
（`offlined_by_admin` 标记）；作者可自行编辑/下架/移除（自主权）。

### 成绩上报：四道闸门（保护大厅写入）

成绩必须依赖大厅记录，因此写入受四道闸门约束，缺一不写：

| 闸门 | 位置 | 默认 | 说明 |
|------|------|------|------|
| ① 玩家开关 | 游戏内 ⚙️ 设置（`games/kit/scoreReport.ts`） | **关** | 不开则一个字节都不发 |
| ② 作品开关 | 开发者登记表单 / 作品卡编辑 | 关（内置游戏开） | 作品未开启 → 服务端拒收 |
| ③ 平台总闸 | 环境变量 `SCORES_ENABLED=0` | 开 | 过载应急一键停写 |
| ④ 写入减量 | 服务端 | — | 同人同游戏**只留最好成绩**（UPSERT）+ 30s 限流 |

客户端只在**一局结束时上报一次**（会话内最佳分），不逐帧刷。

前端入口：**开发者中心 `/developer`**（Header 头像进入，或登录后从用户中心）——
同一页面集成：开发者 Key 生成/轮换 · 部署时 CLI 注册（下载 register.mjs + meta 示例）·
在线登记表单（提交审核）· 我的提交状态。
**准入规则**：管理员提交即时上架；其他人提交进入待审队列，经 `/admin` 审核台放行（平台首个注册的账号自动成为管理员；
也可用运维工具 `cargo run -p gateway --bin admin -- grant-admin <用户名>` 提权）。

**CLI 部署注册**（开发者中心 `/developer` 生成 Key 后）：

```bash
curl -O http://<lobby>/register.mjs          # 注册脚本（零依赖，Node ≥18）
node register.mjs ./game.meta.json --lobby http://<lobby> --key dk_xxx
```

策略（服务端执行）：新 id 进审核队列；本人重注册=更新元数据；**URL 变更回待审**；他人 id 拒绝。
联机对战与成绩上报仍是选做的高级包（SDK / 嵌入契约，见下）。

## 游戏接入指南

游戏注册表：`frontend/src/games/registry.ts`（内置 + 外接两种类型）。接入分两条路：

### 路线 A：内部游戏（SPA 内路由，要联机）

用 `@lobby/game-sdk`（`frontend/packages/game-sdk`）：

```ts
import { LobbyClient } from '…/packages/game-sdk/src'

const client = new LobbyClient()          // 默认连同源 /ws（开发走 vite 代理）
client.on('match_found',  (info) => console.log(info.room_id, info.players))
client.on('peer_action',  ({ from, payload }) => game.applyRemoteInput(from, payload))
client.on('peer_left',    ({ player_id }) => game.removeRemotePlayer(player_id))
client.connect()
client.joinGame('your-game', { playerName: 'Alice', maxPlayers: 2 })

client.sendAction({ move: 'left', power: 0.7 })   // 输入上行
client.sendState({ tick: 42, ball: {...} })       // 快照广播（权威主机）
```

或直接用 zustand 工厂：`createLobbyStore()` → `useGameStore`。
游戏内参考实现：**PoseSnake 3D**（`games/kit/multiplayer.ts` 会话层 + `PoseSnake2.tsx` —— 主机权威、快照 15Hz、转向输入上行，开局面板勾选联机即走大厅房间）

### 路线 B：外部独立游戏（iframe 嵌入契约，PingpongGame 走这条）

独立站点也能进大厅——**不需要改游戏的技术栈，甚至一行不改也能进**（只是没有身份/成绩）：

1. 在 `registry.ts` 注册：`{ kind: 'external', url: 'http://localhost:5180', ... }`
2. 玩家点击卡片 → `/games/ext/:id` → iframe 承载，整页跳转（外接页不带 COEP，见下）
3. （推荐）游戏侧加一行接入脚本，获得身份注入与成绩回传：

```html
<script src="http://<lobby-host>/lobby-embed.js"></script>
<script>
  // LobbyEmbed.player.name 是大厅注入的玩家名；对局结束时报成绩：
  LobbyEmbed.reportScore(finalScore)
</script>
```

**嵌入契约（postMessage，双向）**：

| 方向 | 消息 | 语义 |
|------|------|------|
| 大厅 → 游戏 | `{type:'lobby:hello', game_id, player_name}` | 身份注入（iframe onLoad 与收到 ready 时各发一次，另附 `?player=` 查询参数） |
| 游戏 → 大厅 | `{type:'lobby:ready'}` | 游戏就绪（lobby-embed.js 自动发） |
| 游戏 → 大厅 | `{type:'lobby:score', score}` | 成绩上报 → 大厅落库 `/api/scores` |

活文档/参考实现：`frontend/public/embed-demo.html`（大厅里点"嵌入示例"即可看到全流程）。

### COEP 说明（重要）

体感游戏需要 `Cross-Origin-Embedder-Policy: require-corp`（MediaPipe 的跨源隔离），
但它会拦截不带 CORP 头的跨源 iframe。因此：

- 开发：`vite.config.ts` 的 `coepPerRoute()` 插件对 `/games/ext/*` 不注入 COEP，其余路由照旧；
- 外接游戏页必须**整页跳转**进入（SPA 内导航不会重新取文档，隔离态洗不掉）；
- 生产 nginx 部署时需同样按 `location /games/ext` 分流（不加 COEP 头），其余 `add_header` 照旧。

## 已知状态 / 路线图

- [x] 目录化：大厅自包含于本文件夹，根目录不再承载任何构建配置
- [x] 真实房间生命周期（容量、分配、解散、掉线清理）——双客户端 E2E 全过
- [x] 输入上行 / 快照下行转发（哑中继模式）
- [x] game-sdk 收敛为唯一 WS 客户端（三份重复实现已合一）
- [x] portal 唯一入口（删除 apps/portal 重复入口，根 Vite :5178 即门户）
- [x] 成绩上报：`POST /api/scores` + `GET /api/leaderboard`（内存版，重启即清；持久化待 docker-compose 阶段）
- [x] **多人联机参考实现：PoseSnake 3D**：多条蛇同场（主机权威 + 花名册顺序自动迁移主机），
      走 @lobby/game-sdk 进房（匹配/房间列表 ?room= 直连两路）；旧 SnakeArena 代码在 git 历史
- [x] 大厅暗色街机主题 + 实时房间一键加入（`join_room` 协议 + `?room=` 参数，E2E 已验证）
- [x] 亮色 4399 风首页（分类筛选 + 紧凑瓦片墙 + 侧栏）与游戏详情页（`/game/:id`）
- [x] 账号系统：注册/登录/会话（SQLite + argon2），成绩持久化入库并关联账号
- [x] 游戏目录数据化：`GET /api/games` + 自助登记（`/submit-game` 表单），上架零代码
- [ ] docker-compose 常驻部署（含 nginx 的 /ws 反代 + 成绩持久化）
- [ ] 嵌入契约（iframe + postMessage 身份注入），供 PingpongGame 等外部独立游戏接入
- [ ] 房主中途离开的战局恢复策略（当前：接管者以最后快照续跑，已够用）
