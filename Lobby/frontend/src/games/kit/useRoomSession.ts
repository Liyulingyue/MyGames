/**
 * useRoomSession —— RoomSession 的 React 适配层（游戏侧共享运行时）。
 *
 * 房间域实现在 SDK 的 RoomSession（框架无关，lobby.js / 外接承载页共用同一份）；
 * 本 Hook 只负责把它接到 React：订阅状态快照 + 保持方法引用稳定。
 *
 * 生命周期：会话在首次渲染时创建，**由游戏在卸载时调用 room.leave() 释放**
 * （不要在 Hook 里 dispose——StrictMode 会双调用 effect 的清理函数，
 *  清理里 dispose 会把还在用的会话弄死；leave() 幂等且能重新进房，才是安全的那条路）。
 *
 * 治理归属（与 RoomSession 一致）：
 *   - 房间域（花名册/准备/可见性/开局/退出/对方认输）统一实现，游戏零复制；
 *   - 对局消息归游戏侧：sendAction 发、onGameInput 收；
 *   - 生命周期回调：onBegin(isHost)、onResign。
 */
import { useRef, useSyncExternalStore } from 'react'
import {
  RoomSession,
  type EnterRoomOptions,
  type LobbyPlayer,
  type RoomPhase,
  type RoomPlayer,
  type RoomSessionState,
} from '../../../packages/game-sdk/src/index'

export type { RoomPhase, LobbyPlayer, RoomPlayer }
/** @deprecated 用 EnterRoomOptions；保留旧名以兼容既有导入 */
export type StartRoomOptions = EnterRoomOptions

export interface UseRoomSessionOptions {
  /** 作品 id（决定匹配池） */
  gameId: string
  /** 房间容量（默认 2） */
  maxPlayers?: number
  /** 开局最少人数（默认 2；同场漫游类游戏可设 1，后到者凭主机快照晚加入） */
  minPlayers?: number
}

export function useRoomSession({ gameId, maxPlayers = 2, minPlayers = 2 }: UseRoomSessionOptions) {
  // 会话在渲染体里惰性创建（refs 跨 StrictMode 的双渲染保持同一实例）
  const sessionRef = useRef<RoomSession | null>(null)
  if (!sessionRef.current) {
    sessionRef.current = new RoomSession({ gameId, maxPlayers, minPlayers })
  }
  const session = sessionRef.current

  // 状态快照：RoomSession 每次变更生成新对象，未变更时返回同一引用
  const state: RoomSessionState = useSyncExternalStore(session.subscribe, session.getState)

  return {
    // 状态
    phase: state.phase,
    roomId: state.roomId,
    players: state.players,
    myId: state.myId,
    isHost: state.isHost,
    isPublic: state.isPublic,
    count: state.count,
    minPlayers: session.minPlayers,
    lobbyPlayers: state.lobbyPlayers,
    myReady: state.myReady,
    error: state.error,
    fatal: state.fatal,
    // 房间域操作（RoomSession 的绑定方法，引用稳定）
    enterRoom: session.enterRoom,
    leave: session.leave,
    toggleReady: session.toggleReady,
    hostStart: session.hostStart,
    togglePublic: session.togglePublic,
    // 对局消息
    sendAction: session.sendAction,
    sendState: session.sendState,
    onGameInput: session.onGameInput,
    onBegin: session.onBegin,
    onResign: session.onResign,
  }
}
