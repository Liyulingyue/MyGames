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
  /** 退出房间：断开会话并回到开始面板（房主离开时房间按花名册迁移主机） */
  onLeave: () => void
  /** 游戏名等说明行 */
  subtitle?: ReactNode
  /** 房间可见性（false = 私密，不出现在大厅房间列表） */
  isPublic?: boolean
  /** 房主切换可见性；非房主传 null/undefined 隐藏开关 */
  onTogglePublic?: (() => void) | null
  /** 连接/进房错误（来自 useRoomSession.error），null = 无 */
  error?: string | null
  /** 开局最少人数（默认 2；与游戏侧 hostStart 的门槛保持一致） */
  minPlayers?: number
}

export default function RoomLobbyPanel({
  roomId,
  players,
  isHost,
  myId,
  onToggleReady,
  onStart,
  onLeave,
  subtitle,
  isPublic = true,
  onTogglePublic = null,
  error = null,
  minPlayers = 2,
}: RoomLobbyPanelProps) {
  const allReady = players.length >= minPlayers && players.every((p) => p.ready)
  const iAmReady = myReadyStyle(players, myId)

  return (
    <div className="fixed inset-0 z-20 overflow-y-auto flex items-center justify-center p-6">
      {/* 背景由承载方提供（平台纸面+点阵），面板本体透明 */}
      <div className="w-full max-w-md bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] p-6 modal-in">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xl font-extrabold">🌐 房间大厅</h2>
          <span
            className="tag cursor-pointer select-none"
            title={roomId ? `点击复制完整房间号：${roomId}` : undefined}
            data-room-id={roomId ?? ''}
            onClick={() => {
              if (roomId && navigator.clipboard) {
                void navigator.clipboard.writeText(roomId)
              }
            }}
          >
            房间 {roomId?.slice(0, 6)} 📋
          </span>
        </div>
        <p className="text-[11px] text-gray-400 font-bold mb-4">
          {subtitle ?? '等待开局'} · {isHost ? '你是房主 👑' : '等待房主开局'}
        </p>
        {error && (
          <p className="text-[11px] font-extrabold text-[var(--bad)] bg-[#fee2e2] border-2 border-[var(--bad)] rounded-xl px-3 py-2 mb-4">
            ⚠ {error}
          </p>
        )}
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
        {/* 可见性（房主开关；私密房间不上房间列表，凭房间号加入） */}
        <div className="flex items-center justify-between px-3 py-2 mb-4 rounded-xl border-2 border-[var(--paper)] bg-[var(--paper)]/60">
          <span className="text-xs font-extrabold text-gray-600">
            {isPublic ? '🌐 公开房间 · 大厅列表可见' : '🔒 私密房间 · 凭房间号加入'}
          </span>
          {isHost && onTogglePublic && (
            <button
              onClick={onTogglePublic}
              className={`px-3 py-1 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] transition-all ${
                isPublic ? 'bg-white text-gray-600' : 'bg-[var(--ink)] text-white'
              }`}
            >
              {isPublic ? '转为私密' : '转为公开'}
            </button>
          )}
        </div>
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
        <button
          onClick={onLeave}
          className="w-full mt-1 py-2.5 rounded-2xl text-sm font-extrabold border-2 border-[var(--ink)] bg-white text-gray-600 hover:text-[var(--bad)] hover:bg-[#fee2e2] transition-all"
        >
          🚪 退出房间
        </button>
        <p className="text-[11px] text-gray-400 mt-4 text-center font-bold">
          {isHost
            ? isPublic
              ? '全员准备后即可开局 · 房间已出现在大厅列表，其他人可加入'
              : '全员准备后即可开局 · 私密房间凭房间号加入'
            : iAmReady
              ? '你已准备就绪——等待房主按下开局'
              : '准备后等待房主开局 · 也可把房间号分享给朋友'}
        </p>
      </div>
    </div>
  )
}

/** 我是否已准备（供按钮文案/样式使用） */
function myReadyStyle(players: RoomLobbyPlayer[], myId: string | null): boolean {
  return players.some((p) => p.id === myId && p.ready)
}
