/**
 * 全局 Header：品牌 + 页面导航 + 账号区。
 *
 * 设计约定：登录（身份）是全局的，留在 Header；
 * WS 连接（传输）由每个游戏页面自己建立和销毁——Header 不再有连接按钮，
 * 避免"连接"与"登录"两个概念打架。游戏内自会显示 已连接/延迟/房间。
 */
import { useEffect } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useGameStore } from '../store/gameStore'
import { useAuthStore } from '../store/authStore'
import AuthModal from './AuthModal'

interface HeaderProps {
  title?: string
  showBack?: boolean
}

export default function Header({ title = 'MyGames', showBack = false }: HeaderProps) {
  const playerName = useGameStore((s) => s.playerName)
  const setPlayerName = useGameStore((s) => s.setPlayerName)
  const user = useAuthStore((s) => s.user)
  const openModal = useAuthStore((s) => s.openModal)
  const logout = useAuthStore((s) => s.logout)

  // 恢复会话（游客名由 SDK 自动分配并在会话内保持稳定）
  useEffect(() => {
    useAuthStore.getState().init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 登录后玩家名 = 用户名
  useEffect(() => {
    if (user && playerName !== user.username) {
      setPlayerName(user.username)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  return (
    <header className="header-gradient backdrop-blur-sm sticky top-0 z-50">
      <div className="px-8 py-5 flex items-center justify-between">
        <div className="flex items-center gap-5">
          {showBack && (
            <Link
              to="/"
              className="px-3 py-1.5 bg-slate-100 text-slate-600 rounded-lg hover:bg-slate-200 transition-colors text-sm font-medium"
            >
              ← 返回
            </Link>
          )}
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[var(--brand-from)] to-[var(--brand-to)] flex items-center justify-center text-2xl shadow-[0_6px_16px_rgba(99,102,241,0.4)]">
              🎮
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-gradient tracking-tight leading-tight">
                {title}
              </h1>
              <p className="text-gray-400 text-xs -mt-0.5">AI 游戏平台 · 体感 + 智能对战</p>
            </div>
          </div>
          <nav className="flex items-center gap-1 ml-4 bg-white/70 border border-gray-200/70 rounded-full p-1 shadow-sm">
            {[
              { to: '/', label: '游戏列表' },
              { to: '/lobby', label: '游戏大厅' },
            ].map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                    isActive
                      ? 'btn-primary text-white'
                      : 'text-gray-500 hover:text-gray-800'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* 账号区：登录是身份，全局持久；连接由游戏页自行管理；游客名自动分配 */}
        <div className="flex items-center gap-3">
          {user ? (
            <>
              <Link
                to="/admin"
                className="px-3.5 py-2 rounded-xl text-sm font-bold text-indigo-600 hover:bg-indigo-50 transition-colors"
              >
                🛡️ 审核台
              </Link>
              <span className="inline-flex items-center gap-2.5 px-2.5 py-1.5 rounded-full bg-white border border-gray-200 shadow-sm">
                <span className="w-8 h-8 rounded-full bg-gradient-to-br from-[var(--brand-from)] to-[var(--brand-to)] text-white font-extrabold flex items-center justify-center text-sm">
                  {user.username.slice(0, 1)}
                </span>
                <span className="text-sm font-bold text-gray-700 pr-1">{user.username}</span>
                {user.is_admin && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-extrabold">
                    ADMIN
                  </span>
                )}
              </span>
              <button
                onClick={() => logout()}
                className="btn-ghost px-3 py-2 rounded-xl text-sm"
              >
                退出
              </button>
            </>
          ) : (
            <button onClick={openModal} className="btn-primary px-5 py-2.5 rounded-full text-white text-sm font-bold">
              登录 / 注册
            </button>
          )}
        </div>
      </div>
      <AuthModal />
    </header>
  )
}
