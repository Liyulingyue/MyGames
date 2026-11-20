/**
 * 审核台（/admin）—— 管理员专属：待审队列 + 通过/驳回。
 * 普通用户访问会被后端拒绝（403 语义：ok=false）。
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Header, Layout } from '../components'
import { artStyle, type ReviewEntry } from '../games/catalog'
import { useAuthStore } from '../store/authStore'

const STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: '⏳ 待审核', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  approved: { label: '✅ 已上架', cls: 'bg-green-50 text-green-700 border-green-200' },
  rejected: { label: '❌ 已驳回', cls: 'bg-red-50 text-red-700 border-red-200' },
}

export default function AdminReview() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const [entries, setEntries] = useState<ReviewEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [note, setNote] = useState<Record<string, string>>({})

  const load = async () => {
    if (!token) {
      setLoading(false)
      return
    }
    try {
      const r = await fetch('/api/admin/games', { headers: { Authorization: `Bearer ${token}` } })
      const d = await r.json()
      if (!r.ok || d.ok === false) {
        setError(d.error ?? '无权访问')
        setEntries([])
      } else {
        setEntries(d.games ?? [])
        setError(null)
      }
    } catch {
      setError('网络错误')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const review = async (id: string, approve: boolean) => {
    if (!token) return
    await fetch(`/api/admin/games/${id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ approve, note: note[id] ?? '' }),
    })
    load()
  }

  if (!user?.is_admin) {
    return (
      <Layout>
        <Header title="审核台" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-5">🔒</p>
          <p className="text-xl font-bold text-gray-700">需要管理员权限</p>
          <p className="text-gray-400 text-sm mt-2">
            请用管理员账号登录（平台首个注册的账号自动成为管理员）。
          </p>
          <Link to="/" className="inline-block mt-6 btn-secondary px-5 py-2.5 rounded-xl font-bold text-sm">
            回游戏列表
          </Link>
        </main>
      </Layout>
    )
  }

  const pending = entries.filter((e) => e.status === 'pending')
  const decided = entries.filter((e) => e.status !== 'pending')

  return (
    <Layout>
      <Header title="🛡️ 审核台" showBack />

      <main className="max-w-4xl mx-auto px-6 pb-16">
        <div className="pt-7 pb-6">
          <h1 className="text-2xl font-extrabold text-gray-800">待审队列</h1>
          <p className="text-gray-500 text-sm mt-1.5">
            所有外部游戏登记都要经这里放行 —— 大厅会把游戏地址嵌进 iframe 展示给所有访客，
            没有审核就等于没有内容准入门槛。
          </p>
        </div>

        {error && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-100 rounded-lg px-4 py-3 mb-6">{error}</p>
        )}

        {loading ? (
          <p className="text-gray-400 py-10 text-center">加载中…</p>
        ) : pending.length === 0 ? (
          <div className="glass-card rounded-3xl px-10 py-12 text-center">
            <p className="text-5xl mb-4">✅</p>
            <p className="text-lg font-bold text-gray-700">没有待审的游戏</p>
            <p className="text-gray-400 text-sm mt-1.5">玩家提交的游戏会出现在这里等待放行。</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pending.map((g) => (
              <div key={g.id} className="glass-card rounded-3xl p-5">
                <div className="flex items-start gap-4">
                  <div
                    className="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl flex-shrink-0"
                    style={artStyle(g)}
                  >
                    {g.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-gray-800">{g.name}</p>
                      <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-500 text-xs font-mono">
                        {g.id}
                      </span>
                      {STATUS_META[g.status ?? 'pending'] && (
                        <span
                          className={`px-2 py-0.5 rounded-md border text-xs font-bold ${
                            STATUS_META[g.status ?? 'pending'].cls
                          }`}
                        >
                          {STATUS_META[g.status ?? 'pending'].label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-1">{g.description || '（无简介）'}</p>
                    <p className="text-xs text-gray-400 font-mono mt-1 break-all">🔗 {g.url}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      提交者：{g.owner_name ?? '匿名'} · 分类：{g.cats?.join('、') || '无'}
                    </p>
                  </div>
                </div>

                <div className="flex gap-3 mt-4 items-center flex-wrap">
                  <input
                    value={note[g.id] ?? ''}
                    onChange={(e) => setNote((n) => ({ ...n, [g.id]: e.target.value }))}
                    placeholder="驳回原因（可选，通过时忽略）"
                    className="input-field flex-1 min-w-48 px-3.5 py-2 rounded-xl text-sm"
                  />
                  <button
                    onClick={() => review(g.id, true)}
                    className="btn-primary px-5 py-2 rounded-xl text-white font-bold text-sm"
                  >
                    通过上架
                  </button>
                  <button
                    onClick={() => review(g.id, false)}
                    className="px-5 py-2 rounded-xl font-bold text-sm bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 transition-colors"
                  >
                    驳回
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 已处理记录 */}
        {decided.length > 0 && (
          <section className="mt-12">
            <h2 className="text-lg font-bold text-gray-700 mb-3 flex items-center gap-2">
              <div className="section-line" /> 已处理（{decided.length}）
            </h2>
            <div className="space-y-2">
              {decided.map((g) => (
                <div key={g.id} className="glass-card rounded-2xl px-5 py-3 flex items-center gap-3">
                  <span className="text-xl">{g.icon}</span>
                  <span className="text-sm font-bold text-gray-700">{g.name}</span>
                  <span className="font-mono text-xs text-gray-400">{g.id}</span>
                  {g.reviewNote && <span className="text-xs text-gray-400">· {g.reviewNote}</span>}
                  <span
                    className={`ml-auto px-2 py-0.5 rounded-md border text-xs font-bold ${
                      STATUS_META[g.status ?? 'approved'].cls
                    }`}
                  >
                    {STATUS_META[g.status ?? 'approved'].label}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </Layout>
  )
}
