/**
 * 游戏列表页（/）—— 全宽滚动瓦片墙 + 分类筛选 + 精选横幅。
 * 点击游戏 → /game/:id 详情页。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Header, Layout } from '../components'
import { GAMES, findGame, type GameEntry } from '../games/registry'
import { useAuthStore } from '../store/authStore'

const CATS = ['全部', '多人', '体感', '外接']

/** 精选横幅（取第一个 supportsRoomJoin 的游戏） */
function FeaturedStrip({ game, onOpen }: { game: GameEntry; onOpen: (g: GameEntry) => void }) {
  return (
    <section
      onClick={() => onOpen(game)}
      className={`relative overflow-hidden rounded-3xl mb-8 cursor-pointer group bg-gradient-to-br ${game.gradient}`}
    >
      <div className="absolute inset-0 bg-grid opacity-30" />
      <div className="absolute -right-16 -top-24 w-80 h-80 rounded-full bg-white/15 blur-2xl" />
      <div className="absolute right-40 -bottom-20 w-56 h-56 rounded-full bg-white/10 blur-xl" />
      <span className="float-art absolute right-[26%] top-6 text-6xl opacity-40 select-none">✨</span>
      <div className="relative z-10 px-10 py-8 flex items-center gap-8 flex-wrap">
        <div className="w-24 h-24 rounded-3xl bg-white/25 backdrop-blur flex items-center justify-center text-6xl shadow-xl group-hover:scale-105 transition-transform">
          {game.icon}
        </div>
        <div className="flex-1 min-w-56">
          <p className="text-white/80 text-xs font-bold tracking-widest mb-1">🔥 本周主打 · 支持联机</p>
          <h2 className="text-3xl font-extrabold text-white drop-shadow">{game.name}</h2>
          <p className="text-white/85 text-sm mt-1">{game.description}</p>
        </div>
        <button className="px-8 py-3.5 rounded-2xl bg-white text-gray-800 font-extrabold shadow-lg group-hover:scale-105 transition-transform">
          去看看 →
        </button>
      </div>
    </section>
  )
}

function GameTile({ game, index, onOpen }: { game: GameEntry; index: number; onOpen: (g: GameEntry) => void }) {
  return (
    <div
      onClick={() => onOpen(game)}
      className="game-card rounded-3xl rise-in group"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <div className={`shine relative h-32 bg-gradient-to-br ${game.gradient} flex items-center justify-center`}>
        <div className="absolute inset-0 bg-grid opacity-40" />
        <div className="absolute -left-6 -top-8 w-24 h-24 rounded-full bg-white/20 blur-md" />
        <div className="absolute -right-4 -bottom-10 w-28 h-28 rounded-full bg-black/10 blur-md" />
        <span className="game-icon text-5xl drop-shadow-lg relative z-10">{game.icon}</span>
        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-lg bg-black/30 backdrop-blur text-white text-[11px] font-bold">
          {game.players}人
        </span>
        {game.kind === 'external' ? (
          <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-lg bg-white/30 backdrop-blur text-white text-[11px] font-bold">
            外接
          </span>
        ) : game.supportsRoomJoin ? (
          <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-lg bg-green-500/95 text-white text-[11px] font-bold shadow">
            可联机
          </span>
        ) : null}
      </div>
      <div className="px-4 py-3 flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-800 truncate group-hover:text-indigo-600 transition-colors">
            {game.name}
          </p>
          <p className="text-[11px] text-gray-400 truncate mt-0.5">{game.cats.join(' · ')}</p>
        </div>
        <span className="w-7 h-7 rounded-full bg-indigo-50 text-indigo-500 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 ml-2">
          →
        </span>
      </div>
    </div>
  )
}

export default function GameList() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const [cat, setCat] = useState('全部')

  const handleOpen = (game: GameEntry) => navigate(`/game/${game.id}`)
  const featured = findGame('snake-arena')!
  const filtered = cat === '全部' ? GAMES : GAMES.filter((g) => g.cats.includes(cat))

  return (
    <Layout>
      <Header />

      <main className="w-full px-6 lg:px-10 pb-16">
        {/* 精选横幅 */}
        <div className="pt-7">
          <FeaturedStrip game={featured} onOpen={handleOpen} />
        </div>

        {/* 分类 + 瓦片墙 */}
        <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
          <div className="flex items-center gap-4">
            <div className="section-line" />
            <h1 className="text-2xl font-extrabold text-gray-800">游戏列表</h1>
            <span className="text-gray-400 text-sm">{filtered.length} 款</span>
          </div>
          <div className="flex gap-2 flex-wrap">
            {CATS.map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                  cat === c
                    ? 'btn-primary text-white'
                    : 'bg-white text-gray-500 border border-gray-200 hover:border-indigo-300 hover:text-indigo-600 shadow-sm'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-4">
          {filtered.map((game, i) => (
            <GameTile key={game.id} game={game} index={i} onOpen={handleOpen} />
          ))}
        </div>

        <footer className="mt-14 text-center text-gray-400 text-sm">
          <p>MyGames · AI 游戏平台{user ? ` · ${user.username} 已登录` : ''}</p>
        </footer>
      </main>
    </Layout>
  )
}
