/**
 * lobby-embed.js 入口 —— 被大厅 iframe 承载的游戏用（postMessage 通道）。
 *
 * 产物 public/lobby-embed.js 由构建脚本从本文件生成，**不要手改产物**。
 *
 * 一行接入：
 *   <script src="https://<lobby-host>/lobby-embed.js"></script>
 *
 * 联机怎么来的：**大厅页持有房间会话**（与内置游戏同一份 RoomSession），
 * 游戏只管对局消息——不需要知道大厅地址、不需要自己实现准备/开局/可见性。
 * 收到 lobby:room 就说明你在房间里；收到 lobby:begin 就开打。
 *
 * 消息契约（postMessage，双向）：
 *   大厅 → 游戏: lobby:hello  { game_id, player_name }
 *                lobby:room   { state }        房间状态快照（phase/players/isHost/...）
 *                lobby:begin  { isHost }        房主开局
 *                lobby:action { from, payload } 对端输入
 *                lobby:state  { from, payload } 主机快照（from='__host__'）
 *                lobby:resign {}                对方认输
 *   游戏 → 大厅: lobby:ready
 *                lobby:score  { score }
 *                lobby:action { payload }       我的输入（上行）
 *                lobby:state  { payload }       我是主机时的快照（下行）
 *                lobby:leave  {}                我要退出房间
 */
import type { RoomSessionState } from '../roomSession'

type Handler = (payload: any) => void

export interface LobbyEmbedPlayer {
  name: string | null
  gameId: string | null
}

export type EmbedEvent = 'hello' | 'room' | 'begin' | 'action' | 'state' | 'resign'

export interface LobbyEmbedApi {
  /** 当前玩家（由大厅注入） */
  player: LobbyEmbedPlayer
  /** 是否运行在大厅 iframe 里（不在则整个脚本不挂载） */
  embedded: boolean
  /** 当前房间状态快照；不在房间里为 null */
  room: RoomSessionState | null
  /** 对局结束/得分变化时上报成绩 */
  reportScore(score: number): void
  /** 大厅地址（游戏内「去大厅组队」入口用） */
  lobbyUrl(opts?: { game?: string; room?: string }): string
  /** 输入上行（→ 房内其他人） */
  sendAction(payload: unknown): void
  /** 主机快照下行（我是主机时用） */
  sendState(payload: unknown): void
  /** 请大厅退出房间 */
  leave(): void
  /** 订阅大厅事件 */
  on(event: EmbedEvent, cb: Handler): LobbyEmbedApi
  off(event: EmbedEvent, cb: Handler): LobbyEmbedApi
}

