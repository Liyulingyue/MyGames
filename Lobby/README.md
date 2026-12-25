# Lobby — 游戏大厅（常驻基建）

为所有游戏提供身份、房间、匹配与实时通讯转发，让游戏不必自建大厅、联机与通讯逻辑。

> **架构依据**：不变量、判决权席位模型、升级路径见 [ARCHITECTURE.md](./ARCHITECTURE.md)。本文档只管操作。
>
> **待办清单**：已识别的优化项与路线图集中在 [TODO.md](./TODO.md) —— 故意推迟，不是遗漏。

## 定位

- **常驻**：一次构建部署后长期运行，是本仓库唯一的后台服务组件。
- **契约统一、实现解耦**：游戏只依赖 SDK（`frontend/packages/game-sdk`），不感知服务器内部结构；玩法模拟永远在游戏侧，大厅只负责"把人聚齐、把消息送到"。
- **新游戏接入标准**：实现 3 个钩子（取身份、报成绩、可选开启实时会话），不改大厅代码。

## 结构

```
Lobby/
├── backend/                 # Rust workspace（Axum）
│   ├── gateway/             # 入口服务：REST + WebSocket (/ws)，端口 7080
│   ├── protocol/            # 消息协议定义（WSMessage / MessageType 等）
│   └── utils/
└── frontend/                # React + Vite（根 Vite :5178 即门户）
    ├── packages/game-sdk/   # 游戏接入 SDK：WS 客户端 + 协议 TS 类型（单源）
    └── src/
        ├── components/      # 平台组件库：Header / Layout / GameDock / RoomLobbyPanel
        ├── games/
        │   ├── catalog.ts   # 平台数据层：目录加载（/api/games）
        │   └── kit/         # 游戏侧共享运行时（Camera / 游戏循环 / 音效 /
        │                    #   姿态检测 Worker / 多人会话 / 成绩上报）
        └── pages/
            ├── games/       # 内置游戏本体（开机自带）
            └── (大厅页面)   # GameList / LobbyHub / UserCenter / Developer / AdminReview
```

