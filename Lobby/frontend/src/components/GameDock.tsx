import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useGameStore } from '../store/gameStore'
import { useAuthStore } from '../store/authStore'
import AuthModal from './AuthModal'

interface GameDockProps {
  /** 游戏名，弹出菜单顶部显示 */
  title: string
  /** 游戏自带的设置面板内容（镜头/音效/操控等），在 ⚙️ 设置 中展开 */
  settings?: ReactNode
  /** 菜单副标题（默认 "MyGames · 大厅菜单"）；外接承载页用它标明游戏来源 */
  subtitle?: string
  /**
   * 菜单项整页跳转（默认 false = SPA 路由）。
   * 外接承载页（/games/ext/*）必须开启：该页不带 COEP，SPA 内导航离开会带着
   * 未隔离的文档进体感游戏（MediaPipe 需要跨源隔离），整页跳转才会重取文档。
   */
  fullPageNav?: boolean
}

/**
 * GameDock —— 游戏页专属的收纳式菜单。
 *
 * 进入对局时 Header 整个退场：菜单"缩"成吸附在左侧的小圆球（回弹动画），
 * 鼠标靠近才弹出完整菜单，对局画面一寸都不浪费。
 * 游戏可通过 settings 传入设置面板（对局中实时生效），不单独开配置页。
 * 同时接管原 Header 的会话恢复与玩家名同步职责。
 */
