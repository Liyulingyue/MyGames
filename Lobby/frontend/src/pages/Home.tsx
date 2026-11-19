/**
 * 大厅首页 —— 4399 风格：分类筛选 + 紧凑游戏瓦片墙（滚动浏览）+ 侧栏（实时房间 / 排行榜）。
 * 点击游戏 → /game/:id 详情页，再决定是否开局。
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useGameStore } from '../store/gameStore'
import { GAMES, findGame, launchPathOf, type GameEntry } from '../games/registry'
import { useAuthStore } from '../store/authStore'

interface LiveRoom {
  id: string
  game_type: string
  player_count: number
  max_players: number
}

interface LeaderRow {
  player: string
  score: number
}

const CATS = ['全部', '多人', '体感', '外接']

function GameTile({ game, index, onOpen }: { game: GameEntry; index: number; onOpen: (g: GameEntry) => void }) {
  return (
    <div
      onClick={() => onOpen(game)}
      className="game-card rounded-2xl rise-in"
      style={{ animationDelay: `${Math.min(index, 10) * 45}ms` }}
    >
      {/* 缩略图区 */}
      <div className={`shine relative h-28 bg-gradient-to-br ${game.gradient} flex items-center justify-center`}>
        <div className="absolute inset-0 bg-grid opacity-40" />
        <span className="game-icon text-5xl drop-shadow-md relative z-10">{game.icon}</span>
        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/30 backdrop-blur text-white text-[11px] font-bold">
          {game.players}人
        </span>
        {game.kind === 'external' && (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-white/30 backdrop-blur text-white text-[11px] font-bold">
            外接
          </span>
        )}
        {game.supportsRoomJoin && (
          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-green-500/90 text-white text-[11px] font-bold">
            可联机
          </span>
        )}
      </div>
      {/* 名称区 */}
      <div className="px-3 py-2.5 text-center">
        <p className="text-sm font-bold text-gray-800 truncate group-hover:text-primary-600">{game.name}</p>
        <p className="text-[11px] text-gray-400 mt-0.5 truncate">{game.cats.join(' · ')}</p>
      </div>
    </div>
  )
}

/** 侧栏：实时房间（可加入）+ 排行榜 */
function Sidebar({ rooms, leaders }: { rooms: LiveRoom[]; leaders: LeaderRow[] }) {
  const navigate = useNavigate()
  const playerName = useGameStore((s) => s.playerName)

  const handleJoin = (room: LiveRoom) => {
    const game = findGame(room.game_type)
    if (!game?.supportsRoomJoin) return
    navigate(`${launchPathOf(game, playerName)}&room=${encodeURIComponent(room.id)}`)
  }

  return (
    <aside className="w-72 flex-shrink-0 space-y-4 hidden xl:block">
      <div className="glass-card rounded-2xl p-4">
        <p className="font-bold text-gray-700 flex items-center gap-2 mb-3">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" /> 实时房间
        </p>
        {rooms.length === 0 ? (
          <p className="text-gray-400 text-xs leading-relaxed">
            暂无在线房间。
            <br />
            开一局 Snake Arena，好友就能在这里看到你的房间并一键加入。
          </p>
        ) : (
          <div className="space-y-2.5">
            {rooms.map((r) => {
              const game = findGame(r.game_type)
              const joinable = !!game?.supportsRoomJoin
              return (
                <div key={r.id} className="flex items-center gap-2 bg-gray-50 rounded-xl px-3 py-2.5 border border-gray-100">
                  <span className="text-lg">{game?.icon ?? '🎮'}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-gray-700 truncate">{game?.name ?? r.game_type}</p>
                    <p className="text-[11px] text-gray-400 font-mono">
                      {r.player_count}/{r.max_players} · {r.id.slice(0, 8)}
                    </p>
                  </div>
                  {joinable && (
                    <button onClick={() => handleJoin(r)} className="btn-primary px-2.5 py-1 rounded-lg text-white text-xs font-bold">
                      加入
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="glass-card rounded-2xl p-4">
        <p className="font-bold text-gray-700 flex items-center gap-2 mb-3">🏆 排行榜 · Snake Arena</p>
        {leaders.length === 0 ? (
          <p className="text-gray-400 text-xs leading-relaxed">还没有成绩记录 —— 打一局 Snake Arena，第一名就是你。</p>
        ) : (
          <div className="space-y-2">
            {leaders.slice(0, 8).map((e, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="w-6 text-center">{['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`}</span>
                <span className="flex-1 truncate text-gray-600">{e.player}</span>
                <span className="text-primary-600 font-bold font-mono">{e.score}</span>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-gray-400 mt-3">成绩由对局结束自动上报，永久保存在服务器数据库。</p>
      </div>

      <div className="glass-card rounded-2xl p-4">
        <p className="font-bold text-gray-700 mb-2">💡 大厅玩法</p>
        <ul className="text-xs text-gray-500 space-y-1.5 leading-relaxed">
          <li>· 点击游戏卡片查看详情</li>
          <li>· 开局后房间出现在左上"实时房间"</li>
          <li>· 好友点"加入"即可进入同一房间</li>
          <li>· 外接游戏（🏓 乒乓）从自己的窗口启动</li>
        </ul>
      </div>
    </aside>
  )
}

export default function Home() {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()
  const [cat, setCat] = useState('全部')
  const [rooms, setRooms] = useState<LiveRoom[]>([])
  const [leaders, setLeaders] = useState<LeaderRow[]>([])

  // 实时房间：3s 轮询（页面隐藏时暂停）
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

  // 排行榜：10s 轮询
  useEffect(() => {
    let alive = true
    const poll = () =>
      fetch('/api/leaderboard?game_type=snake-arena')
        .then((r) => r.json())
        .then((d) => alive && setLeaders(d.entries ?? []))
        .catch(() => {})
    poll()
    const iv = setInterval(poll, 10000)
    return () => {
      alive = false
      clearInterval(iv)
    }
  }, [])

  const handleOpen = (game: GameEntry) => navigate(`/game/${game.id}`)
  const filtered = cat === '全部' ? GAMES : GAMES.filter((g) => g.cats.includes(cat))

  return (
    <Layout>
      <Header />

      <main className="max-w-7xl mx-auto px-6 pb-12">
        {/* 顶部：标题 + 分类筛选 */}
        <div className="pt-7 pb-4 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-4">
            <div className="section-line" />
            <h1 className="text-2xl font-extrabold text-gray-800">游戏大厅</h1>
            <span className="text-gray-400 text-sm">{GAMES.length} 款游戏</span>
            {user && (
              <span className="px-3 py-1 rounded-full bg-green-50 border border-green-200 text-green-700 text-xs font-bold">
                👤 {user.username}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {CATS.map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                  cat === c
                    ? 'btn-primary text-white'
                    : 'bg-white text-gray-500 border border-gray-200 hover:border-primary-300 hover:text-primary-600'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* 游戏墙 + 侧栏 */}
        <div className="flex gap-6 items-start">
          <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-4">
            {filtered.map((game, i) => (
              <GameTile key={game.id} game={game} index={i} onOpen={handleOpen} />
            ))}
            {filtered.length === 0 && (
              <p className="text-gray-400 text-sm col-span-full py-10 text-center">这个分类下还没有游戏</p>
            )}
          </div>
          <Sidebar rooms={rooms} leaders={leaders} />
        </div>

        <footer className="mt-12 text-center text-gray-400 text-sm">
          <p>MyGames · AI 游戏平台</p>
        </footer>
      </main>
    </Layout>
  )
}
