/**
 * 开发者中心（/developer）—— 开发者 Key 的生成、轮换与 CLI 用法。
 * 登录用户可用；Key 明文仅在生成时展示一次（平台只存 sha256）。
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Header, Layout } from '../components'
import { useAuthStore } from '../store/authStore'

export default function Developer() {
  const user = useAuthStore((s) => s.user)
  const token = useAuthStore((s) => s.token)
  const [masked, setMasked] = useState<string | null>(null)
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!token) return
    fetch('/api/dev/key', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setMasked(d.key ?? null))
      .catch(() => {})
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
    setBusy(true)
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
      setBusy(false)
    }
  }

  const cli = `node register.mjs ./game.meta.json \\\n  --lobby ${typeof location !== 'undefined' ? location.origin : ''} \\\n  --key ${freshKey ?? 'dk_xxx'}`

  return (
    <Layout>
      <Header title="🔑 开发者中心" showBack />

      <main className="max-w-3xl mx-auto px-6 pb-16">
        <div className="pt-8 pb-2">
          <h1 className="text-2xl font-extrabold">开发者中心</h1>
          <p className="text-gray-600 text-sm mt-1.5 leading-relaxed font-medium">
            开发者 Key 用于部署时注册游戏（CLI / 程序化提交）——它是游戏归属的凭据。
            平台只存散列，Key 丢失只能轮换重签。
          </p>
        </div>

        <div className="glass-card rounded-3xl p-6 mt-4">
          <div className="flex items-center justify-between mb-4">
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
            disabled={busy}
            className="btn-primary px-6 py-2.5 text-sm disabled:opacity-60"
          >
            {busy ? '签发中…' : masked ? '轮换 Key（旧 Key 作废）' : '生成开发者 Key'}
          </button>
          <p className="text-xs text-gray-500 mt-3 font-medium">
            轮换后旧 Key 立即作废——用旧 Key 的部署脚本需要更新 Key。
          </p>
        </div>

        <div className="glass-card rounded-3xl p-6 mt-6">
          <p className="font-extrabold text-gray-900 mb-3">部署时注册（CLI 用法）</p>
          <p className="text-xs text-gray-500 mb-3 font-medium">
            下载注册脚本与示例配置，放入你的游戏仓库，部署时运行：
          </p>
          <div className="flex gap-3 mb-4">
            <a href="/register.mjs" download className="btn-secondary px-4 py-2 rounded-xl text-xs">
              ⬇ 下载 register.mjs
            </a>
            <a href="/game.meta.example.json" download className="btn-secondary px-4 py-2 rounded-xl text-xs font-bold">
              ⬇ 下载 meta 示例
            </a>
          </div>
          <pre className="border-2 border-[var(--ink)] rounded-xl p-4 text-xs font-mono overflow-x-auto leading-relaxed bg-[var(--ink)] text-[#d8f999]">
{cli}
          </pre>
          <p className="text-xs text-gray-500 mt-3 font-medium">
            也可以把 register.mjs 挂进 npm 生命周期：
            <code className="bg-gray-100 border border-gray-300 px-1 rounded">"postbuild": "node register.mjs ./game.meta.json --lobby … --key dk_…"</code>
          </p>
        </div>

        <div className="glass-card rounded-3xl p-6 mt-6">
          <p className="font-extrabold text-gray-900 mb-2">注册 ≠ 上线</p>
          <ul className="text-xs text-gray-600 space-y-1.5 leading-relaxed font-medium">
            <li>· 首次提交进入<b>待审队列</b>，管理员在审核台放行后才会出现在游戏列表</li>
            <li>· 已上架游戏重新注册：元数据更新直接生效；<b>URL 变更会回到待审</b>（防审核绕过）</li>
            <li>· 成绩上报不需要 Key——浏览器内经嵌入契约完成</li>
          </ul>
        </div>

        <Link to="/" className="inline-block mt-6 text-xs font-bold text-gray-400 hover:text-gray-700">
          ← 返回游戏列表
        </Link>
      </main>
    </Layout>
  )
}
