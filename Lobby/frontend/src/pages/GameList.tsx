/**
 * 游戏列表页（/）—— 4399 风格：全宽滚动瓦片墙 + 分类筛选，只管浏览。
 * 点击游戏 → /game/:id 详情页。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Header, Layout } from '../components'
import { GAMES, type GameEntry } from '../games/registry'

const CATS = ['全部', '多人', '体感', '外接']

function GameTile({ game, index, onOpen }: { game: GameEntry; index: number; onOpen: (g: GameEntry) => void }) {
  return (
    <div
      onClick={() => onOpen(game)}
      className="game-card rounded-2xl rise-in"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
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
      <div className="px-3 py-2.5 text-center">
        <p className="text-sm font-bold text-gray-800 truncate">{game.name}</p>
        <p className="text-[11px] text-gray-400 mt-0.5 truncate">{game.cats.join(' · ')}</p>
      </div>
    </div>
  )
}

export default function GameList() {
  const navigate = useNavigate()
  const [cat, setCat] = useState('全部')

  const handleOpen = (game: GameEntry) => navigate(`/game/${game.id}`)
  const filtered = cat === '全部' ? GAMES : GAMES.filter((g) => g.cats.includes(cat))

  return (
    <Layout>
      <Header />

      <main className="w-full px-6 lg:px-10 pb-16">
        {/* 分类筛选条 */}
        <div className="pt-7 pb-5 flex items-center justify-between flex-wrap gap-3">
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
                    : 'bg-white text-gray-500 border border-gray-200 hover:border-primary-300 hover:text-primary-600'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* 全宽瓦片墙 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-4">
          {filtered.map((game, i) => (
            <GameTile key={game.id} game={game} index={i} onOpen={handleOpen} />
          ))}
        </div>

        <footer className="mt-14 text-center text-gray-400 text-sm">
          <p>MyGames · AI 游戏平台</p>
        </footer>
      </main>
    </Layout>
  )
}
