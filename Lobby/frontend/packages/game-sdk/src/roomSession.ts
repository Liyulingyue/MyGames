/**
 * RoomSession —— 房间域（框架无关，所有联机游戏共用同一份实现）。
 *
 * 房间域全流程：三路进房（建房 / 直连 / 匹配）→ 房间大厅（准备 → 房主开局）
 * → 对局（phase='playing'）→ 退出。
 *
 * 为什么是类而不是 Hook：
 *   - 内置游戏通过 useRoomSession（React 适配层）用它；
 *   - 独立站点通过 lobby.js 用它；
 *   - 被大厅 iframe 承载的外接游戏，由**大厅页**持有它、把对局消息转发给游戏。
 *   三个入口共用同一份房间语义——`lobby.js` 曾是手抄的第二份协议实现，
 *   正是漂移的来源（握手丢消息、缺 setRoomPublic、重连语义不同）。
 *
 * 治理归属：
 *   - 房间域（花名册/准备/可见性/开局/退出/对方认输）在这里统一实现；
 *   - 对局消息（走子/输入/快照）归游戏侧：sendAction 发、onGameInput 收；
 *   - 生命周期回调：onBegin(isHost)、onResign。
 *
 * 大厅仍是哑中继：ready/start/resign 的语义全部在 payload 里，服务端只转发。
 */
import { LobbyClient, type RoomPlayer } from './client'

export type RoomPhase = 'none' | 'lobby' | 'playing'

export interface LobbyPlayer {
  id: string
  name: string
  ready: boolean
}

export interface EnterRoomOptions {
  /** 显式建房（跳过匹配复用，建房者即房主） */
  create?: boolean
  /** 直连指定房间（大厅房间列表 / 房间号加入） */
  roomId?: string | null
  /** 玩家名（默认取 URL ?player=，缺省游客名） */
  playerName?: string
  /** 本局容量覆盖（默认取 URL ?max=，再退回构造参数） */
  maxPlayers?: number
}

export interface RoomSessionOptions {
  /** 作品 id（决定匹配池） */
  gameId: string
  /** 房间容量（默认 2） */
  maxPlayers?: number
  /** 开局最少人数（默认 2；同场漫游类游戏可设 1，后到者凭主机快照晚加入） */
  minPlayers?: number
  /** 大厅地址（跨源部署时必填）：据此推导 WebSocket 地址与 HTTP 接口前缀 */
  lobbyUrl?: string | null
  /** 直接注入连接（测试 / 特殊承载用）；缺省自建 LobbyClient */
  client?: LobbyClient
}

/** 对外状态快照（不可变；每次变更生成新对象） */
export interface RoomSessionState {
  phase: RoomPhase
  roomId: string | null
  players: RoomPlayer[]
  myId: string | null
  /** 花名册第一位 = 房主（掉线自动迁移，顺序即真相） */
  isHost: boolean
  isPublic: boolean
  count: number
  lobbyPlayers: LobbyPlayer[]
  myReady: boolean
  error: string | null
  /** 进房致命失败（房间不存在/已满）：调用方据此回大厅 */
  fatal: string | null
}

type StateListener = (s: RoomSessionState) => void
type InputCallback = (from: string, payload: any) => void
type BeginCallback = (isHost: boolean) => void
type VoidCallback = () => void

function urlParam(name: string): string | null {
  try {
    if (typeof location === 'undefined') return null
    return new URLSearchParams(location.search).get(name)
  } catch {
    return null
  }
}

function defaultPlayerName(): string {
  return urlParam('player') || '玩家-' + Math.random().toString(16).slice(2, 6)
}

export class RoomSession {
  readonly gameId: string
  readonly maxPlayers: number
  readonly minPlayers: number

  private client: LobbyClient | null
  private readonly ownsClient: boolean
  private readonly listeners = new Set<StateListener>()