**边界**：`components/` 与 `games/catalog.ts` 属平台；`games/kit/` 与 `pages/games/` 属游戏侧。
平台组件库不收任何游戏 UI（详见 [ARCHITECTURE.md](./ARCHITECTURE.md#前端代码边界平台层-vs-游戏侧)）。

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
| `join_game` | C→S | 进房 `{player_name, game_type, max_players?}`；分配未满房间或新建（容量 1-8，默认 4，由建房者指定；目录登记的多人上限会钳制） |
| `join_room` | C→S | 定向加入 `{room_id, player_name}`（大厅实时房间加入 / 凭房间号加入）；房间不存在/已满回 error |
| `create_room` | C→S | 显式建房 `{game_type, player_name, max_players?}`——跳过匹配复用，建房者即房主 |
| `set_room_public` | C→S | 房主设置房间可见性 `{public}`：false = 私密（不出现在房间列表，凭房间号仍可加入）；服务端校验房主身份 |
| `match_found` | S→C | 回给本人：`{room_id, player_id, players, max_players, public}` |
| `peer_joined` / `peer_left` | S→C | 房内其他人进/出通知 |
| `room_state` | S→C | 全量花名册广播（含 `public`），每次成员变动推送 |
| `player_action` | C→S | 输入上行，大厅原样转发给房内其他人（`peer_action`，带来源 id） |
| `game_state` | C→S | 快照广播（权威主机用），原样转发（带来源 id） |
| `chat` | C→S | 转发（带来源 id） |
| `leave_game` | C→S | 退房；房空即解散 |
| `error` | S→C | `{code, message}` |

REST：`GET /health`、`GET /api/games`、`GET /api/rooms`（当前房间与人数）、
`GET /api/rooms/:id`（单房间查询，含私密——凭房间号加入用）。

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
同一页面集成：开发者 Key 生成/轮换 · **粘贴 JSON 导入** · 部署时 CLI 注册
（下载 register.mjs + meta 示例）· 在线登记表单（提交审核）· 我的作品（编辑/下架/移除）。
**准入规则**：管理员提交即时上架；其他人提交进入待审队列，经 `/admin` 审核台放行（平台首个注册的账号自动成为管理员；
也可用运维工具 `cargo run -p gateway --bin admin -- grant-admin <用户名>` 提权）。

**CLI 部署注册**（开发者中心 `/developer` 生成 Key 后）：

```bash
curl -O http://<lobby>/register.mjs          # 注册脚本（零依赖，Node ≥18）
node register.mjs ./game.meta.json --lobby http://<lobby> --key dk_xxx
```

策略（服务端执行）：新 id 进审核队列；本人重注册=更新元数据；**URL 变更回待审**；他人 id 拒绝。
联机对战与成绩上报仍是选做的高级包（SDK / 嵌入契约，见下）。

### 四种登记方式（选一种）

| 方式 | 适合 | 操作 |
|------|------|------|
| **① 粘贴 JSON** | 有 game.meta.json，或让大模型生成一份 | 开发者中心「📋 粘贴 JSON 导入」→ 粘进去 →「解析并填入表单」→ 确认 → 提交审核 |
| ② 在线填表 | 手工登记 | 开发者中心「登记新游戏」表单直接填 |
| ③ CLI | 部署时自动登记 | `node register.mjs ./game.meta.json --lobby … --key dk_…` |
| ④ SDK / 脚本 | 集成进自己的构建流程 | `POST /api/games/submit`（带 `X-Dev-Key` 或登录令牌） |

**① 的 JSON 格式**（字段与表单一致）：

```json
{
  "id": "my-game",
  "name": "我的游戏",
  "url": "https://example.com/game",
  "icon": "🎮",
  "description": "一两句话介绍",
  "cats": ["外接", "休闲"],
  "instructions": ["玩法第一条", "玩法第二条"],
  "playerCounts": [1, 2],
  "allowScores": false
}
```

解析只做**填表**，填完仍可修改，确认无误再点「提交审核」——**JSON 导入是加速器，不是绕过审核的后门**。
解析器不做容错猜测（JSON.parse 失败就报错、字段缺失就留空）：格式由生成方保证。

> **给 AI 编程助手的提示词**：把本文「零安装接入」与「游戏接入指南」两节贴给大模型，
> 它就能生成可直接运行的接入代码——不需要装包、不需要读源码。
> 元数据 JSON 也可以让它一并生成，粘回开发者中心完成登记。

## 房间生命周期（联机标准流程）

```text
大厅 /lobby
  ├─ 「➕ 创建房间」→ 下拉选游戏 → 进游戏页 ?create=1
  │     └─ 建房 = create_room 协议（跳过匹配复用），建房者即房主 👑
  ├─ 房间列表「加入 →」→ 进游戏页 ?room=<id>
  └─ 「🔑 房间号」输入框 → GET /api/rooms/:id 解析 game_type → 进游戏页 ?room=<id>
                ↓
        【房间大厅】(平台阶段：Header 在场，纸面底，无游戏元素)
        玩家列表 · 准备徽章 · 可见性开关(仅房主) · 🚪 退出房间
                ↓  房主在全员准备后按「🚀 开局」
        【对局】(游戏阶段：Header 退场 → GameDock 小球回弹 → 游戏画面)
```

**可见性由房主控制**（不是默认行为）：公开 = 出现在大厅房间列表；私密 = 不上列表，
但**凭完整房间号仍可加入**（知道房间号本身就是准入凭证——房间号在房间大厅点击可复制）。

**房间大厅面板是平台组件**（`components/RoomLobbyPanel.tsx`），渲染在游戏页上：
同一条房间 WS 会话必须从大厅阶段活到对局结束，若做成独立页面，开局瞬间的跨页导航
会掐断房主连接导致空房间解散。画面归平台，会话承载归游戏页。

**准备与开局的协议**（哑中继，不动后端）：client 发 `player_action {t:'ready'}` →
房主聚合 ready 集合 → 1Hz 大厅广播 → 房主 `game_state {t:'start'}` → 全员同帧进对局。
中途加入者收到 `phase:'playing'` 的快照会**自动进场**。

## 零安装接入（复制粘贴即可）

不想装 npm、也没有构建工具？**两段文本，粘进你的游戏页面即可**——纯 HTML/JS 的游戏也能接入大厅。

> **协议只有一份源码**：`public/lobby.js` 与 `public/lobby-embed.js` 都是
> `packages/game-sdk/src/` 构建出来的产物（`npm run build` 自动生成，勿手改）。
> 改协议 = 改 SDK 源码，改一次所有接入方生效。

### 路线 A：独立站点（游戏自己连大厅）

> 这条路线供**自建 / 自部署**场景使用：游戏自己连大厅的 WebSocket，自己持有房间。
> 大厅侧的 WS 端点当前不鉴权 —— 该风险与加固方案属于**平台运维范畴**，
> 记录在管理台「平台风险与加固」与 ARCHITECTURE「现状盘点」，
> 由部署方（管理员）自行评估后启用。面向开发者的接入教程只提供路线 B。

**① 引入 SDK（零依赖单文件）**

```html
<script src="https://<lobby-host>/lobby.js"></script>
```

**② 接入代码**

```html
<script>
  const lobby = new Lobby.Game({
    gameId: 'my-game',        // 作品 id（与登记时一致）
    playerName: 'Alice',      // 省略则取 URL ?player=
    lobbyUrl: 'https://<lobby-host>',   // 跨源部署时必填；同源可省略
    devKey: 'dk_xxx',        // 用于登记归属
  })

  lobby.joinGame({ maxPlayers: 2 })          // 进房
  lobby.on('peer_action', ({ from, payload }) => {})  // 收别人输入
  lobby.on('game_state',  ({ from, payload }) => {})  // 收主机快照
  lobby.sendAction({ move: 'left' })         // 发你的输入
  // lobby.sendState({ tick: 42 })            // 发快照（仅主机）
  // lobby.reportScore(finalScore)            // 一局结束上报成绩
</script>
```

`lobby.js` 能力：`Lobby.Game`（协议层：connect / joinGame / joinRoom / createRoom /
setRoomPublic / sendAction / sendState / sendChat / on(event) / registerGame(meta)（用 JS
完成登记，免填表）/ reportScore / isHost() / me()）+
**`Lobby.RoomSession`**（房间域：进房 / 准备聚合 / 房主开局 / 可见性 / 退出，
与大厅内置游戏同一份实现，外部开发者不用自己写房间逻辑）。

### 路线 B：被大厅嵌入（大厅管房间）

游戏由大厅的 iframe 承载时用 `lobby-embed.js`：**房间会话由大厅持有**，
游戏只收对局消息——不用知道大厅地址，也不用实现准备/开局/可见性。

```html
<script src="https://<lobby-host>/lobby-embed.js"></script>
<script>
  LobbyEmbed.on('hello',  (p)       => console.log('我是', p.name))       // 身份注入
  LobbyEmbed.on('room',   (st)      => console.log('房间', st.roomId, st.count))  // 房间状态
  LobbyEmbed.on('begin',  (e)       => startMatch(e.isHost))              // 房主开局 → 开打
  LobbyEmbed.on('action', (e)       => applyRemote(e.payload))            // 对端输入
  LobbyEmbed.on('state',  (e)       => applySnapshot(e.payload))          // 主机快照
  LobbyEmbed.sendAction({ move: 'left' })     // 你的输入（→ 大厅 → 其他人）
  // LobbyEmbed.sendState({ tick: 42 })        // 快照（仅主机）
  // LobbyEmbed.reportScore(finalScore)        // 成绩上报
</script>
```

**开发者中心 `/developer` 的「快速接入」面板**实时生成上面片段（连同填好的元数据 JSON），
两条路线可切换——**或者把那段接入须知喂给大模型，让它生成含这两行的代码**。

**三个接入入口的分工**：

| 入口 | 适用 | 房间由谁持有 | 通道 |
|------|------|------|------|
| `lobby.js`（零依赖） | 独立站点，纯 HTML/JS，无构建 | 游戏自己（`Lobby.Game` / `Lobby.RoomSession`） | 直连 `/ws` |
| `@lobby/game-sdk`（npm） | 有构建工具的 TS/React 项目 | 同上 | 直连 `/ws` |
| `lobby-embed.js` | 游戏被大厅 **iframe 承载**（外接游戏） | **大厅**（游戏只管对局消息） | postMessage |

## 游戏接入指南

接入分两条路（目录是数据化的：**上架不需要改大厅代码**）：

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

**内置游戏的做法**（推荐照抄，`games/kit/useRoomSession` 是可直接复用的房间会话 Hook）：
声明 `useRoomSession({ gameId, maxPlayers, minPlayers })`，房间域（三路进房 / 房间大厅 /
准备聚合 / 可见性 / 退出 / 对方认输）全部内建，游戏只写对局域：

```ts
const room = useRoomSession({ gameId: 'your-game', maxPlayers: 2 })
room.enterRoom({ create?: true, roomId? })      // 进房（由平台经 URL 发起，游戏不主动建房间）
room.onBegin((isHost) => { ... })               // 开局：重置局面，isHost 定先手
room.onGameInput((from, payload) => { ... })    // 对局消息（ready/resign 已被 Hook 消化）
room.sendAction({ t: 'move', x, y })            // 输入上行 → 对端 peer_action
room.sendState(snapshot)                        // 主机快照 → 对端 game_state（带 phase='playing' 可晚加入）
```

**联机入口在游戏里怎么写**：游戏**不主动建房间**——房间的创建/匹配/加入只发生在平台域
（大厅 `/lobby`）。游戏页的「去大厅组队」按钮跳大厅，地址由 SDK 统一提供（不写死路径/IP）：

```ts
import { lobbyUrl } from '@lobby/game-sdk'
navigate(lobbyUrl({ game: 'your-game' }))   // → /lobby?game=your-game（大厅预选并弹建房窗）
```

平台侧三种发起方式（都在大厅）：**创建房间** `?create=1` / **快速匹配** `?match=1`
（复用同游戏公开房，没有就自动建房）/ **加入** `?room=<房间号>`。

游戏内参考实现：**五子棋**（回合制，权威=双方，每步棋即一条消息）与 **PoseSnake 3D**
（主机权威、快照 15Hz、minPlayers=1 允许单人在房间开局、后到者凭快照晚加入）——
两者共用同一 Hook，房间域零复制。

### 路线 B：外部独立游戏（iframe 嵌入契约，PingpongGame 走这条）

独立站点也能进大厅——**不需要改游戏的技术栈，甚至一行不改也能进**（只是没有身份/成绩）：

1. 在**开发者中心 `/developer`** 登记（在线表单或 CLI），经审核上架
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
**注意**：走嵌入契约的成绩同样受四道闸门约束——该作品须开启"平台托管成绩"（登记时勾选）。

### COEP 说明（重要）

体感游戏需要 `Cross-Origin-Embedder-Policy: require-corp`（MediaPipe 的跨源隔离），
但它会拦截不带 CORP 头的跨源 iframe。因此：

- 开发：`vite.config.ts` 的 `coepPerRoute()` 插件对 `/games/ext/*` 不注入 COEP，其余路由照旧；
- 外接游戏页必须**整页跳转**进入（SPA 内导航不会重新取文档，隔离态洗不掉）；**离开时同理**——
  该页的 GameDock 小球开了 `fullPageNav`，菜单项走整页跳转，内置游戏页仍是 SPA 路由；
- 生产 nginx 部署时需同样按 `location /games/ext` 分流（不加 COEP 头），其余 `add_header` 照旧。

## 内置游戏（开机自带）

| 游戏 | 形态 | 联机 |
|------|------|------|
| 🏎️ **Pose Cars 3D** | Three.js 第一人称 · 7 车道障碍赛 · 弯道离心 + 加速带/减速带 · 计时冲线 | 单人（成绩=里程） |
| 🐍 **PoseSnake 3D** | Three.js 第一人称贪吃蛇 · 圆管蛇身（尾尖渐细）· 小地图 | **多人**（主机权威，多蛇同场） |
| 🐍 **PoseSnake（四向）** | Canvas 2D 网格贪吃蛇 · 手势转向 | 单人（成绩=吃果数） |
| 🏓 **体感乒乓 3D** | 外接：PingpongGame（独立仓库） | 待接嵌入契约 |

### 体感管线（`games/kit/`，三款体感游戏共用）

```
摄像头 → new VideoFrame(video)  ← 原生帧快照（关键：ImageBitmap 会让 MediaPipe
   │                              VIDEO 模式跟踪退化甚至冻结，实测已验证）
   ├─ 同步画进 256×192 背景画布 → PIP 显示"被检测的那一帧"+骨架（同源 → 构造性对齐）
   └─ 零拷贝 transfer 给 Worker ─→ PoseLandmarker(GPU delegate) 推理
                                    └─ 结果回传 → 方向手势 → 游戏
```

**实测数据**（同机、真人图、同源对比）：关键点跟踪幅度
ImageBitmap 0.083（迟钝/冻结）→ video 元素 0.138 → **VideoFrame 0.282（最佳）**。

其他要点：
- 推理在 Worker 内（`poseWorker.ts`），主线程零阻塞；Worker 里 `ModuleFactory not set`
  的坑已修（glue 需 eval 进全局作用域）
- 主循环 `startGameLoop`（固定步长 + 插值，乒乓同款），追帧上限 5 步防"突然加速"
- 镜头俯角 ↑↓ 可调（晕 3D 用户可调高）
- PIP 只显示检测帧，不显示活视频（"只在乎当下"）

### 内置游戏怎么加新的一款

1. 在 `frontend/src/pages/games/` 新建页面组件（游戏侧，**不进平台组件库**）
2. 需要体感 → 用 `games/kit` 的 `Camera` / `useMediaPipePose` / `startGameLoop` / `sfx`
3. 需要联机 → 用 `games/kit/useRoomSession` 房间会话 Hook（见路线 A）
4. 需要成绩 → 用 `games/kit/scoreReport.ts` 的 `useScoreReport`（默认关，玩家自选）
5. 在 `backend/gateway/src/catalog.rs` 的 `BUILTIN` 加种子 + 数据库对应行
   （`allow_scores: 1` 表示该作品允许平台托管成绩）

## 已知状态 / 路线图

**已完成**

- [x] 目录化：大厅自包含于本文件夹，根目录不再承载任何构建配置
- [x] 房间生命周期（容量、分配、解散、掉线清理）——双客户端 E2E 全过
- [x] 显式建房（`create_room`）+ 房间可见性由房主控制（`set_room_public`）+ 凭房间号加入
- [x] 房间大厅流程：准备 → 全员就绪 → 房主开局（平台组件 RoomLobbyPanel）
- [x] 输入上行 / 快照下行转发（哑中继模式）
- [x] game-sdk 收敛为唯一 WS 客户端
- [x] 成绩上报：`POST /api/scores` + `GET /api/leaderboard`，**四道闸门**（玩家开关 / 作品开关 / 平台总闸 / 写入减量）
- [x] 账号系统：注册/登录/会话（SQLite + argon2），成绩持久化入库并关联账号
- [x] 游戏目录数据化：`GET /api/games` + 自助登记（开发者中心表单 / CLI），上架零代码
- [x] 审核状态机：`pending → approved → offline`（+ `rejected` / `deleted`），作者自主编辑/下架/移除
- [x] **我的作品**工作台（用户中心 / 开发者中心共用作品卡）
- [x] 内置游戏全员 3D 化：Pose Cars 3D（障碍赛 · 弯道 · 加速带）、PoseSnake 3D（第一人称 · 圆管蛇身）
- [x] 体感管线：MediaPipe Worker 化（GPU delegate，推理零主线程阻塞）+ VideoFrame 原生帧
- [x] 对局沉浸：GameDock（Header 退场 → 小球回弹入场）+ 镜头俯角可调（↑↓）
- [x] 亮色 Neo-Brutalism 设计系统（游戏墙 / 房间大厅 / 审核台 / 作品台）
- [x] **WS 端点加固**（全部开关化，缺省 = 现状）：目录闸门（垃圾房间）· 房间 TTL（僵尸房间）· Origin 白名单 · 令牌鉴权 · 每 IP 配额
- [x] **跨源身份断链修复**：跨源不再误读 localStorage 当会话令牌；成绩/登记归属正确；提示跨源可达

## 部署配置（WS 加固开关）

平台加固项全部开关化，每项独立、可单独回退。完整清单见 `backend/.env.example`，
此处只列要点。**注意分两类，缺省策略不同**：

**① 准入类（缺省关闭）** —— 开启会改变"谁能连上大厅"，属策略变更，由部署方按需打开：

| 变量 | 缺省 | 作用 |
|---|---|---|
| `WS_REQUIRE_ORIGIN` | `0` | WS 握手校验来源；放行同源 + 已登记作品的 origin |
| `WS_ALLOWED_ORIGINS` | 空 | 手工补充允许的 origin（自建站点用） |
| `WS_REQUIRE_AUTH` | `0` | WS 必须带有效会话令牌（`?token=`）；**日志须脱敏** |
| `WS_MAX_CONNS_PER_IP` | `0` | 单 IP 并发连接上限（0 = 不限） |
| `WS_MAX_ROOMS_PER_IP` | `0` | 单 IP 同时参与的**房间数**上限（同 NAT 两人同房算 1 间） |
| `TRUST_FORWARDED_FOR` | `0` | 反代后信任 `X-Forwarded-For` 取真实 IP |

**② 卫生类（缺省开启）** —— 修的是缺陷不是策略，开启只收敛垃圾数据；置 0 可退回旧行为：

| 变量 | 缺省 | 作用 |
|---|---|---|
| `WS_REQUIRE_REGISTERED_GAME` | `1` | 只允许「已登记且支持联机」的作品开房（堵垃圾房间） |
| `WS_ROOM_TTL_SECONDS` | `1800` | 无活动房间自动回收（0 = 不回收） |

> **对外发布前**：至少把 `WS_REQUIRE_ORIGIN=1` 打开；
> 承载高价值活动时再开 `WS_REQUIRE_AUTH=1`（游客将无法联机，需评估）。
> 开 `WS_REQUIRE_AUTH` 后**必须在网关/反代的 access log 里脱敏 `?token=`**。
>
> **已在生效的两项**：目录闸门与房间 TTL 意味着——
> 未登记或单机的作品开不了房；开着页面不操作的房间 30 分钟后会被回收
> （客户端会收到 `room_expired` 并回大厅）。

**待办**

- [ ] **PingpongGame 接入嵌入契约**（`lobby-embed.js` 已就绪，Pingpong 侧尚未引入 → 目前是裸 iframe，无身份注入与成绩回传）
- [ ] 个人数据导出接口（防锁定承诺，用户中心底部仍挂着"路线图中"）
- [ ] 房主中途离开的战局恢复（当前：花名册顺序自动迁移主机；断开即解散，无宽限期）
- [ ] docker-compose 常驻部署（数据库持久化 + nginx COEP 分流 + /ws 反代）
- [ ] 排行榜公信力：当前成绩由客户端自报（娱乐定位）；需公信力时按升级路径加服务器席位
