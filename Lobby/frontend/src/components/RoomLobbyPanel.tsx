import { type ReactNode } from 'react'

/**
 * RoomLobbyPanel —— 房间大厅面板（平台组件，房间是平台的域）。
 *
 * 玩家列表 / 准备徽章 / 房主开局 —— 与具体游戏无关的房间域 UI，
 * 由平台维护；对局开始后的画面才归游戏。
 *
 * 承载位置说明：面板渲染在游戏页上（由游戏以 props 注入状态），
 * 因为同一条房间 WS 会话要从大厅阶段活到对局结束——若做成独立平台页，
 * 开局瞬间的跨页导航会掐断房主连接、导致空房间解散。
 */

export interface RoomLobbyPlayer {
  id: string
  name: string
  ready: boolean
}

interface RoomLobbyPanelProps {
  roomId: string | null
  players: RoomLobbyPlayer[]
  isHost: boolean
  myId: string | null
  onToggleReady: () => void
  onStart: () => void
  /** 游戏名等说明行 */
  subtitle?: ReactNode
}

export default function RoomLobbyPanel({
  roomId,
  players,
  isHost,
  myId,
  onToggleReady,
  onStart,
  subtitle,
}: RoomLobbyPanelProps) {
  const allReady = players.length > 0 && players.every((p) => p.ready)

  return (
    <div
      className="absolute inset-0 z-20 overflow-y-auto flex items-center justify-center p-6"
      style={{ backgroundColor: 'rgba(250, 247, 240, 0.96)' }}
    >
      <div className="w-full max-w-md bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] p-6 modal-in">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xl font-extrabold">🌐 房间大厅</h2>
          <span className="tag">房间 {roomId?.slice(0, 6)}</span>
        </div>
        <p className="text-[11px] text-gray-400 font-bold mb-4">
          {subtitle ?? '等待开局'} · {isHost ? '你是房主 👑' : '等待房主开局'}
        </p>
        <ul className="space-y-2 mb-5">
          {players.map((p) => (
            <li
              key={p.id}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl border-2 border-[var(--paper)]"
            >
              <span className="text-sm font-bold text-gray-800">
                {p.name}
                {p.id === myId && (
                  <span className="text-[10px] font-extrabold text-[var(--brand)] ml-1">（你）</span>
                )}
                {p.id === players[0]?.id && <span className="ml-1">👑</span>}
              </span>
              <span
                className={`text-xs font-extrabold px-2 py-0.5 rounded-lg border-2 border-[var(--ink)] ${
                  p.ready ? 'bg-[#dcfce7] text-gray-800' : 'bg-white text-gray-400'
                }`}
              >
                {p.ready ? '✓ 已准备' : '未准备'}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={onToggleReady}
            className={myReadyStyle(players, myId) ? 'btn-secondary w-full py-3 rounded-2xl text-sm' : 'btn-primary w-full py-3 rounded-2xl text-sm'}
          >
            {myReadyStyle(players, myId) ? '取消准备' : '✓ 准备'}
          </button>
          {isHost ? (
            <button
              onClick={onStart}
              disabled={!allReady}
              className={`w-full py-3 rounded-2xl text-sm font-extrabold border-2 border-[var(--ink)] transition-all ${
                allReady ? 'btn-primary' : 'bg-white text-gray-400 cursor-not-allowed'
              }`}
            >
              🚀 开局
            </button>
          ) : (
            <div className="w-full py-3 rounded-2xl text-sm font-extrabold border-2 border-[var(--paper)] text-gray-400 text-center">
              等待所有人准备
            </div>
          )}
        </div>
        <p className="text-[11px] text-gray-400 mt-4 text-center font-bold">
          {isHost
            ? '全员准备后即可开局 · 房间已出现在大厅列表，其他人可加入'
            : '你已准备就绪——等待房主按下开局'}
        </p>
      </div>
    </div>
  )
}

/** 我是否已准备（供按钮文案/样式使用） */
function myReadyStyle(players: RoomLobbyPlayer[], myId: string | null): boolean {
  return players.some((p) => p.id === myId && p.ready)
}
