/**
 * @lobby/game-sdk — 游戏接入大厅的唯一耦合面。
 *
 * 模块划分（零依赖部分可单独打包成 lobby.js / lobby-embed.js 分发给外部开发者）：
 *   client.ts       协议层：LobbyClient（连接管理 / 事件订阅 / 握手排队）
 *   roomSession.ts  房间域：RoomSession（进房 / 准备聚合 / 开局 / 可见性 / 退出）
 *   lobbyUrl.ts     大厅地址能力（跳大厅、提示传递）
 *   score.ts        成绩上报（四道闸门的客户端侧）
 *   store.ts        zustand 工厂（仅内置前端用，不进对外产物）
 *
 * 协议与 Lobby/backend/protocol crate 保持一致（snake_case 消息类型）。
 * 大厅是哑中继：玩法语义全部在 payload 里，由游戏自解释。
 */
export * from './client'
export * from './lobbyUrl'
export * from './roomSession'
export * from './score'
export * from './store'
