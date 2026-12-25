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
  pending: { label: '⏳ 待审核', cls: 'bg-[var(--brand-2)] text-white' },
  approved: { label: '✅ 已上架', cls: 'bg-[#bbf7d0] text-[#14532d]' },
  rejected: { label: '❌ 已驳回', cls: 'bg-[#fecaca] text-[#7f1d1d]' },
  offline: { label: '⛔ 已下架', cls: 'bg-[#e5e7eb] text-[#374151]' },
}

type ReviewAction = 'approve' | 'reject' | 'offline' | 'restore'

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

  const review = async (id: string, action: ReviewAction) => {
    if (!token) return
    await fetch(`/api/admin/games/${id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, note: note[id] ?? '' }),
    })
    load()
  }

  if (!user?.is_admin) {
    return (
      <Layout>
        <Header title="审核台" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-5">🔒</p>
          <p className="text-xl font-extrabold text-gray-800">需要管理员权限</p>
          <p className="text-gray-500 text-sm mt-2 font-medium">
            请用管理员账号登录（平台首个注册的账号自动成为管理员）。
          </p>
          <Link to="/" className="inline-block mt-6 btn-secondary px-5 py-2.5 text-sm">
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
        <div className="pt-8 pb-6">
          <h1 className="text-2xl font-extrabold">待审队列</h1>
          <p className="text-gray-500 text-sm mt-1.5 font-medium leading-relaxed">
            所有外部游戏登记都要经这里放行 —— 大厅会把游戏地址嵌进 iframe 展示给所有访客，
            没有审核就等于没有内容准入门槛。
          </p>
        </div>

        {error && (
          <p className="text-[var(--bad)] text-sm font-bold bg-[#fee2e2] border-2 border-[var(--ink)] rounded-xl px-4 py-3 mb-6 shadow-[3px_3px_0_var(--ink)]">
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-gray-500 py-10 text-center font-bold">加载中…</p>
        ) : pending.length === 0 ? (
          <div className="glass-card rounded-3xl px-10 py-14 text-center">
            <div className="relative w-24 h-24 mx-auto mb-5">
              <div className="absolute inset-0 rounded-2xl border-2 border-[var(--ink)] bg-[#bbf7d0] shadow-[4px_4px_0_var(--ink)] rotate-6" />
              <div className="absolute inset-0 rounded-2xl border-2 border-[var(--ink)] bg-white flex items-center justify-center text-5xl -rotate-3">
                ✅
              </div>
              <span className="absolute -right-3 -top-2 text-2xl float-art">✨</span>
            </div>
            <p className="text-lg font-extrabold text-gray-800">没有待审的游戏</p>
            <p className="text-gray-500 text-sm mt-1.5 font-medium">玩家提交的游戏会出现在这里等待放行。</p>
          </div>
        ) : (
          <div className="space-y-5">
            {pending.map((g) => (
              <div key={g.id} className="glass-card rounded-3xl p-5">
                <div className="flex items-start gap-4">
                  <div
                    className="w-14 h-14 rounded-xl border-2 border-[var(--ink)] flex items-center justify-center text-3xl flex-shrink-0 shadow-[3px_3px_0_var(--ink)]"
                    style={artStyle(g)}
                  >
                    {g.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-extrabold text-gray-900">{g.name}</p>
                      <span className="px-2 py-0.5 rounded-md bg-gray-100 border border-gray-300 text-gray-500 text-xs font-mono">
                        {g.id}
                      </span>
                      {STATUS_META[g.status ?? 'pending'] && (
                        <span
                          className={`px-2 py-0.5 rounded-md border-2 border-[var(--ink)] text-xs font-extrabold ${
                            STATUS_META[g.status ?? 'pending'].cls
                          }`}
                        >
                          {STATUS_META[g.status ?? 'pending'].label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 mt-1 font-medium">{g.description || '（无简介）'}</p>
                    <p className="text-xs text-gray-400 font-mono mt-1 break-all">🔗 {g.url}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      提交者：<b>{g.owner_name ?? '匿名'}</b> · 分类：{g.cats?.join('、') || '无'}
                    </p>
                  </div>
                </div>

                <div className="flex gap-3 mt-4 items-center flex-wrap">
                  <input
                    value={note[g.id] ?? ''}
                    onChange={(e) => setNote((n) => ({ ...n, [g.id]: e.target.value }))}
                    placeholder="驳回原因（可选，通过时忽略）"
                    className="input-field flex-1 min-w-48 px-3.5 py-2 text-sm"
                  />
                  <button onClick={() => review(g.id, 'approve')} className="btn-primary px-5 py-2 text-sm">
                    通过上架
                  </button>
                  <button
                    onClick={() => review(g.id, 'reject')}
                    className="px-5 py-2 rounded-xl font-bold text-sm bg-[#fecaca] text-[#7f1d1d] border-2 border-[var(--ink)] shadow-[3px_3px_0_var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px] transition-all"
                  >
                    驳回
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 已处理记录（可下架 / 重新上架） */}
        {decided.length > 0 && (
          <section className="mt-12">
            <h2 className="text-lg font-extrabold mb-4 flex items-center gap-2">
              <div className="section-line" /> 已上架 / 已处理（{decided.length}）
            </h2>
            <div className="space-y-3">
              {decided.map((g) => (
                <div key={g.id} className="glass-card rounded-2xl px-5 py-3.5 flex items-center gap-3 flex-wrap">
                  <div
                    className="w-10 h-10 rounded-lg border-2 border-[var(--ink)] flex items-center justify-center text-xl flex-shrink-0"
                    style={artStyle(g)}
                  >
                    {g.icon}
                  </div>
                  <span className="text-sm font-extrabold text-gray-800">{g.name}</span>
                  <span className="font-mono text-xs text-gray-400">{g.id}</span>
                  {g.reviewNote && <span className="text-xs text-[var(--bad)] font-bold">· {g.reviewNote}</span>}
                  <span
                    className={`ml-auto px-2.5 py-1 rounded-lg border-2 border-[var(--ink)] text-xs font-extrabold ${
                      STATUS_META[g.status ?? 'approved'].cls
                    }`}
                  >
                    {STATUS_META[g.status ?? 'approved'].label}
                  </span>
                  {g.status === 'approved' && (
                    <button
                      onClick={() => review(g.id, 'offline')}
                      title="下架：不再出现在游戏墙与大厅"
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-[#e5e7eb] text-[#374151] border-2 border-[var(--ink)] hover:bg-[#fecaca] hover:text-[#7f1d1d] transition-all"
                    >
                      ⛔ 下架
                    </button>
                  )}
                  {g.status === 'offline' && (
                    <button
                      onClick={() => review(g.id, 'restore')}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-[#bbf7d0] text-[#14532d] border-2 border-[var(--ink)] hover:translate-y-[-1px] transition-all"
                    >
                      ↩ 重新上架
                    </button>
                  )}
                  {g.status === 'rejected' && (
                    <button
                      onClick={() => review(g.id, 'approve')}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-[#bbf7d0] text-[#14532d] border-2 border-[var(--ink)] hover:translate-y-[-1px] transition-all"
                    >
                      ↩ 恢复上架
                    </button>
                  )}
                  {g.status !== 'pending' && (
                    <button
                      onClick={async () => {
                        if (!token) return
                        if (!confirm(`彻底删除「${g.name}」？该操作不可撤销（有成绩记录的作品会被拒绝删除）。`)) return
                        const r = await fetch(`/api/admin/games/${g.id}/delete`, {
                          method: 'POST',
                          headers: { Authorization: `Bearer ${token}` },
                        })
                        const d = await r.json()
                        setError(d.ok === false ? d.error : null)
                        load()
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-white text-gray-400 border-2 border-[var(--ink)] hover:text-[var(--bad)] hover:bg-[#fee2e2] transition-all"
                    >
                      🗑 彻底删除
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 平台风险与加固（管理员视角；不面向普通开发者） */}
        <section className="mt-12">
          <h2 className="text-lg font-extrabold mb-4 flex items-center gap-2">
            <div className="section-line" /> 平台风险与加固
          </h2>
          <div className="glass-card rounded-3xl p-6 border-l-4 border-l-[var(--bad)]">
            <p className="font-extrabold text-gray-900 mb-3 flex items-center gap-2">
              <span>🛡️</span> WS 准入类加固缺省关闭；卫生类加固缺省已开
            </p>
            <p className="text-sm text-gray-700 leading-relaxed font-medium">
              大厅的 <code className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-xs">/ws</code>{' '}
              目前仍默认对任何来源开放连接。加固能力已实现并开关化，
              缺省分两类——<strong>准入类（关）</strong>开启会改变"谁能连上大厅"，
              属策略变更；<strong>卫生类（开）</strong>修的是缺陷，只收敛垃圾数据。
            </p>
            <div className="mt-3 px-4 py-3 rounded-2xl border-2 border-[var(--ink)] bg-[var(--paper)]">
              <p className="text-xs font-extrabold text-gray-700 mb-2">准入类开关（缺省关闭，后端 .env）</p>
              <ul className="text-xs text-gray-600 font-medium space-y-1 list-disc list-inside">
                <li>
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_REQUIRE_ORIGIN=1</code>{' '}
                  —— Origin 白名单：只放行同源 + 已登记作品的 origin +{' '}
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_ALLOWED_ORIGINS</code>。
                  挡掉「别人的网站在你页面里偷偷连你 WS」
                </li>
                <li>
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_REQUIRE_AUTH=1</code>{' '}
                  —— 握手必须带有效会话令牌。挡直连攻击者；代价是游客无法联机，
                  且<strong>必须在 access log 里脱敏 ?token=</strong>
                </li>
                <li>
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_MAX_CONNS_PER_IP</code> /{' '}
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_MAX_ROOMS_PER_IP</code>{' '}
                  —— 每 IP 的并发连接数 / 同时房间数上限
                </li>
              </ul>
              <p className="text-xs font-extrabold text-gray-700 mb-2 mt-3">卫生类开关（缺省已开）</p>
              <ul className="text-xs text-gray-600 font-medium space-y-1 list-disc list-inside">
                <li>
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_REQUIRE_REGISTERED_GAME=1</code>{' '}
                  —— 只允许「已登记且支持联机」的作品开房（堵垃圾房间）
                </li>
                <li>
                  <code className="bg-gray-100 px-1 rounded font-mono">WS_ROOM_TTL_SECONDS=1800</code>{' '}
                  —— 无活动房间自动回收（客户端会收到 room_expired 并回大厅）
                </li>
              </ul>
            </div>
            <ul className="mt-3 space-y-2 text-sm text-gray-700 font-medium">
              <li className="flex gap-2">
                <span className="text-[var(--bad)] font-extrabold flex-shrink-0">①</span>
                <span>
                  未开 Origin 校验时，任何站点都能连上大厅 WS、自建房间，把大厅当成
                  <strong>匿名公共中继</strong>；
                </span>
              </li>
              <li className="flex gap-2">
                <span className="text-[var(--bad)] font-extrabold flex-shrink-0">②</span>
                <span>
                  任何第三方页面都能用 iframe 嵌入已上架的游戏，借它（和它暴露的大厅地址）建立这些连接
                  —— 「公网穿透」式的搭便车；
                </span>
              </li>
              <li className="flex gap-2">
                <span className="text-[var(--bad)] font-extrabold flex-shrink-0">③</span>
                <span>
                  大厅一旦承载比赛 / 官方活动这类高价值场景，开放中继不可接受。
                </span>
              </li>
            </ul>
            <p className="mt-4 text-xs text-gray-500 font-medium leading-relaxed">
              当前对外分发策略：<strong>只给开发者 lobby-embed.js</strong>（连接与房间均由大厅持有，
              游戏不暴露大厅地址、也无法自行开房）；独立的 <code className="bg-gray-100 px-1 rounded font-mono">lobby.js</code>{' '}
              仅供自建/自部署场景，需先完成上述加固或使用私有网关。详见 ARCHITECTURE「现状盘点」。
            </p>
          </div>
        </section>
      </main>
    </Layout>
  )
}
