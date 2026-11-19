/**
 * 游戏详情页（/game/:id）—— 点击卡片先看说明，再决定开局。
 * 展示：玩法说明 / 该游戏的实时房间（可加入）/ 该游戏的排行榜 / 启动按钮。
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useGameStore } from '../store/gameStore'
import { artStyle, launchPathOf, useCatalog, useGame } from '../games/catalog'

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

const MEDALS = ['🥇', '🥈', '🥉']

export default function GameDetail() {
  const { id } = useParams<{ id: string }>()
  const game = useGame(id)
  const catalogLoaded = useCatalog((s) => s.loaded)
  const navigate = useNavigate()
  const playerName = useGameStore((s) => s.playerName)
  const [rooms, setRooms] = useState<LiveRoom[]>([])
  const [leaders, setLeaders] = useState<LeaderRow[]>([])

  // 该游戏的实时房间 + 排行榜
  useEffect(() => {
    if (!game) return
    let alive = true
    const poll = () =>
      fetch('/api/rooms')
        .then((r) => r.json())
        .then((d) => alive && setRooms((d.rooms ?? []).filter((r: LiveRoom) => r.game_type === game.id)))
        .catch(() => {})
    poll()
    const iv = setInterval(poll, 3000)
    fetch(`/api/leaderboard?game_type=${game.id}`)
      .then((r) => r.json())
      .then((d) => alive && setLeaders(d.entries ?? []))
      .catch(() => {})
    return () => {
      alive = false
      clearInterval(iv)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.id])

  if (!catalogLoaded) {
    return (
      <Layout>
        <Header title="游戏详情" showBack />
        <main className="p-16 text-center text-gray-400">
          <p className="text-5xl mb-4 animate-pulse">🕹️</p>
          <p className="text-lg">加载中…</p>
        </main>
      </Layout>
    )
  }

  if (!game) {
    return (
      <Layout>
        <Header title="游戏详情" showBack />
        <main className="p-16 text-center text-gray-500">
          <p className="text-5xl mb-4">🔍</p>
          <p className="text-lg">找不到游戏「{id}」，请回游戏列表查看。</p>
        </main>
      </Layout>
    )
  }

  const handleStart = () => {
    if (game.kind === 'external') {
      window.location.assign(`/games/ext/${game.id}`) // 整页跳转（外接页不带 COEP）
    } else {
      navigate(launchPathOf(game, playerName))
    }
  }

  const handleJoin = (room: LiveRoom) => {
    if (!game.supportsRoomJoin) return
    navigate(`${launchPathOf(game, playerName)}&room=${encodeURIComponent(room.id)}`)
  }

  return (
    <Layout>
      <Header title={`${game.icon} ${game.name}`} showBack />

      <main className="max-w-5xl mx-auto px-6 pb-12">
        {/* 头部：渐变横幅 */}
        <div className="pt-7">
          <div
            className="shine relative overflow-hidden rounded-3xl px-10 py-9 shadow-lg"
            style={artStyle(game)}
          >
            <div className="absolute inset-0 bg-grid opacity-30" />
            <div className="absolute -right-12 -top-16 w-72 h-72 rounded-full bg-white/15 blur-xl" />
            <div className="relative z-10 flex items-center gap-6 flex-wrap">
              <div className="w-24 h-24 rounded-3xl bg-white/25 backdrop-blur flex items-center justify-center text-5xl shadow-lg flex-shrink-0">
                {game.icon}
              </div>
              <div className="flex-1 min-w-64">
                <h1 className="text-3xl font-extrabold text-white drop-shadow">{game.name}</h1>
                <p className="text-white/85 mt-1.5 leading-relaxed">{game.description}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <span className="px-3 py-1 rounded-full bg-white/20 border border-white/30 text-white text-xs font-bold">
                    {game.players} 人
                  </span>
                  <span className="px-3 py-1 rounded-full bg-white/20 border border-white/30 text-white text-xs font-bold">
                    {game.kind === 'external' ? '🔗 外接游戏' : '📦 内置游戏'}
                  </span>
                  {game.cats.map((c) => (
                    <span key={c} className="px-3 py-1 rounded-full bg-white/20 border border-white/30 text-white text-xs font-bold">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 主内容：说明 + 侧栏 */}
        <div className="flex gap-6 mt-8 items-start flex-wrap">
          <div className="flex-1 min-w-72 space-y-5">
            {/* 玩法说明 */}
            <div className="glass-card rounded-2xl p-6">
              <h2 className="font-bold text-gray-800 mb-3 flex items-center gap-2">
                <div className="section-line" /> 玩法说明
              </h2>
              <ol className="space-y-2.5">
                {game.instructions?.map((line, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-gray-600">
                    <span className="w-6 h-6 rounded-full bg-primary-50 text-primary-600 flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">
                      {i + 1}
                    </span>
                    <span className="pt-1">{line}</span>
                  </li>
                )) ?? <li className="text-gray-400 text-sm">暂无说明</li>}
              </ol>
            </div>

            {/* 该游戏的实时房间 */}
            <div className="glass-card rounded-2xl p-6">
              <h2 className="font-bold text-gray-800 mb-3 flex items-center gap-2">
                <div className="section-line" />
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" /> 实时房间
              </h2>
              {rooms.length === 0 ? (
                <p className="text-gray-400 text-sm">
                  暂无进行中的房间 —— 点"开始游戏"创建第一个，好友可在首页看到它。
                </p>
              ) : (
                <div className="space-y-2.5">
                  {rooms.map((r) => (
                    <div key={r.id} className="flex items-center gap-3 bg-gray-50 rounded-xl px-4 py-3 border border-gray-100">
                      <div className="flex-1">
                        <p className="text-sm font-bold text-gray-700">
                          房主房间 <span className="font-mono text-gray-400 text-xs">{r.id.slice(0, 8)}</span>
                        </p>
                        <p className="text-xs text-gray-400">
                          {r.player_count}/{r.max_players} 人
                        </p>
                      </div>
                      {game.supportsRoomJoin && r.player_count < r.max_players ? (
                        <button onClick={() => handleJoin(r)} className="btn-primary px-4 py-1.5 rounded-lg text-white text-xs font-bold">
                          加入
                        </button>
                      ) : (
                        <span className="text-gray-400 text-xs">{r.player_count >= r.max_players ? '已满员' : '观战中'}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 排行榜 */}
            <div className="glass-card rounded-2xl p-6">
              <h2 className="font-bold text-gray-800 mb-3 flex items-center gap-2">
                <div className="section-line" /> 🏆 排行榜
              </h2>
              {leaders.length === 0 ? (
                <p className="text-gray-400 text-sm">暂无成绩记录 —— 第一个上榜的就是你。</p>
              ) : (
                <div className="space-y-2">
                  {leaders.map((e, i) => (
                    <div key={i} className="flex items-center gap-3 text-sm bg-gray-50 rounded-lg px-4 py-2 border border-gray-100">
                      <span className="w-7 text-center">{MEDALS[i] ?? `${i + 1}.`}</span>
                      <span className="flex-1 text-gray-600">{e.player}</span>
                      <span className="text-primary-600 font-bold font-mono">{e.score}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 启动卡片 */}
          <aside className="w-72 flex-shrink-0 glass-card rounded-2xl p-6 sticky top-24">
            <p className="text-xs text-gray-400 mb-2">准备就绪？</p>
            <button onClick={handleStart} className="btn-primary w-full py-4 rounded-2xl text-white text-lg font-extrabold">
              {game.kind === 'external' ? '🚀 启动游戏' : '▶ 开始游戏'}
            </button>
            {game.kind === 'external' && (
              <p className="text-xs text-gray-400 mt-3 leading-relaxed">
                外接游戏运行在 <span className="font-mono">{new URL(game.url ?? '').host}</span>。
                需先启动游戏本体（开发：npm run dev；生产：docker），否则会看到连接提示。
              </p>
            )}
            <p className="text-xs text-gray-400 mt-3 leading-relaxed">
              登录后玩家名自动使用账号名，成绩计入排行榜。
            </p>
            <Link to="/" className="block text-center text-xs text-gray-400 hover:text-primary-600 mt-4">
              ← 返回游戏列表
            </Link>
          </aside>
        </div>
      </main>
    </Layout>
  )
}
