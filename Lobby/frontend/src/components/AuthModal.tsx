/**
 * 登录 / 注册弹窗（受 authStore.modalOpen 控制）。
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuthStore } from '../store/authStore'

type Mode = 'login' | 'register'

export default function AuthModal() {
  const modalOpen = useAuthStore((s) => s.modalOpen)
  const closeModal = useAuthStore((s) => s.closeModal)
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!modalOpen) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (mode === 'register' && password !== confirm) {
      setError('两次输入的密码不一致')
      return
    }
    setBusy(true)
    try {
      const store = useAuthStore.getState()
      if (mode === 'login') await store.login(username.trim(), password)
      else await store.register(username.trim(), password)
      // 成功：store 会关弹窗
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  // Portal 到 body：Header 有 backdrop-filter，fixed 定位会以它为基准导致裁剪
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={closeModal}
    >
      <div
        className="w-96 max-w-[92vw] rounded-3xl bg-white border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] overflow-hidden modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头带：渐变 + 粗黑下边 */}
        <div className="relative bg-gradient-to-br from-[var(--brand)] to-[var(--brand-2)] px-8 py-5 border-b-2 border-[var(--ink)]">
          <div className="relative z-10 flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-white">
              {mode === 'login' ? '👋 欢迎回来' : '🚀 加入 MyGames'}
            </h2>
            <button onClick={closeModal} className="text-white/80 hover:text-white text-xl leading-none">
              ✕
            </button>
          </div>
          <p className="text-white/85 text-xs mt-1 relative z-10 font-semibold">
            {mode === 'login' ? '登录后玩家名自动使用账号名' : '注册即获得专属游戏身份'}
          </p>
        </div>

        <div className="p-8 pt-6">
          {/* 模式切换 */}
          <div className="flex bg-gray-100 rounded-xl p-1 mb-6">
            {(['login', 'register'] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m)
                  setError(null)
                }}
                className={`flex-1 py-2 rounded-lg text-sm font-bold transition-all ${
                  mode === m ? 'bg-white shadow text-indigo-600' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {m === 'login' ? '登录' : '注册'}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-gray-500 mb-1 block">用户名</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="2-20 字符，中文/字母/数字"
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm"
              autoFocus
              required
            />
          </div>
          <div>
            <label className="text-xs font-bold text-gray-500 mb-1 block">密码</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位"
              className="input-field w-full px-4 py-2.5 rounded-xl text-sm"
              required
            />
          </div>
          {mode === 'register' && (
            <div>
              <label className="text-xs font-bold text-gray-500 mb-1 block">确认密码</label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="再输一遍"
                className="input-field w-full px-4 py-2.5 rounded-xl text-sm"
                required
              />
            </div>
          )}

          {error && (
            <p className="text-red-500 text-sm bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-primary w-full py-3 rounded-xl text-white font-bold disabled:opacity-60"
          >
            {busy ? '处理中…' : mode === 'login' ? '登录' : '注册并登录'}
          </button>
        </form>

        <p className="text-xs text-gray-400 mt-5 text-center">
          登录后游戏内玩家名会自动使用你的用户名，成绩计入排行榜
        </p>
        <div className="text-center mt-3 pb-1">
          <button
            onClick={closeModal}
            className="text-sm font-bold text-gray-400 hover:text-[var(--brand)] transition-colors"
          >
            暂不登录，以访客身份游玩 →
          </button>
          <p className="text-[11px] text-gray-300 mt-1 font-semibold">访客自动获得临时名，可游玩与联机（成绩不关联账号）</p>
        </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
