/**
 * 游戏大厅（/lobby）—— 联机枢纽：实时房间板 + 建房入口 + 联机指引。
 * 只关心"联机"这一件事：谁在线、哪些房间可加入、怎么开新房间。
 */
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useGameStore } from '../store/gameStore'
import { artStyle, maxPlayersOf, roomLaunchPath, useCatalog } from '../games/catalog'
import { takeLobbyNotice } from '../../packages/game-sdk/src/index'

interface LiveRoom {
  id: string
  game_type: string
  player_count: number
  max_players: number
}

function PlayerSlots({ count, max }: { count: number; max: number }) {
  return (
    <span className="inline-flex gap-1">
      {Array.from({ length: max }).map((_, i) => (
        <span
          key={i}
          className={`w-3 h-3 rounded-full border-2 border-[var(--ink)] ${i < count ? 'bg-[#22c55e]' : 'bg-white'}`}
        />
      ))}
    </span>
  )
}

export default function LobbyHub() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const playerName = useGameStore((s) => s.playerName)
  const games = useCatalog((s) => s.games)
  const catalogLoaded = useCatalog((s) => s.loaded)
  const load = useCatalog((s) => s.load)
  const [rooms, setRooms] = useState<LiveRoom[]>([])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    let alive = true
    let iv: ReturnType<typeof setInterval> | null = null
    const poll = () =>
      fetch('/api/rooms')
        .then((r) => r.json())
        .then((d) => alive && setRooms(d.rooms ?? []))
        .catch(() => {})
    const start = () => {
      poll()
      iv = setInterval(poll, 3000)
    }
    const stop = () => {
      if (iv) clearInterval(iv)
      iv = null
    }
    const onVis = () => (document.hidden ? stop() : start())
    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVis)
      stop()
    }
  }, [])

  const multiplayerGames = games.filter((g) => g.supportsRoomJoin)
  const playersOnline = rooms.reduce((sum, r) => sum + r.player_count, 0)
  const [createOpen, setCreateOpen] = useState(false)
  const [pickedGameId, setPickedGameId] = useState('')
  const [roomCode, setRoomCode] = useState('')
  const [roomJoinErr, setRoomJoinErr] = useState<string | null>(null)
  /** 游戏页带来的提示（房间已解散等）——一次性消费 */
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const n = takeLobbyNotice()
    if (n) setNotice(n)
  }, [])

  // 建房选中的游戏（默认第一款）
  const pickedGame = multiplayerGames.find((g) => g.id === pickedGameId) ?? multiplayerGames[0]

  // 从游戏页/简介页跳来时带着「我想玩这个」：自动弹建房窗并预选该游戏
  const wantedGame = searchParams.get('game')
  useEffect(() => {
    if (!wantedGame) return
    if (!multiplayerGames.some((g) => g.id === wantedGame)) return
    setPickedGameId(wantedGame)
    setCreateOpen(true)
    // 清掉意图参数：刷新页面不该反复弹窗
    const next = new URLSearchParams(searchParams)
    next.delete('game')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedGame, multiplayerGames.length])

  // 凭房间号加入：解析房间（含私密房间）→ 跳到对应游戏的房间大厅
  const joinByCode = (code?: string) => {
    const id = (code ?? roomCode).trim()
    if (!id) return
    setRoomJoinErr(null)
    fetch(`/api/rooms/${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('notfound'))))
      .then((d) => {
        const room = d.room
        const game = games.find((g) => g.id === room.game_type)
        if (!game) {
          setRoomJoinErr('该房间的游戏当前不可用')
          return
        }
        navigate(roomLaunchPath(game, playerName, { room: room.id }).path)
      })
      .catch(() => setRoomJoinErr('房间不存在——检查房间号'))
  }

  // 深链 /lobby?room=<房间号>：直接加入该房间（SDK 的 lobbyUrl({room}) 约定）
  // 等目录加载完再执行——否则查不到 game_type 对应的游戏就直接放弃跳转了
  const wantedRoom = searchParams.get('room')
  useEffect(() => {
    if (!wantedRoom || !catalogLoaded) return
    const next = new URLSearchParams(searchParams)
    next.delete('room')
    setSearchParams(next, { replace: true })
    joinByCode(wantedRoom)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedRoom, catalogLoaded])

  return (
    <Layout>
      <Header />

      <main className="w-full px-6 lg:px-10 pb-16">
        {/* 游戏页带来的提示（房间已解散等） */}
        {notice && (
          <p className="mt-5 px-4 py-3 rounded-2xl border-2 border-[var(--ink)] bg-[#fee2e2] text-sm font-extrabold text-[var(--bad)] shadow-[3px_3px_0_var(--ink)]">
            ⚠ {notice}
            <button
              onClick={() => setNotice(null)}
              className="float-right font-extrabold text-gray-400 hover:text-gray-700"
            >
              ✕
            </button>
          </p>
        )}
        {/* 标题 + 在线状态 */}
        <div className="pt-8 pb-6 flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl font-extrabold flex items-center gap-3">
              🎮 游戏大厅
              <span className="w-3.5 h-3.5 rounded-full border-2 border-[var(--ink)] bg-[#22c55e] animate-pulse" />
            </h1>
            <p className="text-gray-600 mt-1.5 font-semibold">
              开房间、约好友、实时联机 —— 房间实时刷新，点「加入」即刻进场
            </p>
          </div>
          <div className="flex gap-3 items-center">
            <div className="h-12 px-5 rounded-2xl border-2 border-[var(--ink)] bg-white shadow-[4px_4px_0_var(--ink)] flex items-center gap-2.5 min-w-36 shrink-0">
              <span className="text-2xl font-extrabold text-[var(--brand)] font-mono leading-none">
                {rooms.length}
              </span>
              <span className="text-xs text-gray-500 font-bold leading-tight whitespace-nowrap">在线房间</span>
            </div>
            <div className="h-12 px-5 rounded-2xl border-2 border-[var(--ink)] bg-white shadow-[4px_4px_0_var(--ink)] flex items-center gap-2.5 min-w-36 shrink-0">
              <span className="text-2xl font-extrabold text-[#16a34a] font-mono leading-none">
                {playersOnline}
              </span>
              <span className="text-xs text-gray-500 font-bold leading-tight whitespace-nowrap">对局中玩家</span>
            </div>
            <button
              onClick={() => setCreateOpen(true)}
              className="btn-primary h-12 px-6 rounded-2xl text-sm font-extrabold"
            >
              ➕ 创建房间
            </button>
            <div className="flex items-center gap-2">
              <input
                value={roomCode}
                onChange={(e) => {
                  setRoomCode(e.target.value)
                  setRoomJoinErr(null)
                }}
                onKeyDown={(e) => e.key === 'Enter' && joinByCode()}
                placeholder="🔑 房间号"
                className="input-field h-12 px-4 rounded-2xl text-sm w-36"
              />
              <button
                onClick={() => joinByCode()}
                disabled={!roomCode.trim()}
                className="btn-secondary h-12 px-4 rounded-2xl text-sm font-extrabold disabled:opacity-40"
              >
                加入
              </button>
            </div>
          </div>
          {roomJoinErr && (
            <p className="w-full mt-2 text-xs font-extrabold text-[var(--bad)]">{roomJoinErr}</p>
          )}
        </div>

        {/* 房间板 */}
        <section className="w-full">
          <h2 className="text-lg font-extrabold mb-4 flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-[var(--ink)] bg-red-500 animate-pulse" />
            当前房间
          </h2>
          {rooms.length === 0 ? (
            <div className="glass-card rounded-3xl px-10 py-14 text-center">
              <div className="relative w-28 h-28 mx-auto mb-5">
                <div className="absolute inset-0 rounded-2xl border-2 border-[var(--ink)] bg-white shadow-[4px_4px_0_var(--ink)] rotate-6" />
                <div className="absolute inset-0 rounded-2xl border-2 border-[var(--ink)] bg-[var(--paper)] flex items-center justify-center text-5xl -rotate-3">
                  🎮
                </div>
                <span className="absolute -right-3 -top-2 text-2xl float-art">✨</span>
              </div>
              <p className="text-lg font-extrabold text-gray-800">现在还没有房间</p>
              <p className="text-gray-500 text-sm mt-2 max-w-md mx-auto leading-relaxed font-medium">
                点右上角「➕ 创建房间」选一款游戏，房间就会出现在这里；好友打开大厅即可看到并一键加入。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-6">
              {rooms.map((r) => {
                const game = games.find((g) => g.id === r.game_type)
                const joinable = !!game?.supportsRoomJoin && r.player_count < r.max_players
                return (
                  <div key={r.id} className="game-card rounded-3xl p-5 flex items-center gap-4">
                    <div
                      className="w-16 h-16 rounded-2xl border-2 border-[var(--ink)] flex items-center justify-center text-3xl flex-shrink-0 shadow-[3px_3px_0_var(--ink)]"
                      style={game ? artStyle(game) : { background: '#9ca3af' }}
                    >
                      {game?.icon ?? '🎮'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-extrabold text-gray-900 truncate">{game?.name ?? r.game_type}</p>
                      <p className="text-xs text-gray-500 font-mono mt-0.5">{r.id.slice(0, 10)}</p>
                      <div className="flex items-center gap-2 mt-2">
                        <PlayerSlots count={r.player_count} max={r.max_players} />
                        <span className="text-xs text-gray-500 font-bold">
                          {r.player_count}/{r.max_players} 人
                        </span>
                      </div>
                    </div>
                    {joinable ? (
                      <button
                        onClick={() => {
                          const t = roomLaunchPath(game!, playerName, { room: r.id })
                          if (t.fullPage) window.location.assign(t.path)
                          else navigate(t.path)
                        }}
                        className="btn-primary px-6 py-2.5 rounded-xl text-sm flex-shrink-0"
                      >
                        加入 →
                      </button>
                    ) : (
                      <span className="tag flex-shrink-0">
                        {r.player_count >= r.max_players ? '已满员' : '进行中'}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* 联机指引 */}
        <section className="w-full mt-12 glass-card rounded-3xl px-8 py-7">
          <h2 className="text-lg font-extrabold mb-5">和朋友联机，三步就行</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              { n: 1, t: '创建房间', d: '房主点「➕ 创建房间」选一款游戏，直接进入房间大厅' },
              { n: 2, t: '房间上墙', d: '房间立即出现在本页「当前房间」，所有人实时可见' },
              { n: 3, t: '好友加入', d: '好友点「加入」，输入经大厅中继给房主，即刻同场对战' },
            ].map((s) => (
              <div key={s.n} className="flex gap-3 items-start">
                <span className="w-9 h-9 rounded-xl border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white font-extrabold flex items-center justify-center flex-shrink-0 shadow-[2px_2px_0_var(--ink)]">
                  {s.n}
                </span>
                <div>
                  <p className="font-extrabold text-gray-900 text-sm">{s.t}</p>
                  <p className="text-xs text-gray-500 mt-1 leading-relaxed">{s.d}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <footer className="mt-14 text-center text-gray-500 text-sm font-semibold">
          <p>MyGames · AI 游戏平台</p>
        </footer>
      </main>

      {/* 创建房间 modal：选游戏 → 进入房间大厅（房主） */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[8px_8px_0_var(--ink)] p-5 modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-lg font-extrabold">🌐 创建房间</h3>
              <button
                onClick={() => setCreateOpen(false)}
                className="w-8 h-8 rounded-lg border-2 border-[var(--ink)] bg-white font-extrabold hover:translate-y-[-1px] transition-all"
              >
                ✕
              </button>
            </div>
            {multiplayerGames.length === 0 ? (
              <p className="text-sm text-gray-500 font-bold text-center py-4">
                暂无可联机游戏——先在游戏墙挑一款支持联机的进入
              </p>
            ) : (
              <>
                <label className="block text-xs font-extrabold text-gray-500 tracking-widest mb-1.5">
                  选择游戏
                </label>
                <select
                  value={pickedGameId}
                  onChange={(e) => setPickedGameId(e.target.value)}
                  className="w-full px-3 py-3 rounded-xl border-2 border-[var(--ink)] bg-white text-sm font-extrabold text-gray-900 focus:outline-none focus:ring-2 focus:ring-[var(--brand)] cursor-pointer"
                >
                  {multiplayerGames.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.icon} {g.name}（最多 {maxPlayersOf(g)} 人）
                    </option>
                  ))}
                </select>

                {/* 选中游戏预览 */}
                {pickedGame && (
                  <div className="mt-3 flex items-center gap-3 p-3 rounded-2xl border-2 border-[var(--paper)] bg-[var(--paper)]/60">
                    <span
                      className="w-11 h-11 rounded-xl border-2 border-[var(--ink)] flex items-center justify-center text-2xl flex-shrink-0 shadow-[2px_2px_0_var(--ink)]"
                      style={artStyle(pickedGame)}
                    >
                      {pickedGame.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-extrabold text-gray-900 truncate">
                        {pickedGame.name}
                      </span>
                      <span className="block text-xs text-gray-500 font-bold">
                        最多 {maxPlayersOf(pickedGame)} 人 · 你将成为房主
                      </span>
                    </span>
                  </div>
                )}

                <div className="flex gap-3 mt-4">
                  <button
                    onClick={() => {
                      if (!pickedGame) return
                      setCreateOpen(false)
                      navigate(
                        roomLaunchPath(pickedGame, playerName, {
                          create: true,
                          max: maxPlayersOf(pickedGame),
                        }).path
                      )
                    }}
                    className="btn-primary flex-1 py-3 rounded-2xl text-sm font-extrabold"
                  >
                    创建房间 →
                  </button>
                  <button
                    onClick={() => {
                      if (!pickedGame) return
                      setCreateOpen(false)
                      // 快速匹配：进匹配池——有同游戏的公开房间就复用，没有就自动建房
                      navigate(
                        roomLaunchPath(pickedGame, playerName, {
                          match: true,
                          max: maxPlayersOf(pickedGame),
                        }).path
                      )
                    }}
                    className="btn-secondary flex-1 py-3 rounded-2xl text-sm font-extrabold"
                  >
                    ⚡ 快速匹配
                  </button>
                </div>
                <p className="text-[11px] text-gray-400 mt-3 text-center font-bold">
                  创建房间 → 房间上墙等人加入；快速匹配 → 有人就直接同场，没人则自动开房
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </Layout>
  )
}
