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
    <header className="sticky top-0 z-50 bg-[var(--paper)] border-b-2 border-[var(--ink)]">
      <div className="px-6 lg:px-10 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          {showBack && (
            <Link
              to="/"
              className="btn px-3 py-1.5 text-sm font-bold"
            >
              ← 返回
            </Link>
          )}
          <Link to="/" className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl border-2 border-[var(--ink)] bg-[var(--brand-2)] flex items-center justify-center text-2xl shadow-[3px_3px_0_var(--ink)]">
              🎮
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight leading-tight">
                {title}
              </h1>
              <p className="text-gray-500 text-xs -mt-0.5 font-semibold">AI 游戏平台 · 体感 + 智能对战</p>
            </div>
          </Link>
          <nav className="hidden md:flex items-center gap-2 ml-4">
            {[
              { to: '/', label: '游戏列表' },
              { to: '/lobby', label: '游戏大厅' },
            ].map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `px-4 py-1.5 rounded-xl text-sm font-bold border-2 transition-all ${
                    isActive
                      ? 'bg-[var(--ink)] text-white border-[var(--ink)] shadow-[2px_2px_0_rgba(20,20,20,0.25)]'
                      : 'bg-white text-gray-600 border-transparent hover:border-[var(--ink)] hover:text-[var(--ink)]'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* 账号区：登录是身份，全局持久；连接由游戏页自行管理 */}
        <div className="flex items-center gap-3">
          {user ? (
            <>
              {user.is_admin && (
                <Link
                  to="/admin"
                  className="px-3.5 py-2 rounded-xl text-sm font-bold bg-[var(--brand-2)] text-white border-2 border-[var(--ink)] shadow-[3px_3px_0_var(--ink)]"
                >
                  🛡️ 审核台
                </Link>
              )}
              <Link
                to="/account"
                className="inline-flex items-center gap-2.5 px-2 py-1.5 rounded-xl bg-white border-2 border-[var(--ink)] shadow-[3px_3px_0_var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px] transition-all"
              >
                <span className="w-8 h-8 rounded-lg bg-[var(--ink)] text-white font-extrabold flex items-center justify-center text-sm">
                  {user.username.slice(0, 1)}
                </span>
                <span className="text-sm font-bold text-gray-800 pr-1">{user.username}</span>
                {user.is_admin && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--brand-2)] text-white text-[10px] font-extrabold">
                    ADMIN
                  </span>
                )}
              </Link>
              <button onClick={() => logout()} className="btn px-3 py-2 rounded-xl text-sm">
                退出
              </button>
            </>
          ) : (
            <>
              <input
                type="text"
                value={playerName}
                onChange={e => setPlayerName(e.target.value)}
                placeholder="玩家名称"
                className="input-field px-4 py-2 rounded-xl text-sm w-32"
              />
              <button onClick={openModal} className="btn-primary px-5 py-2 rounded-xl text-sm">
                登录 / 注册
              </button>
            </>
          )}
        </div>
      </div>
      <AuthModal />
    </header>
  )
}
