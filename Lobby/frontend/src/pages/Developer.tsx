/**
 * 开发者中心（/developer）—— 开发者工作台（全宽）。
 * 集成：开发者 Key 生成/轮换 · 部署时 CLI 注册 · 在线登记表单（提交审核） · 我的提交状态。
 * 登录用户可用；Key 明文仅在生成时展示一次（平台只存 sha256）。
 */
import { useEffect, useState } from 'react'
import { Header, Layout } from '../components'
import { useCatalog } from '../games/catalog'
import { useAuthStore } from '../store/authStore'
import MyWorkCard from './games/MyWorkCard'
import { parseMetaJson, metaTemplate } from './metaJson'

/**
 * 零安装快速接入面板的可见开关。
 * 零依赖 SDK（lobby.js / lobby-embed.js）已是唯一协议实现并经 E2E 验证，
 * 面板默认露出——开发者在这里选路线、复制片段、拿元数据 JSON。
 * 默认路线：被大厅嵌入（lobby-embed.js），连接与房间由大厅持有。
 */
const SHOW_QUICK_ACCESS = true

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

export default function Developer() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const reload = useCatalog((s) => s.reload)
  const [masked, setMasked] = useState<string | null>(null)
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const [keyBusy, setKeyBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  // 注意：所有 useState 必须排在下面的 `if (!user) return` 之前（Hooks 规则）
  const [quickCopied, setQuickCopied] = useState<'meta' | 'snippet' | null>(null)
  /** 接入路线：true = 被大厅嵌入（lobby-embed.js，推荐）/ false = 独立站点（lobby.js） */
  const [embedRoute, setEmbedRoute] = useState(true)

  // 登记表单
  const [jsonOpen, setJsonOpen] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const [jsonMsg, setJsonMsg] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [url, setUrl] = useState('')
  const [icon, setIcon] = useState('🎮')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [playerCounts, setPlayerCounts] = useState<number[]>([1])
  /** 平台托管成绩开关（关闭则该作品不接收任何成绩写入——保护大厅） */
  const [allowScores, setAllowScores] = useState(false)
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
          playerCounts,
          allowScores,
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

  /** 粘贴 JSON → 解析 → 填入表单（填完仍可改，再提交审核） */
  const applyJson = () => {
    const { meta, error } = parseMetaJson(jsonText)
    if (error) {
      setJsonMsg(error)
      return
    }
    if (meta.id) setSlug(meta.id.toLowerCase())
    if (meta.name) setName(meta.name)
    if (meta.url) setUrl(meta.url)
    if (meta.icon) setIcon(meta.icon)
    if (meta.description) setDescription(meta.description)
    if (meta.cats) setCats(meta.cats)
    if (meta.instructions) setInstructions(meta.instructions.join('\n'))
    if (meta.playerCounts) setPlayerCounts(meta.playerCounts)
    if (meta.allowScores !== undefined) setAllowScores(meta.allowScores)
    setJsonMsg('✓ 已填入表单——确认后点下方「提交审核」')
  }
  // —— 快速接入片段（零安装，可复制粘贴）——
  const origin = typeof location !== 'undefined' ? location.origin : ''
  const demoId = slug.trim() || 'my-game'
  const quickMeta = JSON.stringify(
    {
      id: demoId,
      name: name.trim() || '我的游戏',
      url: url.trim() || `${origin}/`,
      icon: icon.trim() || '🎮',
      description: description.trim(),
      cats: cats.length ? cats : ['外接'],
      playerCounts: playerCounts,
      allowScores: allowScores,
    },
    null,
    2
  )
  // 嵌入路线片段：被大厅 iframe 承载时用（大厅持有房间会话，游戏只管对局消息）
  const embedSnippet = `<!-- ① 引入大厅嵌入脚本（零依赖，单文件） -->
<script src="${origin}/lobby-embed.js"></script>

<!-- ② 接入大厅：身份 / 房间 / 对局消息 / 成绩 -->
<script>
  // 身份（大厅注入）
  LobbyEmbed.on('hello', function (p) { console.log('我是', p.name) })

  // 房间状态（大厅持有房间会话：准备/开局/可见性都由大厅管）
  LobbyEmbed.on('room', function (st) {
    console.log('房间', st.roomId, st.count, '人', st.isHost ? '(我是房主)' : '')
  })

  // 房主开局 → 开打
  LobbyEmbed.on('begin', function (e) { startMatch(e.isHost) })

  // 收：别人的输入（对端经大厅中继）
  LobbyEmbed.on('action', function (e) { console.log('来自', e.from, '的输入', e.payload) })

  // 收：主机快照
  LobbyEmbed.on('state', function (e) { console.log('主机快照', e.payload) })

  // 发：你的输入（→ 大厅 → 房内其他人）
  LobbyEmbed.sendAction({ move: 'left' })

  // 发：快照（仅主机）
  // LobbyEmbed.sendState({ tick: 42 })

  // 一局结束：上报成绩（玩家开关默认关）
  // LobbyEmbed.reportScore(finalScore)
</script>`

  const quickSnippet = `<!-- ① 引入大厅 SDK（零依赖，单文件） -->
<script src="${origin}/lobby.js"></script>

<!-- ② 接入大厅：拿身份 / 进房 / 收发消息 / 报成绩 -->
<script>
  const lobby = new Lobby.Game({
    gameId: '${demoId}',
    playerName: 'Alice',          // 省略则取 URL ?player=
    lobbyUrl: '${origin}',        // 跨源部署时必填；同源可省略
    devKey: '${freshKey ?? 'dk_xxx'}',   // 用于登记归属
  })

  // 进房（大厅按作品分配房间）
  lobby.joinGame({ maxPlayers: 2 })

  // 收：别人的输入（你是主机时用它驱动全场）
  lobby.on('peer_action', ({ from, payload }) => {
    console.log('来自', from, '的输入', payload)
  })

  // 收：主机快照
  lobby.on('game_state', ({ from, payload }) => {
    console.log('主机', from, '的快照', payload)
  })

  // 发：你的输入（→ 房内其他人）
  lobby.sendAction({ move: 'left', power: 0.7 })

  // 发：快照（仅主机）
  // lobby.sendState({ tick: 42, ball: { x: 1, y: 2 } })

  // 一局结束：上报成绩（玩家开关默认关，需用户同意）
  // lobby.reportScore(finalScore)
</script>`

  const copyText = async (text: string, which: 'meta' | 'snippet') => {
    try {
      await navigator.clipboard.writeText(text)
      setQuickCopied(which)
      setTimeout(() => setQuickCopied(null), 1500)
    } catch {
      // 剪贴板不可用（非安全上下文）时退化：选中文本由用户手动复制
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
        setQuickCopied(which)
        setTimeout(() => setQuickCopied(null), 1500)
      } catch {
        /* ignore */
      }
      document.body.removeChild(ta)
    }
  }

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

            {/* 粘贴 JSON 导入（LLM 生成的 meta.json 直接粘进来） */}
            <div className="mb-5 rounded-2xl border-2 border-[var(--ink)] bg-[var(--paper)]/60">
              <button
                type="button"
                onClick={() => setJsonOpen((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-3 text-left"
              >
                <span className="text-sm font-extrabold text-gray-800">
                  📋 粘贴 JSON 导入
                  <span className="ml-2 text-[11px] font-bold text-gray-500">
                    （有 game.meta.json？或让大模型生成一份，粘进来自动填表）
                  </span>
                </span>
                <span className="text-xs font-extrabold text-gray-500">
                  {jsonOpen ? '收起 ▲' : '展开 ▼'}
                </span>
              </button>
              {jsonOpen && (
                <div className="px-4 pb-4">
                  <textarea
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    placeholder={'{\n  "id": "my-game",\n  "name": "我的游戏",\n  "url": "https://example.com/game",\n  "icon": "🎮",\n  "description": "一句话介绍",\n  "cats": ["外接"],\n  "playerCounts": [1, 2]\n}'}
                    rows={7}
                    className="w-full px-3 py-2.5 rounded-xl border-2 border-[var(--ink)] bg-white text-xs font-mono leading-relaxed resize-y"
                  />
                  <div className="flex gap-2 mt-2 flex-wrap items-center">
                    <button
                      type="button"
                      onClick={applyJson}
                      className="btn-primary px-4 py-2 rounded-xl text-xs font-extrabold"
                    >
                      ⤵ 解析并填入表单
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setJsonText(metaTemplate())
                        setJsonMsg(null)
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-extrabold border-2 border-[var(--ink)] bg-white"
                    >
                      填入模板
                    </button>
                    {jsonMsg && (
                      <span
                        className={`text-xs font-bold ${jsonMsg.startsWith('✓') ? 'text-[#16a34a]' : 'text-[var(--bad)]'}`}
                      >
                        {jsonMsg}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-2 font-medium leading-relaxed">
                    解析只是<strong>帮你填表</strong>，填完仍可修改，确认无误再提交审核——
                    JSON 导入是加速器，不是绕过审核的后门。
                  </p>
                </div>
              )}
            </div>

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
              <label className="text-xs font-extrabold text-gray-500 mb-1.5 block">
                支持人数（气泡多选；含 ≥2 自动视为多人联机，仅选 1 为单机）
              </label>
              <div className="flex gap-2 flex-wrap">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      setPlayerCounts((prev) => {
                        const has = prev.includes(n)
                        const next = has ? prev.filter((x) => x !== n) : [...prev, n].sort((a, b) => a - b)
                        return next.length === 0 ? [1] : next.slice(0, 8)
                      })
                    }
                    className={`w-11 h-11 rounded-xl border-2 text-sm font-extrabold transition-all ${
                      playerCounts.includes(n)
                        ? 'bg-[var(--ink)] text-white border-[var(--ink)] shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
                        : 'bg-white text-gray-500 border-[var(--ink)] hover:translate-y-[-1px]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-400 mt-2 font-medium">
                已选：{playerCounts.join('、')} ——{' '}
                {playerCounts.some((n) => n >= 2)
                  ? `多人联机 · 房间容量按最大 ${Math.max(...playerCounts)} 人钳制`
                  : '单机'}
              </p>
            </div>
          </div>
          <div>
            <label className="flex items-start gap-2.5 p-3 rounded-xl border-2 border-[var(--ink)] bg-white cursor-pointer">
              <input
                type="checkbox"
                checked={allowScores}
                onChange={(e) => setAllowScores(e.target.checked)}
                className="mt-0.5 scale-110"
              />
              <span>
                <span className="block text-xs font-extrabold text-gray-800">
                  启用平台托管成绩
                </span>
                <span className="block text-[11px] text-gray-500 font-medium mt-0.5 leading-relaxed">
                  开启后玩家可在游戏内自愿上报成绩（默认关闭）。大厅侧对同一玩家同一作品
                  只保留最好成绩并限流，避免成绩写入打爆大厅。
                </span>
              </span>
            </label>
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
              <p className="font-extrabold text-gray-900 mb-3">我的作品（{mine.length}）</p>
              {mine.length === 0 ? (
                <p className="text-gray-500 text-xs font-medium">还没有提交记录。</p>
              ) : (
                <div className="space-y-3">
                  {mine.map((g) => (
                    <MyWorkCard key={g.id} work={g} token={token ?? ''} onChanged={loadMine} />
                  ))}
                </div>
              )}
            </div>

            {/* 快速接入（零安装）面板：功能已就绪（lobby.js 零依赖 SDK），
                暂不在页面露出——等零安装接入成为主推路径时再启用。 */}
            {SHOW_QUICK_ACCESS && (
            <div className="glass-card rounded-3xl p-6">
              <p className="text-xs text-gray-500 font-medium mb-4 leading-relaxed">
                不想装 npm？把下面两段复制粘贴进你的游戏页面即可——
                一段是元数据 JSON，一段是接入代码。也可以把接入须知喂给大模型让它生成。
              </p>

              {/* ① 元数据 JSON */}
              <p className="text-xs font-extrabold text-gray-700 mb-1.5">① 作品元数据（game.meta.json）</p>
              <div className="relative">
                <pre className="border-2 border-[var(--ink)] rounded-xl p-3 pr-12 text-[11px] font-mono overflow-x-auto leading-relaxed bg-[var(--ink)] text-[#d8f999]">
{quickMeta}
                </pre>
                <button
                  onClick={() => copyText(quickMeta, 'meta')}
                  className="absolute top-2 right-2 px-2 py-1 rounded-lg text-[10px] font-extrabold border-2 border-[#d8f999] text-[#d8f999] hover:bg-[#d8f999] hover:text-[var(--ink)] transition-all"
                >
                  {quickCopied === 'meta' ? '✓ 已复制' : '复制'}
                </button>
              </div>

              {/* ② 接入代码片段：两条路线 */}
              <p className="text-xs font-extrabold text-gray-700 mb-1.5 mt-4">
                ② 接入代码（粘进 HTML 即可）——按你的部署方式二选一
              </p>
              <div className="flex gap-2 mb-2">
                {(
                  [
                    ['被大厅嵌入（大厅管房间）', 'embed', 'lobby-embed.js'],
                    ['独立站点（自己开大厅连接）', 'snippet', 'lobby.js'],
                  ] as const
                ).map(([label, kind, file]) => (
                  <button
                    key={kind}
                    onClick={() => setEmbedRoute(kind === 'embed')}
                    className={`flex-1 px-3 py-2 rounded-xl text-xs font-extrabold border-2 transition-all ${
                      (kind === 'embed') === embedRoute
                        ? 'bg-[var(--ink)] text-white border-[var(--ink)]'
                        : 'bg-white text-gray-600 border-[var(--ink)] hover:translate-y-[-1px]'
                    }`}
                  >
                    {label}
                    <span className="block text-[10px] font-bold opacity-70">{file}</span>
                  </button>
                ))}
              </div>
              <div className="relative">
                <pre className="border-2 border-[var(--ink)] rounded-xl p-3 pr-12 text-[11px] font-mono overflow-x-auto leading-relaxed bg-[var(--ink)] text-[#d8f999]">
{embedRoute ? embedSnippet : quickSnippet}
                </pre>
                <button
                  onClick={() => copyText(embedRoute ? embedSnippet : quickSnippet, 'snippet')}
                  className="absolute top-2 right-2 px-2 py-1 rounded-lg text-[10px] font-extrabold border-2 border-[#d8f999] text-[#d8f999] hover:bg-[#d8f999] hover:text-[var(--ink)] transition-all"
                >
                  {quickCopied === 'snippet' ? '✓ 已复制' : '复制'}
                </button>
              </div>

              <p className="text-xs text-gray-400 mt-3 font-medium leading-relaxed">
                {embedRoute ? (
                  <>
                    <b className="text-gray-600">lobby-embed.js</b>：你的游戏被大厅 iframe 承载时用。
                    <b className="text-gray-600">房间会话由大厅持有</b>——准备、开局、可见性都是大厅的事，
                    你只管对局消息（begin 开打 / action 对端输入 / state 主机快照）。
                    游戏不需要知道大厅地址，也不用自己实现房间逻辑。
                    <span className="block mt-1 text-[#16a34a] font-extrabold">
                      ✓ 推荐路线：连接由大厅持有，游戏不暴露大厅地址，也无法自行开房。
                    </span>
                  </>
                ) : (
                  <>
                    <b className="text-gray-600">lobby.js</b> 是零依赖单文件 SDK：直连大厅 WebSocket 拿身份、
                    进房/建房、收发输入与快照、上报成绩。纯 HTML 游戏也能用（无需 npm / 构建工具）。
                    {freshKey && '（把上面片段里的 dk_xxx 换成你刚生成的 Key 即可自动完成登记归属）'}
                    <span className="block mt-2 px-2.5 py-2 rounded-xl border-2 border-[var(--bad)] bg-[#fee2e2] text-[var(--bad)] font-extrabold">
                      ⚠️ 安全须知：这条路线让游戏自己连接大厅的 WebSocket，而大厅 WS 目前不校验
                      Origin / 不校验令牌 —— 任何站点都能连上大厅自建房间（把它当匿名公共中继），
                      任何第三方页面也能用 iframe 嵌入你的游戏来「搭便车」建立这些连接。
                      <b className="block mt-1">正式上架前请确认大厅已加固（Origin 白名单 / 连接限流 /
                        房间配额），或自行部署一套私有网关。</b>
                      不确定就用被大厅嵌入那条（lobby-embed.js）。
                    </span>
                  </>
                )}
              </p>
            </div>
            )}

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
