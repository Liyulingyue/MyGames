/**
 * lobby.js 入口 —— 独立站点（不经过大厅 iframe）接入大厅的零依赖 SDK。
 *
 * 产物 public/lobby.js 由构建脚本从本文件生成，**不要手改产物**。
 * 修 bug 请改 packages/game-sdk/src/ 下的源码后重新构建。
 *
 * 面向开发者的接入教程只提供 lobby-embed.js（被大厅承载，房间与连接由大厅持有）。
 * 本入口供自建 / 自部署场景：游戏自己连接大厅的 WebSocket、自己持有房间。
 * 平台侧前提由部署方（管理员）评估，见管理台「平台风险与加固」。
 *
 * 用法（两行）：
 *   <script src="https://<lobby-host>/lobby.js"></script>
 *   <script>const lobby = new Lobby.Game({ gameId: 'my-game', lobbyUrl: 'https://<lobby-host>' })</script>
 *
 * 两层能力：
 *   Lobby.Game          协议层：直连 /ws，收发消息、拿身份、登记作品、报成绩
 *   Lobby.RoomSession   房间域：进房 / 准备聚合 / 房主开局 / 可见性 / 退出（与内置游戏同一份实现）
 */
import { LobbyClient, makeGuestName, wsUrlForLobby, type RoomPlayer } from '../client'
import { RoomSession, type RoomSessionState } from '../roomSession'
import { lobbyUrl, setLobbyBaseUrl } from '../lobbyUrl'
import { reportScore } from '../score'

const TOKEN_KEY = 'mygames_token'

type Handler = (payload: any) => void

function qs(name: string): string | null {
  try {
    return new URLSearchParams(location.search).get(name)
  } catch {
    return null
  }
}

/**
 * 读取大厅会话令牌——**仅同源时读**。
 *
 * 跨源部署时，localStorage 属于游戏自己的站点，里面的同名 key 不是大厅的
 * 会话令牌（可能是别的用途的东西，误发即泄露）。跨源接入方应显式传 token。
 */
