# TODO —— 优化项与路线图

> 当前阶段：**快速迭代**。重心在「把东西跑起来 + 测 + 改」，不在一次性做完优化。
> 下面都是**已识别、已记录、故意推迟**的事项 —— 不是遗漏。
> 标注 `[已识别]` 的条目都经过实测或代码走查确认存在，不是猜测。

---

## A. 平台安全加固（WS 端点当前不鉴权）

**现状**：`/ws` 不校验 Origin、不校验令牌。任何站点可连上建房（匿名公共中继），
任何第三方页面可 iframe 嵌入已上架的游戏来"搭便车"。房间级隔离是硬边界，
所以滥用上限是"开一堆房 + 自己房内发消息"，**不能横向攻击**（实测跨房不通）。

分两层看：Origin 只防浏览器寄生（恶意服务器可伪造 Origin），防直连需要令牌。

> **2025-12 已完成 A1 / A2 / A3 / A4 / A6**（A5 令牌鉴权已实现但默认关闭）。
> 全部开关化；详见 `backend/.env.example` 与 README「部署配置」。
>
> 缺省分两类：
> - **卫生类（缺省开）**：A1 目录闸门、A2 房间 TTL —— 修的是缺陷，只收敛垃圾数据；
> - **准入类（缺省关）**：A3 配额、A4 Origin、A5 令牌 —— 开启会改变"谁能连上大厅"，
>   属策略变更，由部署方按需打开。
>
> | # | 项 | 成本 | 状态 |
> |---|---|---|---|
> | A1 | **目录校验**：`create_room` / `join_game` 校验 `game_type` 存在于目录且 `supports_room_join=1` | 半小时 | ✅ 已做（`WS_REQUIRE_REGISTERED_GAME`，**缺省 1**） |
> | A2 | **房间 TTL**：无活动房间 N 分钟自动回收 | 半小时 | ✅ 已做（`WS_ROOM_TTL_SECONDS`，**缺省 1800**；回收时通知成员 `room_expired`） |
> | A3 | 每 IP 配额：并发连接数 / 同时房间数 | 半天 | ✅ 已做（`WS_MAX_CONNS_PER_IP` / `WS_MAX_ROOMS_PER_IP`，缺省 0=不限；房间数按**不同房间**计，同 NAT 两人同房算 1 间） |
> | A4 | Origin 白名单：自动从登记作品的 `url` 推导 origin + `.env` 补充 | 半天 | ✅ 已做（`WS_REQUIRE_ORIGIN`，缺省 0=不校验） |
> | A5 | 令牌鉴权：WS 握手带 token（query 或 `Sec-WebSocket-Protocol`） | 一天 | ✅ 已做（`WS_REQUIRE_AUTH`，缺省 0=不强制；**日志须脱敏**） |
> | A6 | `.env` 开关化：`WS_ALLOWED_ORIGINS` / `WS_MAX_CONNS_PER_IP` / `WS_MAX_ROOMS_PER_IP` / `WS_ROOM_TTL_SECONDS` / `WS_REQUIRE_REGISTERED_GAME` / `WS_REQUIRE_AUTH` | 随 A1–A5 | ✅ 已做 |

## A7. 跨源身份断链（2025-12 修）

不是安全漏洞，是**功能断链**：跨源场景下凭据取不到，导致数据落到错误的归属上。

| 症状 | 根因 | 修法 |
|---|---|---|
| 独立站点成绩记在游客名下 | 跨源时 `localStorage` 是**游戏站点**的存储桶，读不到大厅会话 | SDK 只在**同源**时读 localStorage；跨源须显式传 `token` |
| 嵌入路径成绩同样匿名 | 承载页转发 `/api/scores` 时没带 `Authorization` | 承载页带上会话令牌 + 登录用户用账号名上报 |
| `registerGame` 跨源被拒 | 同上，读不到 token 就只能靠开发者 Key | 同上（显式 token / 开发者 Key 二选一） |
| 跨源跳转丢失大厅提示 | `sessionStorage` 跨 origin 读不到 | 提示同时走 URL 参数（`?notice=`），大厅侧两通道都读 |

**仍存续（架构决定，非 bug）**：跨源游戏若要代表登录用户上报成绩，
必须由接入方显式提供令牌——浏览器不会把一个站点的凭据交给另一个站点。
这是浏览器的安全模型，不是平台的选择。


## B. 中间件身份层（"统一"目前是协议统一，不是身份统一）

**现状**：每条 WS 连接的 `player_id` 由服务端独立生成 → 同一玩家在 A 游戏和 B 游戏
是两个身份。只有账号层（token + 昵称）统一。

| # | 项 | 成本 | 备注 |
|---|---|---|---|
| B1 | **全局玩家身份**：WS 握手携带身份 → 跨游戏识别同一人 | 与 A5 同一机制 | 一举两得：既是安全加固，也是"中间件真正统一"的前提 |
| B2 | 跨游戏好友 / 信誉分 / 统一审计 | 依赖 B1 | 有身份层才有地方记"这个玩家在这局做过什么" |
| B3 | 昵称规范化：长度/字符集限制；登录后强制用账号名（防冒充昵称） | 半小时 | `player_id` 已是服务端发的（冒充不了），但昵称客户端自报 |

## C. 协议与房间域细节

| # | 项 | 成本 | 备注 |
|---|---|---|---|
| C1 | 房间号格式可配置 | 半小时 | 现为「时间戳 + 随机」，好处是房间天然按创建时间有序；副作用是房间号暴露创建时刻（无害，但可换） |
| C2 | 每条对局消息校验游戏上下文（消息所属 game_type 与房间一致） | 半天 | 防止一个房间里的消息被当成另一个游戏的 |
| C3 | 大厅房间列表：数量多时的过滤/分页、按游戏分组 | 半天 | 房间列表现在全量返回，3 秒轮询 |

