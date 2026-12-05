/**
 * LobbyClient —— 大厅连接客户端（协议层，框架无关）。
 *
 * 连接管理（自动重连、断线自动重进房、心跳延迟）+ 事件订阅。
 * 协议与 Lobby/backend/protocol crate 保持一致（snake_case 消息类型）。
 * 大厅是哑中继：玩法语义全部在 payload 里，由游戏自解释。
 *
 * 这是唯一的协议实现：内置游戏、lobby.js（独立站点）、zustand store 都建立在它之上——
 * 不允许再出现手抄的第二份（lobby.js 曾经就是，见 RoomSession 头注释）。
 */

// ---------- 协议类型（与 backend/protocol 对齐） ----------

export type MessageType =
  | 'ping'
  | 'pong'
  | 'join_game'
  | 'join_room'
  | 'create_room'
  | 'set_room_public'
  | 'leave_game'
  | 'match_found'
  | 'peer_joined'
  | 'peer_left'
  | 'room_state'
  | 'player_action'
  | 'peer_action'
  | 'game_state'
  | 'chat'
  | 'error'
  | 'matchmaking'

export interface WSMessage {
  msg_type: MessageType
  game_id?: string | null
  player_id?: string | null
  payload: unknown
}

export interface RoomPlayer {
  id: string
  name: string
}

export interface MatchFoundInfo {
  room_id: string
  player_id: string
  players: RoomPlayer[]
  max_players: number
  /** 房间可见性：false = 私密（不出现在房间列表，凭房间号加入） */
  public?: boolean
}

export interface RoomStateInfo {
  room_id: string
  game_type: string
  players: RoomPlayer[]
  max_players: number
  /** 房间可见性：false = 私密 */
  public?: boolean
}

export interface ErrorInfo {
  code: string
  message: string
}

export type ConnStatus = 'connecting' | 'open' | 'closed' | 'reconnecting'

/** 同源 /ws：开发环境走 vite 代理，生产环境走 nginx 反代 */
export function defaultWsUrl(): string {
  if (typeof location === 'undefined') return 'ws://localhost:7080/ws'
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}

/**
 * 由大厅地址推导 WebSocket 地址：'https://lobby.a.com' → 'wss://lobby.a.com/ws'。
 * 跨源部署的游戏（独立站点用 lobby.js）必须用它——同源默认值会连到游戏自己的域名。
 */
export function wsUrlForLobby(lobbyUrl: string): string {
  return lobbyUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'
}

/** 游客临时名：玩家-xxxx（每次调用随机；调用方负责缓存以保持会话内稳定） */
export function makeGuestName(): string {
  return '玩家-' + Math.random().toString(16).slice(2, 6)
}

type Handler = (payload: any) => void

export interface LobbyClientOptions {
  url?: string
  /** 心跳间隔，毫秒。0 关闭心跳 */
  heartbeatIntervalMs?: number
  /** 断线是否自动重连并重进房（默认 true） */
  rejoin?: boolean
}

/**
 * 大厅连接客户端。
 * 事件：status / match_found / peer_joined / peer_left / room_state /
 *      peer_action / game_state / chat / error / latency / message
 */
export class LobbyClient {
  private url: string
  private ws: WebSocket | null = null
  private handlers = new Map<string, Set<Handler>>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private lastPingSent = 0
  private attempts = 0
  private manualClose = false
  private lastJoin:
    | { kind: 'game'; gameType: string; maxPlayers?: number; playerName?: string }
    | { kind: 'room'; roomId: string; playerName?: string }
    | null = null
  /** 握手期间（CONNECTING）的排队消息，onopen 按序补发 */
  private pendingOnOpen: WSMessage[] = []
  readonly heartbeatIntervalMs: number
  readonly rejoin: boolean

  constructor(opts: LobbyClientOptions = {}) {
    this.url = opts.url ?? defaultWsUrl()
    this.heartbeatIntervalMs = opts.heartbeatIntervalMs ?? 3000
    this.rejoin = opts.rejoin ?? true
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }
    this.manualClose = false
    this.emit('status', 'connecting' satisfies ConnStatus)
    const ws = new WebSocket(this.url)
    this.ws = ws

