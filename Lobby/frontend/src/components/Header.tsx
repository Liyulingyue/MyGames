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

  // 恢复会话 + 同步玩家名（登录后玩家名 = 用户名）
  useEffect(() => {
    useAuthStore.getState().init()
    const stored = sessionStorage.getItem('playerName')
    if (stored && !useAuthStore.getState().user) {
      setPlayerName(stored)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (user && playerName !== user.username) {
      setPlayerName(user.username)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  return (
    <header className="header-gradient backdrop-blur-sm sticky top-0 z-50">
      <div className="px-8 py-5 flex items-center justify-between">
        <div className="flex items-center gap-4">
          {showBack && (
            <Link
              to="/"
              className="px-3 py-1.5 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 transition-colors text-sm font-medium"
            >
              ← 返回
            </Link>
          )}
          <div>
            <h1 className="text-3xl font-extrabold text-gradient tracking-tight">
              {title}
            </h1>
            <p className="text-gray-500 mt-0.5 text-sm">AI 游戏平台 · 体感 + 智能对战</p>
          </div>
          <nav className="flex items-center gap-1 ml-6">
            {[
              { to: '/', label: '游戏列表' },
              { to: '/lobby', label: '游戏大厅' },
            ].map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `px-4 py-2 rounded-xl text-sm font-bold transition-all ${
                    isActive
                      ? 'bg-primary-50 text-primary-600'
                      : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'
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
              <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-50 border border-primary-200 text-primary-700 text-sm font-bold">
                👤 {user.username}
              </span>
              <button
                onClick={() => logout()}
                className="px-3 py-2 rounded-xl text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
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
              <button onClick={openModal} className="btn-secondary px-4 py-2 rounded-xl text-sm font-bold">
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
