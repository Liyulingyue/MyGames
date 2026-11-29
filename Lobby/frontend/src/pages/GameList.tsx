/**
 * 游戏列表页（/）—— 全宽滚动瓦片墙 + 分类筛选 + 精选横幅。
 * 目录数据来自 /api/games（上架即展示）。点击游戏 → /game/:id 详情页。
 */
import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Header, Layout } from '../components'
import { artStyle, playersLabel, useCatalog, type CatalogGame } from '../games/catalog'
import { useAuthStore } from '../store/authStore'

const CATS = ['全部', '多人', '体感', '外接']

/** 精选横幅（取第一个可联机游戏） */
function FeaturedStrip({ game, onOpen }: { game: CatalogGame; onOpen: (g: CatalogGame) => void }) {
  return (
    <section
      onClick={() => onOpen(game)}
      className="relative overflow-hidden rounded-3xl mb-10 cursor-pointer group border-2 border-[var(--ink)] shadow-[8px_8px_0_var(--ink)]"
      style={artStyle(game)}
    >
      <div className="absolute inset-0 bg-grid opacity-40" />
      <span className="float-art absolute right-[24%] top-5 text-6xl opacity-60 select-none">✨</span>
      <span className="float-art absolute right-[8%] bottom-4 text-5xl opacity-50 select-none" style={{ animationDelay: '1.4s' }}>⚡</span>
      <div className="relative z-10 px-10 py-9 flex items-center gap-8 flex-wrap">
        <div className="w-24 h-24 rounded-2xl border-2 border-[var(--ink)] bg-white/85 flex items-center justify-center text-6xl shadow-[4px_4px_0_var(--ink)] game-icon">
          {game.icon}
        </div>
        <div className="flex-1 min-w-56">
          <p className="text-white text-xs font-extrabold tracking-[0.2em] mb-1.5 bg-[var(--ink)] inline-block px-3 py-1 rounded-lg -rotate-1">
            🔥 本周主打 · 支持联机
          </p>
          <h2 className="text-3xl font-extrabold text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.45)]">
            {game.name}
          </h2>
          <p className="text-white/95 text-sm mt-1 font-semibold">{game.description}</p>
        </div>
        <button className="px-8 py-3.5 rounded-2xl border-2 border-[var(--ink)] bg-white font-extrabold shadow-[4px_4px_0_var(--ink)] group-hover:translate-x-[-3px] group-hover:translate-y-[-3px] group-hover:shadow-[7px_7px_0_var(--ink)] transition-all">
          去看看 →
        </button>
      </div>
    </section>
  )
}

function GameTile({ game, index, onOpen }: { game: CatalogGame; index: number; onOpen: (g: CatalogGame) => void }) {
  return (
    <div
      onClick={() => onOpen(game)}
      className="game-card rounded-2xl rise-in group"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <div className="tile-art relative h-32 flex items-center justify-center" style={artStyle(game)}>
        <div className="absolute inset-0 bg-grid opacity-40" />
        <div className="absolute inset-0 bg-white/25" />
        <span className="game-icon text-5xl drop-shadow-md relative z-10">{game.icon}</span>
        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md border-2 border-[var(--ink)] bg-white text-[11px] font-extrabold">
          {playersLabel(game)}
        </span>
        {game.kind === 'external' ? (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white text-[11px] font-extrabold">
            外接
          </span>
        ) : game.supportsRoomJoin ? (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md border-2 border-[var(--ink)] bg-[#22c55e] text-white text-[11px] font-extrabold">
            可联机
          </span>
        ) : null}
      </div>
      <div className="px-4 py-3 flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-gray-900 truncate">{game.name}</p>
          <p className="text-[11px] text-gray-500 truncate mt-0.5">{game.cats.join(' · ')}</p>
        </div>
        <span className="w-7 h-7 rounded-lg border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white flex items-center justify-center text-xs font-extrabold opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 ml-2">
          →
        </span>
      </div>
    </div>
  )
}

export default function GameList() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const games = useCatalog((s) => s.games)
  const loaded = useCatalog((s) => s.loaded)
  const load = useCatalog((s) => s.load)
  const [catParam, setCatParam] = useSearchParams()
  const cat = catParam.get('cat') ?? '全部' // 筛选同步 URL：可分享/可后退

  useEffect(() => {
    load()
  }, [load])

  const featured =
    games.find((g) => g.kind === 'external' && g.url) ??
    games.find((g) => g.supportsRoomJoin) ??
    games[0]
  const handleOpen = (game: CatalogGame) => navigate(`/game/${game.id}`)
  const filtered = cat === '全部' ? games : games.filter((g) => g.cats.includes(cat))
  const externalGames = filtered.filter((g) => g.kind === 'external')
  const internalGames = filtered.filter((g) => g.kind === 'internal')

  return (
    <Layout>
      <Header />

      <main className="w-full px-6 lg:px-10 pb-16">
        {loaded && featured && (
          <div className="pt-8">
            <FeaturedStrip game={featured} onOpen={handleOpen} />
          </div>
        )}

        <div className="flex items-center justify-between flex-wrap gap-3 mb-6">
          <div className="flex items-center gap-4">
            <div className="section-line" />
            <h1 className="text-2xl font-extrabold">游戏列表</h1>
            <span className="tag">{filtered.length} 款</span>
          </div>
          <div className="flex gap-2.5 flex-wrap items-center">
            {CATS.map((c) => (
              <button
                key={c}
                onClick={() => setCatParam(c === '全部' ? {} : { cat: c })}
                className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                  cat === c
                    ? 'bg-[var(--ink)] text-white border-2 border-[var(--ink)] shadow-[3px_3px_0_rgba(20,20,20,0.3)]'
                    : 'bg-white text-gray-600 border-2 border-[var(--ink)] shadow-[2px_2px_0_var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px] hover:shadow-[3px_3px_0_var(--ink)]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* 双展区：外接置顶，内置垫底撑场 */}
        {[
          {
            title: '🔗 外接游戏 · 嵌入生态',
            sub: '来自开发者登记的独立站点，经嵌入契约进场',
            list: externalGames,
          },
          {
            title: '📦 内置游戏 · 平台自研',
            sub: '随大厅一起部署，开箱即玩',
            list: internalGames,
          },
        ].map(
          (sec) =>
            sec.list.length > 0 && (
              <section key={sec.title} className="mt-2 mb-12">
                <div className="flex items-center gap-3 mb-6 flex-wrap">
                  <div className="section-line" />
                  <h2 className="text-xl font-extrabold">{sec.title}</h2>
                  <span className="tag">{sec.list.length} 款</span>
                  <p className="text-xs text-gray-400 font-semibold ml-1">{sec.sub}</p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-5">
                  {sec.list.map((game, i) => (
                    <GameTile key={game.id} game={game} index={i} onOpen={handleOpen} />
                  ))}
                </div>
              </section>
            ),
        )}

        {loaded && externalGames.length === 0 && internalGames.length === 0 && (
          <p className="text-center text-gray-500 py-16 font-bold">这个分类下暂时没有游戏</p>
        )}

        {!loaded && <p className="text-center text-gray-500 py-16 font-bold">加载中…</p>}

        <footer className="mt-16 text-center text-gray-500 text-sm font-semibold">
          <p>MyGames · AI 游戏平台{user ? ` · ${user.username} 已登录` : ''}</p>
        </footer>
      </main>
    </Layout>
  )
}