  // —— 内部可变状态（对外只通过快照暴露）——
  private phase: RoomPhase = 'none'
  private roomId: string | null = null
  private players: RoomPlayer[] = []
  private myId: string | null = null
  private isPublic = true
  private lobbyPlayers: LobbyPlayer[] = []
  private myReady = false
  private error: string | null = null
  private fatal: string | null = null

  private readySet = new Set<string>()
  private started = false
  /** 主动退出中：抑制 leave 引发的 'closed'/'error' 幽灵提示 */
  private leaving = false
  /** 最近一次花名册的房主 id（用于识别主机迁移） */
  private lastHostId: string | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  private inputCb: InputCallback | null = null
  private beginCb: BeginCallback | null = null
  private resignCb: VoidCallback | null = null

  private snapshot: RoomSessionState

  constructor(opts: RoomSessionOptions) {
    this.gameId = opts.gameId
    this.maxPlayers = opts.maxPlayers ?? 2
    this.minPlayers = opts.minPlayers ?? 2
    if (opts.client) {
      this.client = opts.client
      this.ownsClient = false
    } else {
      // 跨源部署：WS 地址必须由大厅地址推导（同源默认值会连到游戏自己的域名）
      const wsUrl = opts.lobbyUrl
        ? opts.lobbyUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'
        : undefined
      this.client = new LobbyClient(wsUrl ? { url: wsUrl } : {})
      this.ownsClient = true
    }
    this.snapshot = this.buildSnapshot()
    this.bindClient()
  }

  // ---------- 订阅 / 快照 ----------

  /** 当前状态快照（未变更时返回同一对象，可直接用于 useSyncExternalStore） */
  getState = (): RoomSessionState => this.snapshot