function readToken(lobbyBase: string): string | null {
  try {
    // 同源判断：大厅 origin 与当前页面 origin 相同才算同一个存储桶
    const lo = new URL(lobbyBase).origin
    if (lo !== location.origin) return null
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function resolveBaseUrl(explicit?: string | null): string {
  const cfg = (globalThis as any).Lobby?.config
  const base = explicit || cfg?.lobbyUrl || location.origin
  return String(base).replace(/\/+$/, '')
}

export interface GameOptions {
  /** 作品 id（目录里的目录 id） */
  gameId: string
  /** 玩家名（默认取 URL ?player= 或自动生成游客名） */
  playerName?: string
  /** 大厅地址（跨源部署时必填；同源可省略）。同时决定 WebSocket 地址。 */
  lobbyUrl?: string
  /** 开发者 Key（登记游戏用，登记归属靠它） */
  devKey?: string
  /**
   * 大厅会话令牌（跨源接入方提供；同源时自动从 localStorage 读）。
   *
   * 跨源时**不能**指望 localStorage——那是游戏站点的存储桶，
   * 不是大厅的。接入方若需代表登录用户上报成绩/登记作品，须显式传入。
   */
  token?: string
  /** 默认 true：构造即连接 */
  autoConnect?: boolean
  /** 断线是否自动重连（默认 true） */
  reconnect?: boolean
}

/**
 * Lobby.Game —— 一个游戏在大厅里的会话（协议层）。
 *
 * 事件：status / match_found / peer_joined / peer_left / room_state /
 *      peer_action / game_state / chat / error / latency / message
 */
export class Game {
  readonly gameId: string
  readonly playerName: string
  readonly lobbyUrl: string
  readonly devKey: string | null
  /** 会话令牌（显式传入或同源时自动读取） */
  readonly token: string | null

  /** 进房后有值 */
  playerId: string | null = null
  roomId: string | null = null
  players: RoomPlayer[] = []

  private client: LobbyClient

  constructor(opts: GameOptions = {} as GameOptions) {
    this.gameId = opts.gameId || ''
    this.playerName = opts.playerName || qs('player') || makeGuestName()
    this.devKey = opts.devKey || null
    this.lobbyUrl = resolveBaseUrl(opts.lobbyUrl)
    this.token = opts.token || readToken(this.lobbyUrl)
    this.client = new LobbyClient({
      url: wsUrlForLobby(this.lobbyUrl),
      rejoin: opts.reconnect !== false,
    })
    // 维护 me() / isHost() 所需的花名册（与用户自己的事件处理器并存）
    this.client.on('match_found', (info: any) => {
      this.playerId = info.player_id
      this.roomId = info.room_id
      this.players = info.players || []
    })
    this.client.on('room_state', (info: any) => {
      this.players = info.players || []
    })
    this.client.on('peer_left', (info: any) => {
      this.players = this.players.filter((p) => p.id !== info.player_id)
    })
    if (opts.autoConnect !== false) this.connect()
  }

  /** 订阅事件（可链式） */
  on(event: string, cb: Handler): this {
    this.client.on(event, cb)
    return this
  }

  off(event: string, cb: Handler): this {
    this.client.off(event, cb)
    return this
  }

  connect(): this {
    this.client.connect()
    return this
  }

  disconnect(): this {
    this.client.disconnect()
    return this
  }

  /** 匹配进房（大厅按 game_type 分配未满的公开房间，没有则新建） */
  joinGame(opts: { gameType?: string; maxPlayers?: number } = {}): this {
    this.client.joinGame(opts.gameType || this.gameId, {
      playerName: this.playerName,
      maxPlayers: opts.maxPlayers,
    })
    return this
  }

  /** 定向加入指定房间（凭房间号） */
  joinRoom(roomId: string): this {
    this.client.joinRoom(roomId, { playerName: this.playerName })
    return this
  }

  /** 显式建房（跳过匹配复用，建房者即房主） */
  createRoom(opts: { gameType?: string; maxPlayers?: number } = {}): this {
    this.client.createRoom(opts.gameType || this.gameId, {
      playerName: this.playerName,
      maxPlayers: opts.maxPlayers,
    })
    return this
  }

  /** 房主设置房间可见性（私密房间不上房间列表，凭房间号仍可加入） */
  setRoomPublic(isPublic: boolean): this {
    this.client.setRoomPublic(isPublic)
    return this
  }

  /** 离开房间 */
  leave(): this {
    this.client.leaveGame()
    return this
  }

  /** 输入上行（→ 房内其他人收到 peer_action） */
  sendAction(payload: unknown): this {
    this.client.sendAction(payload)
    return this
  }

  /** 快照广播（权威主机用 → 房内其他人收到 game_state） */
  sendState(payload: unknown): this {
    this.client.sendState(payload)
    return this
  }

  /** 聊天（大厅原样转发） */
  sendChat(text: string): this {
    this.client.sendChat(text)
    return this
  }

  /** 登记游戏（免填表）：用开发者 Key 或登录令牌完成归属 */
  registerGame(meta: Record<string, any> = {}): Promise<any> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.devKey) headers['X-Dev-Key'] = this.devKey
    else if (this.token) headers['Authorization'] = 'Bearer ' + this.token
    return fetch(`${this.lobbyUrl}/api/games/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: meta.id || this.gameId,
        name: meta.name || this.gameId,
        url: meta.url || location.origin + location.pathname,
        icon: meta.icon,
        description: meta.description,
        cats: meta.cats,
        playerCounts: meta.playerCounts,
        allowScores: !!meta.allowScores,
      }),
    })
      .then((r) => r.json())
      .catch((e) => ({ ok: false, error: String(e) }))
  }

  /** 成绩上报（受四道闸门约束，与大厅内置游戏同一套） */
  reportScore(score: number): Promise<any> {
    return reportScore(this.gameId, score, {
      baseUrl: this.lobbyUrl,
      playerName: this.playerName,
      token: this.token,
    })
  }

  /** 当前玩家（进房后有 playerId / 房间号） */
  me(): { id: string | null; name: string; roomId: string | null } {
    return { id: this.playerId, name: this.playerName, roomId: this.roomId }
  }

  /** 我是房主吗（花名册第一位 = 权威主机） */
  isHost(): boolean {
    return !!this.playerId && this.players.length > 0 && this.players[0].id === this.playerId
  }
}

// ---------- 全局导出 ----------

const g = globalThis as any
g.Lobby = g.Lobby || {}
g.Lobby.Game = Game
g.Lobby.RoomSession = RoomSession
g.Lobby.lobbyUrl = lobbyUrl
g.Lobby.setLobbyBaseUrl = setLobbyBaseUrl
g.Lobby.config = g.Lobby.config || {}
g.Lobby.version = '2.0'

export { RoomSession }
export type { RoomSessionState }