    ws.onopen = () => {
      this.attempts = 0
      this.emit('status', 'open' satisfies ConnStatus)
      // 补发握手期间的排队消息；其中含进房类消息时视为本次会话的 join，跳过 rejoin 防重复进房
      const queued = this.pendingOnOpen
      this.pendingOnOpen = []
      let hasJoin = false
      for (const m of queued) {
        if (m.msg_type === 'join_room' || m.msg_type === 'join_game' || m.msg_type === 'create_room') hasJoin = true
        this.ws?.send(JSON.stringify(m))
      }
      // 断线重连后自动重进房（带齐身份，名字不回退默认值）
      if (!hasJoin && this.rejoin && this.lastJoin) {
        if (this.lastJoin.kind === 'room') {
          this.send({
            msg_type: 'join_room',
            payload: { room_id: this.lastJoin.roomId, player_name: this.lastJoin.playerName ?? 'Player1' },
          })
        } else {
          this.sendJoin(this.lastJoin.gameType, this.lastJoin.maxPlayers, this.lastJoin.playerName)
        }
      }
      if (this.heartbeatIntervalMs > 0) this.startHeartbeat()
    }
    ws.onmessage = (ev) => {
      try {
        this.dispatch(JSON.parse(ev.data as string) as WSMessage)
      } catch {
        // 非 JSON 帧，忽略
      }
    }
    ws.onclose = () => {
      this.stopHeartbeat()
      this.ws = null
      this.emit('status', 'closed' satisfies ConnStatus)
      this.scheduleReconnect()
    }
    ws.onerror = () => {
      // onclose 会随后触发，统一在那里处理
    }
  }

  /** 主动断开：不重连、不清除重进房意图（下次 connect 仍会重进房） */
  disconnect(): void {
    this.manualClose = true
    this.clearReconnect()
    this.stopHeartbeat()
    this.pendingOnOpen = []
    this.ws?.close()
    this.ws = null
  }

  joinGame(gameType: string, opts: { playerName?: string; maxPlayers?: number } = {}): void {
    this.lastJoin = { kind: 'game', gameType, maxPlayers: opts.maxPlayers, playerName: opts.playerName }
    this.sendJoin(gameType, opts.maxPlayers, opts.playerName)
  }

  /** 按 id 加入指定房间（大厅"实时房间"加入按钮）。 */
  joinRoom(roomId: string, opts: { playerName?: string } = {}): void {
    this.lastJoin = { kind: 'room', roomId, playerName: opts.playerName }
    this.send({
      msg_type: 'join_room',
      payload: { room_id: roomId, player_name: opts.playerName ?? makeGuestName() },
    })
  }

  /**
   * 显式新建房间（大厅"创建房间"按钮）：建房者即房主，房间立即出现在房间列表。
   * 重进房意图记为"匹配"而非"再建房"：断线重连时应回到原房间（匹配会复用同游戏未满的公开房），
   * 记成 create 会让房主掉线后被分到一个全新空房。
   */
  createRoom(gameType: string, opts: { playerName?: string; maxPlayers?: number } = {}): void {
    this.lastJoin = { kind: 'game', gameType, maxPlayers: opts.maxPlayers, playerName: opts.playerName }
    this.send({
      msg_type: 'create_room',
      payload: {
        game_type: gameType,
        player_name: opts.playerName ?? makeGuestName(),
        ...(opts.maxPlayers != null ? { max_players: opts.maxPlayers } : {}),
      },
    })
  }

  /** 房主设置房间可见性（私密房间从房间列表隐藏，凭房间号仍可加入）。 */
  setRoomPublic(isPublic: boolean): void {
    this.send({ msg_type: 'set_room_public', payload: { public: isPublic } })
  }

  leaveGame(): void {
    this.lastJoin = null
    this.send({ msg_type: 'leave_game', payload: {} })
  }

  /** 输入上行（大厅转发给房内其他人，事件 peer_action） */
  sendAction(payload: unknown): void {
    this.send({ msg_type: 'player_action', payload })
  }

  /** 快照广播（权威主机用；大厅转发给房内其他人，事件 game_state） */
  sendState(payload: unknown): void {
    this.send({ msg_type: 'game_state', payload })
  }

  sendChat(text: string): void {
    this.send({ msg_type: 'chat', payload: { text } })
  }

  /** 原始消息发送（兼容旧用法）：OPEN 直发；CONNECTING 排队等 onopen 补发；未连接丢弃 */
  send(msg: WSMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
      return
    }
    if (this.ws?.readyState === WebSocket.CONNECTING) {
      this.pendingOnOpen.push(msg)
    }
  }

  /** 订阅事件，返回退订函数 */
  on(event: string, handler: Handler): () => void {
    let set = this.handlers.get(event)
    if (!set) {
      set = new Set()
      this.handlers.set(event, set)
    }
    set.add(handler)
    return () => {
      set!.delete(handler)
    }
  }

  off(event: string, handler: Handler): void {
    this.handlers.get(event)?.delete(handler)
  }

  // ---------- 内部 ----------

  private sendJoin(gameType: string, maxPlayers?: number, playerName?: string): void {
    this.send({
      msg_type: 'join_game',
      payload: {
        game_type: gameType,
        player_name: playerName ?? makeGuestName(),
        ...(maxPlayers != null ? { max_players: maxPlayers } : {}),
      },
    })
  }

  private dispatch(msg: WSMessage): void {
    this.emit('message', msg)
    switch (msg.msg_type) {
      case 'match_found':
        this.emit('match_found', msg.payload)
        break
      case 'peer_joined':
        this.emit('peer_joined', msg.payload)
        break
      case 'peer_left':
        this.emit('peer_left', msg.payload)
        break
      case 'room_state':
        this.emit('room_state', msg.payload)
        break
      case 'peer_action':
        this.emit('peer_action', { from: msg.player_id, payload: msg.payload })
        break
      case 'game_state':
        this.emit('game_state', { from: msg.player_id, payload: msg.payload })
        break
      case 'chat':
        this.emit('chat', { from: msg.player_id, payload: msg.payload })
        break
      case 'pong': {
        const payload = msg.payload as { timestamp?: number }
        if (payload?.timestamp) this.emit('latency', Date.now() - payload.timestamp)
        break
      }
      case 'error':
        this.emit('error', msg.payload)
        break
      default:
        break
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      if (!this.connected) return
      this.lastPingSent = Date.now()
      this.send({ msg_type: 'ping', payload: { timestamp: this.lastPingSent } })
    }, this.heartbeatIntervalMs)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose || !this.rejoin) return
    this.clearReconnect()
    const delay = Math.min(1000 * 2 ** Math.min(this.attempts, 4), 10000)
    this.attempts++
    this.reconnectTimer = setTimeout(() => {
      this.emit('status', 'reconnecting' satisfies ConnStatus)
      this.connect()
    }, delay)
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private emit(event: string, payload?: unknown): void {
    this.handlers.get(event)?.forEach((h) => {
      try {
        h(payload)
      } catch (e) {
        console.error('[game-sdk] handler error:', e)
      }
    })
  }
}
