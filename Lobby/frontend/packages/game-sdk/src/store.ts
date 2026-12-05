/**
 * createLobbyStore —— zustand 工厂，大厅 UI 与游戏共用的响应式状态。
 *
 * 仅供**内置前端**使用（依赖 zustand）。对外分发的 lobby.js / lobby-embed.js
 * 不经过这里——它们只依赖 client / roomSession / lobbyUrl / score 这几个零依赖模块。
 */
import { create } from 'zustand'
import {
  LobbyClient,
  makeGuestName,
  type ConnStatus,
  type ErrorInfo,
  type MatchFoundInfo,
  type RoomPlayer,
  type RoomStateInfo,
  type WSMessage,
} from './client'

export interface LobbyStoreState {
  connected: boolean
  playerName: string
  roomId: string | null
  playerId: string | null
  /** 当前房间花名册（由 room_state 驱动） */
  players: RoomPlayer[]
  latency: number | null
  lastError: ErrorInfo | null
  client: LobbyClient
  setPlayerName: (name: string) => void
  connect: (playerName?: string) => void
  disconnect: () => void
  joinGame: (gameType: string, opts?: { maxPlayers?: number }) => void
  joinRoom: (roomId: string) => void
  leaveGame: () => void
  sendAction: (payload: unknown) => void
  sendState: (payload: unknown) => void
  /** 兼容旧用法的原始发送 */
  send: (msg: WSMessage) => void
}

export interface CreateLobbyStoreOptions {
  url?: string
  defaultPlayerName?: string
  /** 传 false 时由调用方自己控制 client 生命周期 */
  autoConnect?: boolean
}

export function createLobbyStore(opts: CreateLobbyStoreOptions = {}) {
  const client = new LobbyClient({ url: opts.url })
  // 玩家名策略：登录用户由 Header 同步为账号名；游客自动分配临时名并在会话内保持稳定
  let nameFromStorage: string
  if (typeof sessionStorage !== 'undefined') {
    nameFromStorage =
      sessionStorage.getItem('playerName') ?? opts.defaultPlayerName ?? makeGuestName()
    sessionStorage.setItem('playerName', nameFromStorage)
  }

  const useStore = create<LobbyStoreState>()((set, get) => {
    client.on('status', (s: ConnStatus) => set({ connected: s === 'open' }))
    client.on('latency', (l: number) => set({ latency: l }))
    client.on('error', (e: ErrorInfo) => set({ lastError: e }))
    client.on('match_found', (info: MatchFoundInfo) =>
      set({ roomId: info.room_id, playerId: info.player_id, players: info.players })
    )
    client.on('room_state', (info: RoomStateInfo) => set({ players: info.players }))

    return {
      connected: false,
      playerName: nameFromStorage,
      roomId: null,
      playerId: null,
      players: [],
      latency: null,
      lastError: null,
      client,

      setPlayerName: (name) => {
        set({ playerName: name })
        try {
          sessionStorage.setItem('playerName', name)
        } catch {
          /* 隐私模式下忽略 */
        }
      },

      connect: (playerName) => {
        if (playerName) get().setPlayerName(playerName)
        client.connect()
      },

      disconnect: () => client.disconnect(),

      joinGame: (gameType, o) =>
        client.joinGame(gameType, { playerName: get().playerName, maxPlayers: o?.maxPlayers }),

      joinRoom: (roomId) => client.joinRoom(roomId, { playerName: get().playerName }),

      leaveGame: () => client.leaveGame(),

      sendAction: (payload) => client.sendAction(payload),

      sendState: (payload) => client.sendState(payload),

      send: (msg) => client.send(msg),
    }
  })

  if (opts.autoConnect !== false) client.connect()
  return useStore
}