## D. 前端与体验

| # | 项 | 成本 | 备注 |
|---|---|---|---|
| D1 | PoseSnake：快照插值（自位漂移已用软校准 bounded，画面仍可能有轻微跳变） | 一天 | 本机自积分与主机快照的长时漂移已封顶（>3m 硬吸附），插值是体验优化 |
| D2 | PoseSnake：TubeGeometry 预分配复用（现在每次重建 new + dispose） | 半天 | GC 压力，深改 |
| D3 | 开发者中心：登记表单的「支持人数」气泡与 `players` 文本联动校验 | 半小时 | 现在两者可矛盾（人数文本 "1-2" + 气泡 [1]），已通过派生避免显示错乱，但录入仍可别扭 |

## E. 平台路线图（更早就记下的）

| # | 项 | 备注 |
|---|---|---|
| E1 | Pingpong 实际接入 embed 契约 | 能力已备好（`lobby-embed.js` 产物 + 承载页持有房间），差游戏侧接入 |
| E2 | 个人数据导出 API | 反锁定承诺 |
| E3 | 主机掉线宽限期 | 服务端路线图 |
| E4 | docker-compose 部署（自部署整套大厅） | 目前只有 README 里的散落说明 |
| E5 | 站内聊天/公告（控制面白名单已有设计） | 控制面设计见 ARCHITECTURE |

## F. 已修完的（留个纪念，别重复做）

- [x] 协议单一实现：`lobby.js` / `lobby-embed.js` / npm 包同一份源码
- [x] 房间域单一实现：`RoomSession`（框架无关），Hook 只是适配层
- [x] 房间创建权收归平台域（大厅），游戏页只被动接受 URL 进房
- [x] 房间级消息隔离（跨房不通）
- [x] 外接游戏可联机（大厅持有房间 + 消息管道）
- [x] 跨源 `lobbyUrl()` 修复（大厅主动告知自己的地址）
- [x] 私密房不被匹配复用
- [x] 房间容量真相源统一（`player_counts`）
- [x] seed 漏写 `player_counts`（内置游戏容量塌成 1）
- [x] 宿主页深链直接访问卡"加载中"（没调 `catalog.load()`）
- [x] 目录校验缺口 → 见 A1（✅ 已做）
- [x] 跨源身份断链（成绩/登记/提示槽）→ 见 A7（✅ 已做）
- [x] WS 加固全套开关化 → 见 A1–A6（✅ 已做）

## G. 已有测试（改动房间/目录逻辑后必须跑）

`cd backend && cargo test -p gateway` —— 27 个，零新依赖：

**房间域契约**（`main.rs` 的 `mod tests`）
- `join_game_reuses_open_room_of_same_type` —— 同游戏匹配进同一房
- `join_game_separates_game_types` —— 跨游戏各自分池
- `create_room_forces_new_room` —— 建房强制新房间
- `full_room_rejects_further_join` —— 满员不再塞人
- `private_room_hidden_from_list_but_joinable_by_id` —— 私密房不上墙但凭号可进
- `matchmaking_skips_private_rooms` —— 匹配不复用私密房
- `leaving_dissolves_empty_room` —— 离开解散空房（不留僵尸）
- `joining_another_room_leaves_the_old_one` —— 换房先退旧房
- `room_capacity_capped_by_catalog` —— 容量受目录钳制

**目录一致性**（`catalog.rs` 的 `mod tests`）
- `counts_from_players_text` / `players_display_derived_from_counts`
- `counts_round_trip_through_display` —— 集合与文本互为逆运算
- `builtin_seed_writes_player_counts` —— 种子的 player_counts 必须写入、
  展示文本与集合一致、`supports_room_join` 与集合一致

**平台加固**（2025-12 新增，`main.rs` 的 `mod tests`）
- `unregistered_game_cannot_create_room` —— 未登记作品不得建房（A1）
- `single_player_game_cannot_create_room` —— 单机作品不得建房（A1）
- `registered_multiplayer_game_can_create_room` —— 闸门不误伤正常路径（A1）
- `catalog_gate_can_be_disabled` —— 闸门可关，回退旧行为（A1/A6）
- `idle_room_is_reaped_but_active_room_is_kept` —— 无活动房回收、有活动房不动（A2）
- `game_message_refreshes_room_activity` —— 对局消息刷新活动时刻（A2）
- `origin_allowed_when_check_disabled` —— 未开校验不拦任何来源（A4）
- `origin_rejected_when_not_in_allowlist` —— 非白名单 origin 被拒（A4）
- `same_origin_allowed` —— 同源放行（A4）
- `registered_game_origin_allowed` —— 已登记作品的 origin 自动放行（A4）
- `origin_host_port_parsing` —— origin 取 host[:port]（工具）
- `rooms_of_ip_counts_distinct_rooms` —— 同 NAT 两人同房算 1 间（A3）
- `room_quota_blocks_when_exceeded` —— 超配额拒绝加入（A3）
- `percent_decoding` —— WS 令牌 query 解码（A5）

> 覆盖的是本项目反复手工 E2E 验证过的行为。改房间/目录逻辑后先跑这个。
> **前端暂无测试框架**（无 vitest/jest）—— 联机链路的验证目前靠浏览器 E2E 手工跑。


---

## 怎么用这份清单

**现在**：只做 A1 / A2（半小时级、纯缺陷、零行为变更），其余一律不动。
**要发版/对外开放前**：至少做完 A1–A4，并把 A6 的 `.env` 开关写进部署文档。
**要做"有公信力的平台"时**：B1 + A5 一起做（同一机制）。
