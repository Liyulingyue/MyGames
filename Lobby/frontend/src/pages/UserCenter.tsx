/**
 * 用户中心（/account）—— 当前账号的身份、提交状态与快捷入口。
 * 路由页面（可分享/可后退）；访客引导登录。
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useAuthStore } from '../store/authStore'

interface MineGame {
  id: string
  name: string
  icon: string
  status: string
  reviewNote?: string
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  approved: { label: '✅ 已上架', cls: 'bg-[#bbf7d0] text-[#14532d]' },
  pending: { label: '⏳ 待审核', cls: 'bg-[#fef3c7] text-[#92400e]' },
  rejected: { label: '❌ 已驳回', cls: 'bg-[#fecaca] text-[#7f1d1d]' },
  offline: { label: '⛔ 已下架', cls: 'bg-[#e5e7eb] text-[#374151]' },
}

export default function UserCenter() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const logout = useAuthStore((s) => s.logout)
  const [mine, setMine] = useState<MineGame[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!token) {
      setLoading(false)
      return
    }
    fetch('/api/mine/games', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setMine(d.games ?? []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [token])

  if (!user) {
    return (
      <Layout>
        <Header title="用户中心" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-5">👤</p>
          <p className="text-xl font-extrabold text-gray-800">访客模式</p>
          <p className="text-gray-500 text-sm mt-2 max-w-md mx-auto leading-relaxed font-medium">
            当前以游客身份游玩（自动临时名，可联机、成绩不关联账号）。
            登录后可获得固定玩家名、提交游戏与成绩归属。
          </p>
          <Link to="/" className="inline-block mt-6 btn-secondary px-5 py-2.5 text-sm">
            回游戏列表登录
          </Link>
        </main>
      </Layout>
    )
  }

  const initial = user.username.slice(0, 1)

  return (
    <Layout>
      <Header title="👤 用户中心" showBack />

      <main className="max-w-3xl mx-auto px-6 pb-16">
        {/* 账号卡 */}
        <div className="glass-card rounded-3xl p-6 mt-8 flex items-center gap-5 flex-wrap">
          <span className="w-16 h-16 rounded-2xl border-2 border-[var(--ink)] bg-gradient-to-br from-[var(--brand)] to-[var(--brand-2)] text-white font-extrabold text-2xl flex items-center justify-center shadow-[3px_3px_0_var(--ink)]">
            {initial}
          </span>
          <div className="flex-1 min-w-48">
            <p className="text-xl font-extrabold text-gray-900 flex items-center gap-2">
              {user.username}
              {user.is_admin && (
                <span className="px-2 py-0.5 rounded bg-[var(--brand-2)] text-white text-[10px] font-extrabold border border-[var(--ink)]">
                  ADMIN
                </span>
              )}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              平台账号 · 游戏内玩家名与此一致 · 成绩自动关联
            </p>
          </div>
          <button onClick={() => logout()} className="btn px-4 py-2 text-sm">
            退出登录
          </button>
        </div>

        {/* 快捷入口 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
          <Link to="/developer" className="game-card rounded-3xl p-5 flex items-center gap-4 group">
            <span className="w-12 h-12 rounded-xl border-2 border-[var(--ink)] bg-[var(--paper)] flex items-center justify-center text-2xl shadow-[3px_3px_0_var(--ink)]">
              🔑
            </span>
            <div className="flex-1">
              <p className="font-extrabold text-gray-900 text-sm">开发者中心</p>
              <p className="text-xs text-gray-500 mt-0.5">生成/轮换开发者 Key，部署时注册游戏</p>
            </div>
            <span className="text-lg">→</span>
          </Link>
          {user.is_admin && (
            <Link to="/admin" className="game-card rounded-3xl p-5 flex items-center gap-4 group">
              <span className="w-12 h-12 rounded-xl border-2 border-[var(--ink)] bg-[var(--brand-2)] flex items-center justify-center text-2xl text-white shadow-[3px_3px_0_var(--ink)]">
                🛡️
              </span>
              <div className="flex-1">
                <p className="font-extrabold text-gray-900 text-sm">审核台</p>
                <p className="text-xs text-gray-500 mt-0.5">放行或驳回玩家提交的游戏</p>
              </div>
              <span className="text-lg">→</span>
            </Link>
          )}
        </div>

        {/* 我的提交 */}
        <div className="glass-card rounded-3xl p-6 mt-6">
          <h2 className="font-extrabold text-gray-900 mb-4 flex items-center gap-2">
            <div className="section-line" /> 我提交的游戏（{mine.length}）
          </h2>
          {loading ? (
            <p className="text-gray-400 text-sm">加载中…</p>
          ) : mine.length === 0 ? (
            <p className="text-gray-500 text-sm font-medium">
              还没有提交过游戏 —— 到{' '}
              <Link to="/submit-game" className="text-indigo-600 font-bold hover:underline">
                登记页
              </Link>{' '}
              上架你的第一款作品。
            </p>
          ) : (
            <div className="space-y-3">
              {mine.map((g) => (
                <div key={g.id} className="flex items-center gap-3 border-2 border-[var(--ink)] rounded-xl px-4 py-2.5 bg-white shadow-[2px_2px_0_var(--ink)]">
                  <div
                    className="w-10 h-10 rounded-lg border-2 border-[var(--ink)] flex items-center justify-center text-xl flex-shrink-0"
                    style={{ background: 'var(--paper)' }}
                  >
                    {g.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-extrabold text-gray-800 truncate">{g.name}</p>
                    <p className="text-xs text-gray-400 font-mono">{g.id}</p>
                  </div>
                  {g.reviewNote && <span className="text-xs text-[var(--bad)] font-bold">{g.reviewNote}</span>}
                  <span
                    className={`px-2.5 py-1 rounded-lg border-2 border-[var(--ink)] text-xs font-extrabold flex-shrink-0 ${
                      (STATUS_BADGE[g.status] ?? STATUS_BADGE.pending).cls
                    }`}
                  >
                    {(STATUS_BADGE[g.status] ?? STATUS_BADGE.pending).label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="text-xs text-gray-400 mt-8 text-center leading-relaxed">
          成绩查询与个人数据导出在路线图中（防锁定承诺，见 ARCHITECTURE.md）。
        </p>
      </main>
    </Layout>
  )
}
