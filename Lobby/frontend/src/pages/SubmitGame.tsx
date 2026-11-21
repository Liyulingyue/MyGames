/**
 * 游戏登记页（/submit-game）—— 单机游戏自助上架。
 * 填一张表 → 待审 → 管理员放行。登记需要登录（账号即开发者身份）。
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useCatalog } from '../games/catalog'
import { useAuthStore } from '../store/authStore'

const PALETTE: [string, string, string][] = [
  ['🔵 蓝', '#38bdf8', '#2563eb'],
  ['🟢 绿', '#34d399', '#059669'],
  ['🟠 橙', '#fbbf24', '#ea580c'],
  ['🔴 红', '#f87171', '#dc2626'],
  ['🟣 紫', '#a78bfa', '#7c3aed'],
  ['🩵 青', '#2dd4bf', '#0891b2'],
]

export default function SubmitGame() {
  const reload = useCatalog((s) => s.reload)
  const navigate = useNavigate()
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)

  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [url, setUrl] = useState('')
  const [icon, setIcon] = useState('🎮')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [players, setPlayers] = useState('1')
  const [cats, setCats] = useState<string[]>([])
  const [palette, setPalette] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [mine, setMine] = useState<
    { id: string; name: string; icon: string; status: string; reviewNote?: string }[]
  >([])

  useEffect(() => {
    if (!token) {
      setMine([])
      return
    }
    fetch('/api/mine/games', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setMine(d.games ?? []))
      .catch(() => {})
  }, [token])

  const toggleCat = (c: string) =>
    setCats((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c].slice(0, 4)))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const r = await fetch('/api/games/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          id: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          icon: icon.trim() || '🎮',
          players: players.trim() || '1',
          color1: PALETTE[palette][1],
          color2: PALETTE[palette][2],
          cats,
          instructions: instructions.split('\n').map((l) => l.trim()).filter(Boolean),
          url: url.trim(),
        }),
      })
      const d = await r.json()
      if (!r.ok || d.ok === false) throw new Error(d.error ?? '提交失败')
      await reload()
      // 成功 → 路由跳转到用户中心查看审核状态（页面级导航走路由，不走内部状态页）
      navigate('/account')
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败')
    } finally {
      setBusy(false)
    }
  }

  if (!user) {
    return (
      <Layout>
        <Header title="📝 登记你的游戏" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-5">🔑</p>
          <p className="text-xl font-extrabold text-gray-800">登记需要先登录</p>
          <p className="text-gray-500 text-sm mt-2 max-w-md mx-auto leading-relaxed font-medium">
            账号即开发者身份——登录后可在开发者中心生成 Key，
            用 CLI 部署注册，或直接在此表单登记（匿名提交已停用）。
          </p>
          <Link to="/" className="inline-block mt-6 btn-secondary px-5 py-2.5 text-sm">
            回游戏列表登录
          </Link>
        </main>
      </Layout>
    )
  }


  return (
    <Layout>
      <Header title="📝 登记你的游戏" showBack />

      <main className="max-w-2xl mx-auto px-6 pb-16">
        <p className="text-gray-600 text-sm mt-6 mb-6 leading-relaxed font-medium">
          单机游戏零代码上架：填好信息，大厅立刻展示给你的玩家。
          联机对战与成绩上报是选做的高级包（见大厅 README 的接入指南）。
        </p>

        <form onSubmit={submit} className="glass-card rounded-3xl p-8 space-y-5">
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">游戏名称 *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：消消乐大冒险"
              className="input-field w-full px-4 py-2.5 text-sm"
              required
            />
          </div>
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">
              游戏 ID *（小写字母/数字/连字符，用于链接）
            </label>
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              placeholder="例如：match-3-adventure"
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm font-mono"
              required
            />
          </div>
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">
              游戏地址 *（你的游戏站点，大厅将以 iframe 打开）
            </label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="例如：http://localhost:3000/play"
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm font-mono"
              required
            />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">图标（emoji）</label>
              <input
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                className="input-field w-full px-4 py-2.5 rounded-xl text-sm text-center"
              />
            </div>
            <div>
              <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">人数</label>
              <input
                value={players}
                onChange={(e) => setPlayers(e.target.value)}
                placeholder="1"
                className="input-field w-full px-4 py-2.5 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">配色</label>
              <select
                value={palette}
                onChange={(e) => setPalette(Number(e.target.value))}
                className="input-field w-full px-3 py-2.5 rounded-xl text-sm"
              >
                {PALETTE.map(([label], i) => (
                  <option key={i} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">简介</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="一两句话介绍你的游戏"
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm h-20 resize-none"
            />
          </div>
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">玩法说明（每行一条，可选）</label>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={'操作方式\n得分规则\n……'}
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm h-24 resize-none"
            />
          </div>
          <div>
            <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">分类标签（最多 4 个）</label>
            <div className="flex gap-2 flex-wrap">
              {['单机', '多人', '体感', '休闲', '竞技', '外接'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleCat(c)}
                  className={`px-3.5 py-1.5 rounded-full text-sm font-extrabold transition-all ${
                    cats.includes(c)
                      ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
                      : 'bg-white text-gray-500 border-2 border-[var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px]'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p className="text-[var(--bad)] text-sm font-bold bg-[#fee2e2] border-2 border-[var(--ink)] rounded-xl px-3 py-2 shadow-[2px_2px_0_var(--ink)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-primary w-full py-3.5 rounded-2xl text-base disabled:opacity-60"
          >
            {busy ? '提交中…' : '登记上架'}
          </button>
        </form>

        {/* 我的提交 */}
        {token && mine.length > 0 && (
          <section className="mt-8">
            <h2 className="text-lg font-extrabold mb-3 flex items-center gap-2">
              <div className="section-line" /> 我的提交
            </h2>
            <div className="space-y-3">
              {mine.map((g) => (
                <div key={g.id} className="glass-card rounded-2xl px-5 py-3.5 flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-lg border-2 border-[var(--ink)] flex items-center justify-center text-xl flex-shrink-0"
                    style={{ background: 'var(--paper)' }}
                  >
                    {g.icon}
                  </div>
                  <span className="text-sm font-extrabold text-gray-800">{g.name}</span>
                  <span className="font-mono text-xs text-gray-400">{g.id}</span>
                  {g.reviewNote && <span className="text-xs text-[var(--bad)] font-bold">· {g.reviewNote}</span>}
                  <span
                    className={`ml-auto px-2.5 py-1 rounded-lg border-2 border-[var(--ink)] text-xs font-extrabold ${
                      g.status === 'approved'
                        ? 'bg-[#bbf7d0] text-[#14532d]'
                        : g.status === 'rejected'
                          ? 'bg-[#fecaca] text-[#7f1d1d]'
                          : 'bg-[#fef3c7] text-[#92400e]'
                    }`}
                  >
                    {g.status === 'approved' ? '✅ 已上架' : g.status === 'rejected' ? '❌ 已驳回' : '⏳ 待审核'}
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
