/**
 * 开发者中心（/developer）—— 开发者工作台（全宽）。
 * 集成：开发者 Key 生成/轮换 · 部署时 CLI 注册 · 在线登记表单（提交审核） · 我的提交状态。
 * 登录用户可用；Key 明文仅在生成时展示一次（平台只存 sha256）。
 */
import { useEffect, useState } from 'react'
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
}

export default function Developer() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const reload = useCatalog((s) => s.reload)
  const [masked, setMasked] = useState<string | null>(null)
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const [keyBusy, setKeyBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  // 登记表单
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [url, setUrl] = useState('')
  const [icon, setIcon] = useState('🎮')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [mode, setMode] = useState<'solo' | 'multi'>('solo')
  const [maxPlayers, setMaxPlayers] = useState(2)
  const [cats, setCats] = useState<string[]>([])
  const [palette, setPalette] = useState(0)
  const [formError, setFormError] = useState<string | null>(null)
  const [formBusy, setFormBusy] = useState(false)
  const [formStatus, setFormStatus] = useState<{ status: string; message: string } | null>(null)

  // 我的提交
  const [mine, setMine] = useState<MineGame[]>([])

  const loadMine = async () => {
    if (!token) return
    try {
      const d = await fetch('/api/mine/games', { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json())
      setMine(d.games ?? [])
    } catch {
      /* 忽略 */
    }
  }

  useEffect(() => {
    if (!token) return
    fetch('/api/dev/key', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setMasked(d.key ?? null))
      .catch(() => {})
    loadMine()
  }, [token])

  if (!user) {
    return (
      <Layout>
        <Header title="开发者中心" showBack />
        <main className="p-16 text-center">
          <p className="text-6xl mb-5">🔑</p>
          <p className="text-xl font-extrabold text-gray-800">开发者中心需要登录</p>
          <p className="text-gray-500 text-sm mt-2 font-medium">
            账号即开发者身份——登录后在 Header 点击「开发者中心」生成你的 Key。
          </p>
        </main>
      </Layout>
    )
  }

  const rotate = async () => {
    setKeyBusy(true)
    try {
      const d = await fetch('/api/dev/key', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token ?? ''}` },
      }).then((r) => r.json())
      if (d.ok) {
        setFreshKey(d.key)
        setMasked('dk_…（新 Key 已签发，重新进入本页可见掩码）')
      }
    } finally {
      setKeyBusy(false)
    }
  }

  const submitGame = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    setFormBusy(true)
    try {
      const r = await fetch('/api/games/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` },
        body: JSON.stringify({
          id: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          icon: icon.trim() || '🎮',
          color1: PALETTE[palette][1],
          color2: PALETTE[palette][2],
          cats,
          mode,
          maxPlayers: mode === 'multi' ? maxPlayers : 1,
          instructions: instructions.split('\n').map((l) => l.trim()).filter(Boolean),
          url: url.trim(),
        }),
      })
      const d = await r.json()
      if (!r.ok || d.ok === false) throw new Error(d.error ?? '提交失败')
      setFormStatus({ status: d.status, message: d.message ?? '' })
      setName(''); setSlug(''); setUrl(''); setDescription(''); setInstructions('')
      setCats([]); setPalette(0)
      await loadMine()
      await reload()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '提交失败')
    } finally {
      setFormBusy(false)
    }
  }

  const cli = `node register.mjs ./game.meta.json \\\n  --lobby ${typeof location !== 'undefined' ? location.origin : ''} \\\n  --key ${freshKey ?? 'dk_xxx'}`

  return (
    <Layout>
      <Header title="🔑 开发者中心" showBack />

      <main className="w-full px-6 lg:px-10 pb-16">
        <div className="pt-8 pb-6">
          <h1 className="text-2xl font-extrabold">开发者中心</h1>
          <p className="text-gray-600 text-sm mt-1.5 leading-relaxed font-medium">
            开发者 Key 用于部署时注册游戏（CLI / 程序化提交）——它是游戏归属的凭据。
            平台只存散列，Key 丢失只能轮换重签。登记提交会进入审核队列，通过后上架。
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* 登记表单（占 2 列） */}
          <section className="xl:col-span-2 glass-card rounded-3xl p-6">
            <h2 className="font-extrabold text-gray-900 mb-1 flex items-center gap-2">
              <div className="section-line" /> 登记新游戏
            </h2>
            <p className="text-xs text-gray-500 mb-5 font-medium">
              提交后进入审核队列，管理员放行即上架。管理员本人提交即时上架。
            </p>

            {formStatus && (
              <p className="mb-4 px-4 py-2.5 rounded-xl border-2 border-[var(--ink)] bg-[#bbf7d0] text-[#14532d] text-sm font-bold shadow-[2px_2px_0_var(--ink)]">
                {formStatus.status === 'approved' ? '🎉 ' : '⏳ '}
                {formStatus.message}
              </p>
            )}

            <form onSubmit={submitGame} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    游戏 ID *（小写字母/数字/连字符）
                  </label>
                  <input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    placeholder="例如：match-3-adventure"
                    className="input-field w-full px-4 py-2.5 rounded-xl text-sm font-mono"
                    required
                  />
                </div>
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
                className="input-field w-full px-4 py-2.5 text-sm text-center"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">游戏模式（能力声明，决定大厅是否提供联机房间）</label>
              <div className="flex gap-2">
                {([
                  { v: 'solo', label: '🎮 单机' },
                  { v: 'multi', label: '👥 多人联机' },
                ] as const).map((m) => (
                  <button
                    key={m.v}
                    type="button"
                    onClick={() => setMode(m.v)}
                    className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-extrabold transition-all ${
                      mode === m.v
                        ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
                        : 'bg-white text-gray-500 border-2 border-[var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {mode === 'multi' && (
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">最大人数（含房主）</label>
                <select
                  value={maxPlayers}
                  onChange={(e) => setMaxPlayers(Number(e.target.value))}
                  className="input-field w-full px-3 py-2.5 rounded-xl text-sm"
                >
                  {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n} 人
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 flex items-end">
                <p className="text-xs text-gray-400 font-medium">
                  房间容量按此钳制——超过上限的加入请求会被服务端拒绝。
                </p>
              </div>
            </div>
          )}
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
                      onClick={() =>
                        setCats((prev) =>
                          prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c].slice(0, 4),
                        )
                      }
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

              {formError && (
                <p className="text-[var(--bad)] text-sm font-bold bg-[#fee2e2] border-2 border-[var(--ink)] rounded-xl px-3 py-2 shadow-[2px_2px_0_var(--ink)]">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={formBusy}
                className="btn-primary w-full py-3.5 rounded-2xl text-base disabled:opacity-60"
              >
                {formBusy ? '提交中…' : '提交审核'}
              </button>
            </form>
          </section>

          {/* 右列：Key + 我的提交 */}
          <aside className="space-y-6">
            <div className="glass-card rounded-3xl p-6">
              <div className="flex items-center justify-between mb-3">
                <p className="font-extrabold text-gray-900">我的开发者 Key</p>
                {masked && <span className="text-xs text-gray-400 font-mono">{masked}</span>}
              </div>

              {freshKey && (
                <div className="mb-4">
                  <p className="text-xs font-extrabold text-[var(--bad)] mb-1.5">
                    ⚠️ 新 Key 仅显示这一次，请立即复制保存（旧 Key 已作废）：
                  </p>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={freshKey}
                      className="input-field flex-1 px-3 py-2 text-xs font-mono"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(freshKey)
                        setCopied(true)
                        setTimeout(() => setCopied(false), 1500)
                      }}
                      className="btn-secondary px-4 text-sm"
                    >
                      {copied ? '✓' : '复制'}
                    </button>
                  </div>
                </div>
              )}

              <button
                onClick={rotate}
                disabled={keyBusy}
                className="btn-primary px-5 py-2.5 text-sm disabled:opacity-60"
              >
                {keyBusy ? '签发中…' : masked ? '轮换 Key（旧 Key 作废）' : '生成开发者 Key'}
              </button>
              <p className="text-xs text-gray-400 mt-3 font-medium">
                轮换后旧 Key 立即作废——用旧 Key 的部署脚本需要更新 Key。
              </p>
            </div>

            <div className="glass-card rounded-3xl p-6">
              <p className="font-extrabold text-gray-900 mb-3">我的提交（{mine.length}）</p>
              {mine.length === 0 ? (
                <p className="text-gray-500 text-xs font-medium">还没有提交记录。</p>
              ) : (
                <div className="space-y-2.5">
                  {mine.map((g) => (
                    <div key={g.id} className="flex items-center gap-2.5 border-2 border-[var(--ink)] rounded-xl px-3.5 py-2 bg-white shadow-[2px_2px_0_var(--ink)]">
                      <span className="text-lg">{g.icon}</span>
                      <span className="text-xs font-extrabold text-gray-700 flex-1 truncate">{g.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-lg border-2 border-[var(--ink)] text-[11px] font-extrabold ${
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

            <div className="glass-card rounded-3xl p-6">
              <p className="font-extrabold text-gray-900 mb-3">部署时注册（CLI 用法）</p>
              <div className="flex gap-3 mb-4">
                <a href="/register.mjs" download className="btn-secondary px-4 py-2 rounded-xl text-xs">
                  ⬇ register.mjs
                </a>
                <a href="/game.meta.example.json" download className="btn-secondary px-4 py-2 rounded-xl text-xs font-bold">
                  ⬇ meta 示例
                </a>
              </div>
              <pre className="border-2 border-[var(--ink)] rounded-xl p-4 text-xs font-mono overflow-x-auto leading-relaxed bg-[var(--ink)] text-[#d8f999]">
{cli}
              </pre>
              <p className="text-xs text-gray-400 mt-3 font-medium">
                也可挂进 npm 生命周期：<code className="bg-gray-100 px-1 rounded">"postbuild": "node register.mjs ./game.meta.json --lobby … --key dk_…"</code>
              </p>
            </div>
          </aside>
        </div>

        <footer className="mt-14 text-center text-gray-500 text-sm font-semibold">
          <p>MyGames · AI 游戏平台</p>
        </footer>
      </main>
    </Layout>
  )
}
