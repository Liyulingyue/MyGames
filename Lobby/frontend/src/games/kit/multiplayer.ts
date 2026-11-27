/**
 * multiplayer —— 内置游戏的可复用多人会话层（基于 @lobby/game-sdk）。
 *
 * 职责（主机权威模型①，见 ARCHITECTURE）：
 * - 连接大厅 WS 并进房：?room= 直连(joinRoom) 或 匹配(joinGame)
 * - 角色判定：房间花名册第一位 = 权威主机；主机掉线自动迁移（花名册顺序即真相）
 * - 通道封装：client.sendAction → 对端 peer_action（输入上行）；
 *   client.sendState → 对端 game_state（主机快照下行）
 * - 大厅仍是哑中继：玩法语义全部在 payload 里，由游戏自解释
 *
 * 使用方（游戏侧）只关心四件事：isHost / sendInput / sendSnapshot / onSnapshot。
 */
import { LobbyClient, type RoomPlayer } from '../../../packages/game-sdk/src/index'

export interface MpSessionOptions {
  /** 目录 id（决定匹配池与房间归属），如 'pose-snake-2' */
  gameId: string
  playerName: string
  /** 大厅房间列表带来的直连房间 id；无则走匹配或建房 */
  roomId?: string | null
  /** 显式建房（跳过匹配复用，建房者即房主） */
  createRoom?: boolean
  maxPlayers?: number
}

export interface MpSession {
  /** 我是否当前权威主机（花名册第一位） */
  isHost(): boolean
  myId(): string | null
  players(): RoomPlayer[]
  roomId(): string | null
  connected(): boolean
  /** 房间可见性（false = 私密，凭房间号加入） */
  isPublic(): boolean
  /** 房主设置房间可见性（服务端校验房主身份） */
  setPublic(isPublic: boolean): void
  /** 输入上行（→ 房内其他人收到 peer_action） */
  sendInput(payload: unknown): void
  /** 快照广播（主机用 → 房内其他人收到 game_state） */
  sendSnapshot(payload: unknown): void
  /** 输入/消息上行（→ 房内其他人收到 peer_action）——游戏自定义语义 */
  sendAction(payload: unknown): void
  onSnapshot(cb: (payload: any, from: string) => void): void
  onInput(cb: (from: string, payload: any) => void): void
  onPeers(cb: (players: RoomPlayer[], iAmHost: boolean) => void): void
  onPublicChange(cb: (isPublic: boolean) => void): void
  onStatus(cb: (connected: boolean) => void): void
  onMatched(cb: (roomId: string) => void): void
  dispose(): void
}

export function createMpSession(opts: MpSessionOptions): MpSession {
  const client = new LobbyClient()
  let myId: string | null = null
  let roomId: string | null = null
  let players: RoomPlayer[] = []
  let roomIsPublic = true
  let disposed = false

  const hostId = () => players[0]?.id ?? null
  const isHost = () => myId != null && hostId() === myId

  client.on('status', (s: string) => {
    statusCbs.forEach((cb) => cb(s === 'open'))
  })
  client.on('match_found', (info: { room_id: string; player_id: string; players: RoomPlayer[]; public?: boolean }) => {
    roomId = info.room_id
    myId = info.player_id
    players = info.players
    roomIsPublic = info.public ?? true
    publicCbs.forEach((cb) => cb(roomIsPublic))
    matchedCbs.forEach((cb) => cb(info.room_id))
    peersCbs.forEach((cb) => cb(players, isHost()))
  })
  client.on('room_state', (info: { players: RoomPlayer[]; public?: boolean }) => {
    players = info.players
    if (info.public != null) {
      roomIsPublic = info.public
      publicCbs.forEach((cb) => cb(roomIsPublic))
    }
    peersCbs.forEach((cb) => cb(players, isHost()))
  })
  client.on('peer_joined', () => {
    // peer_joined 的 payload 是新玩家；花名册以 room_state 为准，这里只触发一次回调刷新
  })
  client.on('peer_action', ({ from, payload }: { from: string; payload: any }) => {
    inputCbs.forEach((cb) => cb(from, payload))
  })
  client.on('game_state', ({ from, payload }: { from: string; payload: any }) => {
    snapshotCbs.forEach((cb) => cb(payload, from))
  })

  const snapshotCbs: Array<(payload: any, from: string) => void> = []
  const inputCbs: Array<(from: string, payload: any) => void> = []
  const peersCbs: Array<(players: RoomPlayer[], iAmHost: boolean) => void> = []
  const publicCbs: Array<(isPublic: boolean) => void> = []
  const statusCbs: Array<(connected: boolean) => void> = []
  const matchedCbs: Array<(roomId: string) => void> = []

  client.connect()
  if (opts.roomId) {
    client.joinRoom(opts.roomId, { playerName: opts.playerName })
  } else if (opts.createRoom) {
    client.createRoom(opts.gameId, { playerName: opts.playerName, maxPlayers: opts.maxPlayers })
  } else {
    client.joinGame(opts.gameId, { playerName: opts.playerName, maxPlayers: opts.maxPlayers })
  }

  return {
    isHost,
    myId: () => myId,
    players: () => players,
    roomId: () => roomId,
    connected: () => client.connected,
    isPublic: () => roomIsPublic,
    setPublic: (v) => client.setRoomPublic(v),
    sendInput: (payload) => client.sendAction(payload),
    sendSnapshot: (payload) => client.sendState(payload),
    sendAction: (payload) => client.sendAction(payload),
    onSnapshot: (cb) => snapshotCbs.push(cb),
    onInput: (cb) => inputCbs.push(cb),
    onPeers: (cb) => peersCbs.push(cb),
    onPublicChange: (cb) => publicCbs.push(cb),
    onStatus: (cb) => statusCbs.push(cb),
    onMatched: (cb) => matchedCbs.push(cb),
    dispose: () => {
      if (disposed) return
      disposed = true
      client.leaveGame()
      client.disconnect()
    },
  }
}