  /** 订阅状态变更，返回退订函数 */
  subscribe = (listener: StateListener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // ---------- 房间域操作 ----------

  /**
   * 进入房间（被动）：只应由**平台通过 URL 发起**时调用。
   *
   * 边界：房间的创建 / 匹配 / 加入只发生在平台域（大厅 /lobby）。
   * 游戏页不主动建房——它只在 URL 带 create/match/room 时被动进入；
   * 联机入口用 SDK 的 lobbyUrl() 跳大厅。
   */
  enterRoom = (opts: EnterRoomOptions = {}): void => {
    if (this.started) return
    this.started = true
    this.leaving = false
    this.phase = 'lobby'
    this.error = null
    this.fatal = null
    this.isPublic = true
    this.publish()

    const name = opts.playerName ?? defaultPlayerName()
    const maxForSession = opts.maxPlayers ?? this.urlMax() ?? this.maxPlayers
    // 先连接再发进房消息：LobbyClient 会把握手期的消息排队，onopen 按序补发
    // （connect 幂等：已连接/连接中会直接返回）
    this.client?.connect()
    if (opts.create) this.client?.createRoom(this.gameId, { playerName: name, maxPlayers: maxForSession })
    else if (opts.roomId) this.client?.joinRoom(opts.roomId, { playerName: name })
    else this.client?.joinGame(this.gameId, { playerName: name, maxPlayers: maxForSession })
  }

  /** 退出房间：断开会话并复位状态（主动退出中抑制 closed/error 幽灵提示） */
  leave = (): void => {
    this.leaving = true
    if (this.client) {
      this.client.leaveGame()
      if (this.ownsClient) this.client.disconnect()
    }
    this.started = false
    this.phase = 'none'
    this.roomId = null
    this.players = []
    this.myId = null
    this.myReady = false
    this.readySet = new Set()
    this.lobbyPlayers = []
    this.error = null
    this.fatal = null
    this.lastHostId = null
    this.syncHeartbeat()
    this.publish()
  }

  /** 准备/取消准备（房主本地聚合；客机单播给房主） */
  toggleReady = (): void => {
    if (this.phase !== 'lobby' || !this.myId) return
    const v = !this.myReady
    this.myReady = v
    if (this.hostNow()) {
      if (v) this.readySet.add(this.myId)
      else this.readySet.delete(this.myId)
      this.broadcastLobby()
    } else {
      this.client?.sendAction({ t: 'ready', v })
    }
    this.publish()
  }

  /** 房主开局：全员（≥minPlayers 人）就绪后广播 {t:'start'}，双方同帧进入对局 */
  hostStart = (): void => {
    if (this.phase !== 'lobby' || !this.hostNow()) return
    const allReady =
      this.lobbyPlayers.length >= this.minPlayers && this.lobbyPlayers.every((p) => p.ready)
    if (!allReady) return
    this.client?.sendState({ t: 'start' })
    this.begin()
  }

  /** 房主切换房间可见性（服务端校验房主身份；私密凭房间号仍可加入） */
  togglePublic = (): void => {
    if (this.phase !== 'lobby' || !this.hostNow()) return
    this.isPublic = !this.isPublic
    this.client?.setRoomPublic(this.isPublic)
    this.publish()
  }

  // ---------- 对局消息 ----------

  /** 输入/消息上行（→ 房内其他人收到 peer_action）——游戏自定义语义 */
  sendAction = (payload: unknown): void => {
    this.client?.sendAction(payload)
  }

  /** 主机快照/状态下行（→ 房内其他人收到 game_state，onGameInput 以 '__host__' 转交） */
  sendState = (payload: unknown): void => {
    this.client?.sendState(payload)
  }

  /** 注册对局输入回调（ready/resign 由本会话消化，其余透传给游戏） */
  onGameInput = (cb: InputCallback): void => {
    this.inputCb = cb
  }

  /** 注册开局回调（{t:'start'} 广播或房主本地开局时触发；isHost 用来定先手） */
  onBegin = (cb: BeginCallback): void => {
    this.beginCb = cb
  }

  /** 注册对方认输回调（本方为胜方） */
  onResign = (cb: VoidCallback): void => {
    this.resignCb = cb
  }

  /** 释放资源（组件卸载时调用） */
  dispose = (): void => {
    this.stopHeartbeat()
    this.listeners.clear()
    this.inputCb = null
    this.beginCb = null
    this.resignCb = null
    if (this.ownsClient) this.client?.disconnect()
    this.client = null
  }

  // ---------- 内部 ----------

  private hostNow(): boolean {
    return this.players.length > 0 && this.players[0].id === this.myId
  }

  private urlMax(): number | null {
    const n = Number(urlParam('max'))
    return Number.isFinite(n) && n >= 1 ? n : null
  }

  /** 广播房间大厅（准备名单）——房主是名单唯一聚合者，客机只接收 */
  private broadcastLobby(): void {
    this.lobbyPlayers = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      ready: this.readySet.has(p.id),
    }))
    this.client?.sendState({ t: 'lobby', players: this.lobbyPlayers })
  }

  private begin(): void {
    this.phase = 'playing'
    this.syncHeartbeat()
    this.publish()
    this.beginCb?.(this.hostNow())
  }

  /** 房主在房间大厅阶段每秒广播一次大厅状态（覆盖刚进房漏包/晚到的玩家） */
  private syncHeartbeat(): void {
    const want = this.phase === 'lobby' && this.hostNow()
    if (want && !this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => this.broadcastAndPublish(), 1000)
    } else if (!want && this.heartbeatTimer) {
      this.stopHeartbeat()
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private broadcastAndPublish(): void {
    this.broadcastLobby()
    this.publish()
  }

  private buildSnapshot(): RoomSessionState {
    return {
      phase: this.phase,
      roomId: this.roomId,
      players: this.players,
      myId: this.myId,
      isHost: this.hostNow(),
      isPublic: this.isPublic,
      count: this.players.length,
      lobbyPlayers: this.lobbyPlayers,
      myReady: this.myReady,
      error: this.error,
      fatal: this.fatal,
    }
  }

  private publish(): void {
    this.snapshot = this.buildSnapshot()
    this.listeners.forEach((l) => {
      try {
        l(this.snapshot)
      } catch (e) {
        console.error('[room-session] listener error:', e)
      }
    })
  }

  private bindClient(): void {
    const c = this.client
    if (!c) return

    c.on('match_found', (info: any) => {
      this.roomId = info.room_id
      this.myId = info.player_id
      this.players = info.players || []
      this.lastHostId = this.players[0]?.id ?? null
      if (info.public != null) this.isPublic = !!info.public
      this.syncHeartbeat()
      this.publish()
    })

    c.on('room_state', (info: any) => {
      this.players = info.players || []
      if (info.public != null) this.isPublic = !!info.public
      const alive = new Set(this.players.map((p) => p.id))
      this.readySet = new Set([...this.readySet].filter((id) => alive.has(id)))
      // 主机迁移（花名册第一位变更）：聚合名单随旧主机丢失——
      // 新主机找回自己的准备状态，客机重新上报，名单一轮内自愈
      const newHostId = this.players[0]?.id ?? null
      if (this.lastHostId != null && newHostId !== this.lastHostId) {
        if (this.hostNow()) {
          if (this.myReady && this.myId) this.readySet.add(this.myId)
        } else if (this.myReady) {
          this.client?.sendAction({ t: 'ready', v: true })
        }
      }
      this.lastHostId = newHostId
      if (this.hostNow()) {
        // 房主是准备名单的聚合者：从本地 readySet 重建并广播
        this.broadcastLobby()
      } else {
        // 客机只缓存最近一次广播的名单，这里仅按离场修剪（本地 readySet 不可信）
        this.lobbyPlayers = this.lobbyPlayers.filter((p) => alive.has(p.id))
      }
      this.syncHeartbeat()
      this.publish()
    })

    c.on('peer_action', ({ from, payload }: any) => {
      if (payload?.t === 'ready') {
        // 房主聚合准备状态（client → host 单播，host 广播聚合结果）
        if (payload.v) this.readySet.add(from)
        else this.readySet.delete(from)
        this.broadcastAndPublish()
        return
      }
      if (payload?.t === 'resign') {
        this.resignCb?.()
        return
      }
      this.inputCb?.(from, payload)
    })

    c.on('game_state', ({ payload }: any) => {
      if (payload?.t === 'lobby') {
        this.lobbyPlayers = payload.players ?? []
        this.publish()
        return
      }
      if (payload?.t === 'start') {
        this.begin()
        return
      }
      // 晚加入：房间对局已在进行（房主快照带 phase='playing'）→ 直接进场，不闲置在大厅
      if (payload?.phase === 'playing' && this.phase === 'lobby') this.begin()
      // 其余 game_state = 房主快照（如 PoseSnake 3D 的位置同步），转交游戏侧
      this.inputCb?.('__host__', payload)
    })

    c.on('status', (s: string) => {
      if (s === 'open') {
        // 首连成功 / 自动重连成功：清除断线提示
        if (this.error) {
          this.error = null
          this.publish()
        }
        return
      }
      if (s === 'closed' && !this.leaving) {
        // SDK 会自动重连并重进房；如实提示，重连成功（open）后清除
        this.error = '连接断开——正在重连…'
        this.publish()
      }
    })

    c.on('error', (e: any) => {
      if (this.leaving) return
      const msg = e?.message || '连接出错，请重试'
      // 进房失败（房间号失效/房间已满）与房间被回收（长时间无活动）
      // 都是"这个房间没了"——退房并标 fatal，调用方据此回大厅（组队域的失败
      // 也该回到组队域的起点，而不是掉进单人页）
      if (
        e?.code === 'room_not_found' ||
        e?.code === 'room_full' ||
        e?.code === 'room_expired'
      ) {
        this.leave()
        this.fatal = msg
        this.error = msg
        this.publish()
        return
      }
      this.error = msg
      this.publish()
    })
  }
}
