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
  const { connected, latency, connect, disconnect, roomId, playerName, setPlayerName } = useGameStore()
  const user = useAuthStore((s) => s.user)
  const openModal = useAuthStore((s) => s.openModal)
  const logout = useAuthStore((s) => s.logout)

  // 恢复会话 + 同步玩家名
  useEffect(() => {
    useAuthStore.getState().init()
    const stored = sessionStorage.getItem('playerName')
    if (stored && !useAuthStore.getState().user) {
      setPlayerName(stored)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 登录后玩家名 = 用户名
  useEffect(() => {
    if (user && playerName !== user.username) {
      setPlayerName(user.username)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  const handleConnect = () => {
    if (connected) {
      disconnect()
    } else {
      sessionStorage.setItem('playerName', playerName)
      connect(playerName)
    }
  }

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
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-3">
            {user ? (
              <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-50 border border-primary-200 text-primary-700 text-sm font-bold">
                👤 {user.username}
              </span>
            ) : (
              <input
                type="text"
                value={playerName}
                onChange={e => setPlayerName(e.target.value)}
                placeholder="玩家名称"
                className="input-field px-4 py-2 rounded-xl text-sm w-32"
              />
            )}
            <button
              onClick={handleConnect}
              className={`px-4 py-2 rounded-xl font-bold text-white text-sm whitespace-nowrap ${
                connected ? 'bg-slate-400 hover:bg-slate-500' : 'btn-primary'
              }`}
            >
              {connected ? '断开连接' : '连接服务器'}
            </button>
            <div className="flex flex-col items-center">
              <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold ${
                connected ? 'badge-success' : 'badge-disconnected'
              }`}>
                {connected ? '🟢 已连接' : '🔴 未连接'}
              </span>
              {connected && roomId && (
                <span className="text-xs text-gray-500 mt-1 font-medium">房间: {roomId.slice(0, 8)}</span>
              )}
            </div>
          </div>
          {connected && latency !== null && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-50 border border-blue-200">
              <span className="text-blue-600 font-semibold text-sm">延迟: {latency}ms</span>
            </div>
          )}
          {/* 账号区 */}
          {user ? (
            <button
              onClick={() => logout()}
              className="px-3 py-2 rounded-xl text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            >
              退出
            </button>
          ) : (
            <button onClick={openModal} className="btn-secondary px-4 py-2 rounded-xl text-sm font-bold">
              登录 / 注册
            </button>
          )}
        </div>
      </div>
      <AuthModal />
    </header>
  )
}