function install(): void {
  const w = window as any
  // 不在大厅 iframe 里：静默退出（独立站点请用 lobby.js）
  if (w.parent === w) return
  const parentWin = w.parent as Window

  /**
   * 大厅 origin——**钉死**后只信这个来源。
   *
   * 为什么要钉：嵌入通道的载荷（身份、房间、成绩）是有价值的，
   * 而 postMessage 本身不校验来源。若放任任何来源，第三方页面把自己
   * 的页面 iframe 套进游戏，就能伪造 lobby:room / lobby:begin / 成绩。
   *
   * 钉死流程：只接受「父窗口」发来的消息（ev.source 必须是 parent），
   * 并从第一条消息的 lobby_url（大厅自报地址）确定 origin，此后只认它。
   * 大厅没给 lobby_url 时，退化为钉住首个来源 origin。
   */
  let pinnedOrigin: string | null = null

  /** 从 URL 取 origin（取不到返回 null） */
  function originOf(url: string): string | null {
    try {
      return new URL(url).origin
    } catch {
      return null
    }
  }

  const post = (msg: unknown) => {
    try {
      // 已钉死 → 定向投递；未钉死（大厅还没自报地址）→ 只能用 '*'
      parentWin.postMessage(msg, pinnedOrigin ?? '*')
    } catch {
      /* 跨源异常时静默 */
    }
  }

  const player: LobbyEmbedPlayer = { name: null, gameId: null }
  const handlers: Record<string, Set<Handler>> = {}
  let room: RoomSessionState | null = null
  /** 大厅地址——由大厅在 lobby:hello 里主动告知（跨源时读不到 parent.location） */
  let lobbyOrigin: string | null = null

  const emit = (event: string, payload?: any) => {
    handlers[event]?.forEach((cb) => {
      try {
        cb(payload)
      } catch (e) {
        console.error('[lobby-embed] handler error:', e)
      }
    })
  }

  w.addEventListener('message', (ev: MessageEvent) => {
    // ① 只信父窗口（身份判定：别的窗口即使知道协议也进不来）
    if (ev.source !== parentWin) return
    // ② 已钉死 origin → 只认它
    if (pinnedOrigin && ev.origin !== pinnedOrigin) return

    const d = (ev.data || {}) as any
    switch (d.type) {
      case 'lobby:hello': {
        // 大厅自报地址 → 钉死来源 origin（此后任何其他来源的消息一律丢弃）
        if (d.lobby_url) {
          const o = originOf(String(d.lobby_url))
          if (o) {
            // 大厅报了自己的 origin → 来源必须与之相符，否则不予采信
            if (pinnedOrigin && o !== pinnedOrigin) return
            pinnedOrigin = o
          }
        }
        if (!pinnedOrigin) {
          // 大厅没报地址：钉住首个来源（配合上面的 ev.source 判定已足够）
          pinnedOrigin = ev.origin || null
        }
        player.name = d.player_name || null
        player.gameId = d.game_id || null
        // 大厅地址：大厅主动告知（跨源 iframe 读不到 parent.location）
        if (d.lobby_url) lobbyOrigin = String(d.lobby_url).replace(/\/+$/, '')
        // 旧契约：同时以 DOM 事件转发，兼容已按 CustomEvent 写的游戏
        try {
          w.dispatchEvent(new CustomEvent('lobby:hello', { detail: player }))
        } catch {
          /* 老浏览器降级：游戏可直接读 LobbyEmbed.player */
        }
        emit('hello', player)
        break
      }
      case 'lobby:room':
        room = d.state ?? null
        emit('room', room)
        break
      case 'lobby:begin':
        emit('begin', { isHost: !!d.isHost })
        break
      case 'lobby:action':
        emit('action', { from: d.from, payload: d.payload })
        break
      case 'lobby:state':
        emit('state', { from: d.from, payload: d.payload })
        break
      case 'lobby:resign':
        emit('resign', {})
        break
      default:
        break
    }
  })

  const api: LobbyEmbedApi = {
    player,
    embedded: true,
    get room() {
      return room
    },
    reportScore(score: number) {
      post({ type: 'lobby:score', score: Number(score) || 0 })
    },
    lobbyUrl(opts: { game?: string; room?: string } = {}) {
      // 优先用大厅告知的地址；同源时可从 parent.location 兜底
      let base = lobbyOrigin ? lobbyOrigin + '/lobby' : '/lobby'
      if (!lobbyOrigin) {
        try {
          const origin = parentWin.location?.origin
          if (origin) base = origin + '/lobby'
        } catch {
          /* 跨源读不到 parent.location：等大厅告知 lobby_url */
        }
      }
      const q = new URLSearchParams()
      if (opts.game) q.set('game', opts.game)
      if (opts.room) q.set('room', opts.room)
      const qs = q.toString()
      return qs ? `${base}?${qs}` : base
    },
    sendAction(payload: unknown) {
      post({ type: 'lobby:action', payload })
    },
    sendState(payload: unknown) {
      post({ type: 'lobby:state', payload })
    },
    leave() {
      post({ type: 'lobby:leave' })
    },
    on(event: EmbedEvent, cb: Handler) {
      ;(handlers[event] ||= new Set()).add(cb)
      return api
    },
    off(event: EmbedEvent, cb: Handler) {
      handlers[event]?.delete(cb)
      return api
    },
  }

  w.LobbyEmbed = api

  // 宣告就绪（大厅据此注入身份；晚于 iframe load 也能收到）
  const announce = () => post({ type: 'lobby:ready' })
  if (document.readyState === 'complete') announce()
  else w.addEventListener('load', announce)
}

install()
