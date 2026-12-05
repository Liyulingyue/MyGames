/**
 * 游戏详情页（/game/:id）—— 点击卡片先看说明，再决定开局。
 * 展示：玩法说明 / 该游戏的实时房间（可加入）/ 该游戏的排行榜 / 启动按钮。
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useGameStore } from '../store/gameStore'
import { artStyle, playersLabel, roomLaunchPath, useCatalog, useGame } from '../games/catalog'
import { lobbyUrl } from '../../packages/game-sdk/src/index'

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
        <main className="p-16 text-center">
          <p className="text-6xl mb-4 animate-pulse">🕹️</p>
          <p className="text-lg font-bold text-gray-500">加载中…</p>
        </main>
      </Layout>
    )
  }

  if (!game) {
    return (
      <Layout>
        <Header title="游戏详情" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-4">🔍</p>
          <p className="text-lg font-bold text-gray-700">找不到游戏「{id}」</p>
          <p className="text-gray-400 text-sm mt-2">请回游戏列表查看。</p>
        </main>
      </Layout>
    )
  }

  const handleStart = () => {
    if (game.kind === 'external') {
      window.location.assign(`/games/ext/${game.id}`) // 整页跳转（外接页不带 COEP）
    } else {
      navigate(roomLaunchPath(game, playerName).path)
    }
  }

  const handleJoin = (room: LiveRoom) => {
    if (!game.supportsRoomJoin) return
    const t = roomLaunchPath(game, playerName, { room: room.id })
    if (t.fullPage) window.location.assign(t.path)
    else navigate(t.path)
  }


  return (
    <Layout>
      <Header title={`${game.icon} ${game.name}`} showBack />

      <main className="max-w-5xl mx-auto px-6 pb-16">
        {/* 渐变横幅 */}
        <div
          className="relative overflow-hidden rounded-3xl border-2 border-[var(--ink)] shadow-[8px_8px_0_var(--ink)] px-10 py-9 mt-8"
          style={artStyle(game)}
        >
          <div className="absolute inset-0 bg-grid opacity-40" />
          <div className="relative z-10 flex items-center gap-6 flex-wrap">
            <div className="w-24 h-24 rounded-2xl border-2 border-[var(--ink)] bg-white/85 flex items-center justify-center text-5xl shadow-[4px_4px_0_var(--ink)] flex-shrink-0 game-icon">
              {game.icon}
            </div>
            <div className="flex-1 min-w-64">
              <h1 className="text-3xl font-extrabold text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.45)]">
                {game.name}
              </h1>
              <p className="text-white/95 mt-1.5 leading-relaxed font-semibold">{game.description}</p>
              <div className="flex flex-wrap gap-2 mt-3">
                <span className="px-3 py-1 rounded-lg border-2 border-[var(--ink)] bg-white text-xs font-extrabold">
                  {playersLabel(game)}
                </span>
                <span className="px-3 py-1 rounded-lg border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white text-xs font-extrabold">
                  {game.kind === 'external' ? '🔗 外接游戏' : '📦 内置游戏'}
                </span>
                {game.cats.map((c) => (
                  <span key={c} className="px-3 py-1 rounded-lg border-2 border-[var(--ink)] bg-white/85 text-xs font-extrabold">
                    {c}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 主内容 */}
        <div className="flex gap-6 mt-8 items-start flex-wrap">
          <div className="flex-1 min-w-72 space-y-6">
            {/* 玩法说明 */}
            <div className="glass-card rounded-3xl p-6">
              <h2 className="font-extrabold mb-4 flex items-center gap-2">
                <div className="section-line" /> 玩法说明
              </h2>
              <ol className="space-y-3">
                {game.instructions?.map((line, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-gray-700">
                    <span className="w-7 h-7 rounded-lg border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white flex items-center justify-center text-xs font-extrabold flex-shrink-0">
                      {i + 1}
                    </span>
                    <span className="pt-1 font-medium">{line}</span>
                  </li>
                )) ?? <li className="text-gray-400 text-sm">暂无说明</li>}
              </ol>
            </div>

            {/* 实时房间 */}
            <div className="glass-card rounded-3xl p-6">
              <h2 className="font-extrabold mb-4 flex items-center gap-2">
                <div className="section-line" />
                <span className="w-3 h-3 rounded-full border-2 border-[var(--ink)] bg-red-500 animate-pulse" /> 实时房间
              </h2>
              {rooms.length === 0 ? (
                <p className="text-gray-500 text-sm font-medium">
                  暂无进行中的房间 —— 点"开始游戏"创建第一个，好友可在首页看到它。
                </p>
              ) : (
                <div className="space-y-3">
                  {rooms.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center gap-3 rounded-xl border-2 border-[var(--ink)] bg-white px-4 py-3 shadow-[3px_3px_0_var(--ink)]"
                    >
                      <div className="flex-1">
                        <p className="text-sm font-extrabold text-gray-800">
                          房主房间 <span className="font-mono text-gray-400 text-xs">{r.id.slice(0, 8)}</span>
                        </p>
                        <p className="text-xs text-gray-500 font-bold">
                          {r.player_count}/{r.max_players} 人
                        </p>
                      </div>
                      {game.supportsRoomJoin && r.player_count < r.max_players ? (
                        <button onClick={() => handleJoin(r)} className="btn-primary px-4 py-1.5 rounded-lg text-xs">
                          加入
                        </button>
                      ) : (
                        <span className="tag">{r.player_count >= r.max_players ? '已满员' : '进行中'}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 排行榜 */}
            <div className="glass-card rounded-3xl p-6">
              <h2 className="font-extrabold mb-4 flex items-center gap-2">
                <div className="section-line" /> 🏆 排行榜
              </h2>
              {leaders.length === 0 ? (
                <p className="text-gray-500 text-sm font-medium">暂无成绩记录 —— 第一个上榜的就是你。</p>
              ) : (
                <div className="space-y-2.5">
                  {leaders.map((e, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 text-sm border-2 border-[var(--ink)] rounded-xl px-4 py-2 bg-white shadow-[2px_2px_0_var(--ink)]"
                    >
                      <span className="w-7 text-center">{MEDALS[i] ?? `${i + 1}.`}</span>
                      <span className="flex-1 font-bold text-gray-700">{e.player}</span>
                      <span className="text-[var(--brand)] font-extrabold font-mono">{e.score}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 启动卡片 */}
          <aside className="w-72 flex-shrink-0 glass-card rounded-3xl p-6 lg:sticky lg:top-24">
            <p className="text-xs font-extrabold text-gray-400 tracking-widest mb-3">准备就绪？</p>
            <button onClick={handleStart} className="btn-primary w-full h-14 rounded-2xl text-lg">
              {game.kind === 'external' ? '🚀 启动游戏' : '▶ 单人开始'}
            </button>
            {game.supportsRoomJoin && (
              <>
                <button
                  onClick={() => navigate(lobbyUrl({ game: game.id }))}
                  className="btn-secondary w-full mt-3 h-14 rounded-2xl text-sm font-extrabold"
                >
                  🌐 去大厅组队
                </button>
                <p className="text-[11px] text-gray-400 mt-2 leading-relaxed font-medium text-center">
                  建房 / 快速匹配 / 凭房间号加入 —— 都在大厅完成
                </p>
              </>
            )}
            {game.kind === 'external' && (
              <p className="text-xs text-gray-500 mt-3 leading-relaxed font-medium">
                外接游戏运行在 <span className="font-mono font-bold">{new URL(game.url ?? '').host}</span>。
                需先启动游戏本体（开发：npm run dev；生产：docker），否则会看到连接提示。
              </p>
            )}
            <p className="text-xs text-gray-400 mt-3 leading-relaxed font-medium">
              登录后玩家名自动使用账号名，成绩计入排行榜。
            </p>
            <Link to="/" className="block text-center text-xs font-bold text-gray-400 hover:text-gray-700 mt-5">
              ← 返回游戏列表
            </Link>
          </aside>
        </div>
      </main>
    </Layout>
  )
}