export default function GameDock({ title, settings, subtitle, fullPageNav = false }: GameDockProps) {
  const navigate = useNavigate()
  const playerName = useGameStore((s) => s.playerName)
  const setPlayerName = useGameStore((s) => s.setPlayerName)
  const user = useAuthStore((s) => s.user)
  const openModal = useAuthStore((s) => s.openModal)
  const logout = useAuthStore((s) => s.logout)

  const [entered, setEntered] = useState(false)
  const [open, setOpen] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const closeTimer = useRef<number | null>(null)

  // 会话恢复 + 玩家名同步（原 Header 职责移交）
  useEffect(() => {
    useAuthStore.getState().init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (user && playerName !== user.username) setPlayerName(user.username)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // 挂载后下一拍触发"菜单缩成小球"动画
  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 40)
    return () => window.clearTimeout(t)
  }, [])

  // ESC 收起
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const armClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setOpen(false), 180)
  }
  const disarmClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
  }

  const items = [
    { icon: '←', label: '返回大厅', to: '/' },
    { icon: '🕹️', label: '游戏大厅', to: '/lobby' },
    { icon: '👤', label: '用户中心', to: '/account' },
  ]

  // 账号区内容（头像 / 用户名 / 管理员徽章）：原生 <a> 与 <Link> 两种外壳共用
  const accountIdentity = user && (
    <>
      <span className="w-8 h-8 rounded-lg bg-[var(--ink)] text-white font-extrabold flex items-center justify-center text-sm flex-shrink-0">
        {user.username.slice(0, 1)}
      </span>
      <span className="text-sm font-bold text-gray-800 truncate">{user.username}</span>
      {user.is_admin && (
        <span className="px-1.5 py-0.5 rounded bg-[var(--brand-2)] text-white text-[10px] font-extrabold flex-shrink-0">
          ADMIN
        </span>
      )}
    </>
  )

  return (
    <div
      className="fixed left-0 top-1/2 -translate-y-1/2 z-40 flex items-center"
      onMouseEnter={disarmClose}
      onMouseLeave={armClose}
    >
      {/* 吸附小球：进入游戏时由"大尺寸"回弹收缩到这里 */}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="打开大厅菜单"
        className="relative z-10 ml-1.5 w-12 h-12 rounded-full border-2 border-[var(--ink)] bg-[var(--brand-2)] shadow-[3px_3px_0_var(--ink)] flex items-center justify-center text-xl flex-shrink-0"
        style={{
          transform: entered ? (open ? 'scale(1.14)' : 'scale(1)') : 'scale(3.4)',
          opacity: entered ? 1 : 0,
          transition: 'transform 480ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 260ms ease-out',
        }}
      >
        🎮
        {!open && (
          <span className="absolute -right-0.5 -top-0.5 w-2.5 h-2.5 rounded-full bg-[var(--brand)] border-2 border-[var(--ink)] animate-pulse" />
        )}
      </button>

      {/* 弹出菜单 */}
      <div
        className={`ml-2 origin-left transition-all duration-200 ${
          open ? 'opacity-100 translate-x-0 scale-100 pointer-events-auto' : 'opacity-0 -translate-x-3 scale-95 pointer-events-none'
        }`}
      >
        <div className="w-56 rounded-2xl border-2 border-[var(--ink)] bg-white shadow-[5px_5px_0_var(--ink)] p-3">
          <div className="px-2 pb-2 mb-2 border-b-2 border-[var(--paper)]">
            <p className="text-sm font-extrabold truncate leading-tight">{title}</p>
            <p className="text-[10px] text-gray-400 font-bold">{subtitle ?? 'MyGames · 大厅菜单'}</p>
          </div>

          <nav className="space-y-1">
            {items.map((item) => (
              <button
                key={item.label}
                onClick={() => (fullPageNav ? window.location.assign(item.to) : navigate(item.to))}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border-2 border-transparent text-sm font-bold text-gray-700 hover:border-[var(--ink)] hover:bg-white hover:shadow-[2px_2px_0_var(--ink)] transition-all text-left"
              >
                <span className="text-base">{item.icon}</span>
                {item.label}
              </button>
            ))}

            {/* 游戏设置：内容来自游戏页传入，展开后实时生效 */}
            {settings && (
              <>
                <button
                  onClick={() => setShowSettings((s) => !s)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border-2 text-sm font-bold transition-all text-left ${
                    showSettings
                      ? 'border-[var(--ink)] bg-[var(--paper)] shadow-[2px_2px_0_var(--ink)]'
                      : 'border-transparent text-gray-700 hover:border-[var(--ink)] hover:bg-white hover:shadow-[2px_2px_0_var(--ink)]'
                  }`}
                >
                  <span className="text-base">⚙️</span>
                  设置
                  <span className="ml-auto text-[10px] font-extrabold text-gray-400">
                    {showSettings ? '收起 ▲' : '展开 ▼'}
                  </span>
                </button>
                {showSettings && (
                  <div className="mx-1 mb-1 px-3 py-2 rounded-xl border-2 border-[var(--paper)] bg-[var(--paper)]/60">
                    {settings}
                  </div>
                )}
              </>
            )}
          </nav>

          {/* 账号区 */}
          <div className="mt-2 pt-2 border-t-2 border-[var(--paper)]">
            {user ? (
              <div className="flex items-center gap-2 px-1">
                {/* 整页导航模式下用原生 <a>：与菜单项一致，离开承载页必须重取文档 */}
                {fullPageNav ? (
                  <a
                    href="/account"
                    className="flex items-center gap-2 flex-1 min-w-0"
                    onClick={() => setOpen(false)}
                  >
                    {accountIdentity}
                  </a>
                ) : (
                  <Link
                    to="/account"
                    className="flex items-center gap-2 flex-1 min-w-0"
                    onClick={() => setOpen(false)}
                  >
                    {accountIdentity}
                  </Link>
                )}
                <button
                  onClick={() => logout()}
                  className="btn px-2.5 py-1.5 rounded-lg text-xs flex-shrink-0"
                >
                  退出
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 px-1">
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="玩家名称"
                  className="input-field px-3 py-1.5 rounded-lg text-xs w-24"
                />
                <button
                  onClick={openModal}
                  className="btn-primary px-3 py-1.5 rounded-lg text-xs flex-shrink-0"
                >
                  登录
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <AuthModal />
    </div>
  )
}
