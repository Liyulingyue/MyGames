/**
 * GameStartPanel —— 内置体感游戏统一的开始面板（参考体感乒乓的开始界面）。
 * 模式卡片（体感/键盘）+ 难度选择 + 规则说明 + 启动按钮 + 游戏自定义扩展区。
 * 覆盖在游戏画布上，绝对定位，不参与页面滚动。
 */
import { type ReactNode } from 'react'

export interface StartMode {
  key: string
  label: string
  desc: string
  icon: string
  disabled?: boolean
}

export interface DifficultyOption {
  key: string
  label: string
  desc: string
}

interface GameStartPanelProps {
  icon: string
  title: string
  rules: string[]
  modes: StartMode[]
  mode: string
  onModeChange: (key: string) => void
  difficulty?: {
    value: string
    options: DifficultyOption[]
    onChange: (key: string) => void
  }
  onStart: () => void
  startLabel?: string
  cameraError?: string | null
  /** 游戏自定义扩展区（如联机开关），渲染在开始按钮上方 */
  extra?: ReactNode
}

export default function GameStartPanel({
  icon,
  title,
  rules,
  modes,
  mode,
  onModeChange,
  difficulty,
  onStart,
  startLabel = '开始游戏',
  cameraError,
  extra,
}: GameStartPanelProps) {
  return (
    <div
      className="absolute inset-0 z-20 overflow-y-auto flex items-center justify-center p-6"
      style={{ backgroundColor: 'rgba(250, 247, 240, 0.96)' }}
    >
      <div className="w-full max-w-lg bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] p-6 modal-in">
        {/* 标题行 */}
        <div className="flex items-center gap-4 mb-5">
          <div className="w-14 h-14 rounded-2xl border-2 border-[var(--ink)] bg-[var(--brand-2)] flex items-center justify-center text-3xl shadow-[3px_3px_0_var(--ink)] flex-shrink-0">
            {icon}
          </div>
          <h2 className="text-2xl font-extrabold">{title}</h2>
        </div>

        {/* 模式卡片 */}
        <p className="text-xs font-extrabold text-gray-400 tracking-widest mb-2">操作方式</p>
        <div className={`grid grid-cols-1 gap-3 mb-5 ${modes.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {modes.map((m) => {
            const selected = mode === m.key
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => !m.disabled && onModeChange(m.key)}
                className={`text-left p-3.5 rounded-2xl border-2 transition-all ${
                  selected
                    ? 'bg-[var(--ink)] text-white shadow-[4px_4px_0_var(--ink)]'
                    : 'bg-white border-[var(--ink)] shadow-[3px_3px_0_var(--ink)] hover:translate-x-[-1px] hover:translate-y-[-1px]'
                } ${m.disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <p className={`font-extrabold text-sm ${selected ? 'text-white' : 'text-gray-800'}`}>
                  {m.icon} {m.label}
                  {m.disabled && <span className="ml-1 text-[10px] opacity-70">（不可用）</span>}
                </p>
                <p className={`text-xs mt-1 ${selected ? 'text-white/80' : 'text-gray-400'}`}>{m.desc}</p>
              </button>
            )
          })}
        </div>

        {/* 难度选择 */}
        {difficulty && (
          <>
            <p className="text-xs font-extrabold text-gray-400 tracking-widest mb-2">难度</p>
            <div className="grid grid-cols-1 gap-2 mb-5">
              {difficulty.options.map((o) => {
                const selected = difficulty.value === o.key
                return (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => difficulty.onChange(o.key)}
                    className={`flex items-center gap-3 p-3 rounded-2xl border-2 transition-all ${
                      selected
                        ? 'bg-[var(--ink)] text-white shadow-[3px_3px_0_var(--ink)]'
                        : 'bg-white border-[var(--ink)] shadow-[2px_2px_0_var(--ink)] hover:translate-x-[-1px]'
                    }`}
                  >
                    <span className="font-extrabold text-sm">{o.label}</span>
                    <span
                      className={`text-xs ml-auto ${selected ? 'text-white/75' : 'text-gray-400'}`}
                    >
                      {o.desc}
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* 规则 */}
        <p className="text-xs font-extrabold text-gray-400 tracking-widest mb-2">规则</p>
        <ul className="space-y-1.5 mb-5">
          {rules.map((r, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-gray-600 font-medium">
              <span className="w-5 h-5 rounded-lg border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white flex items-center justify-center text-[10px] font-extrabold flex-shrink-0 mt-0.5">
                {i + 1}
              </span>
              {r}
            </li>
          ))}
        </ul>

        {/* 摄像头提示 */}
        {cameraError && (
          <p className="text-xs text-[var(--bad)] font-bold bg-[#fee2e2] border-2 border-[var(--ink)] rounded-xl px-3 py-2 mb-4 shadow-[2px_2px_0_var(--ink)]">
            ⚠️ {cameraError} —— 可切换键盘模式游玩
          </p>
        )}

        {/* 游戏自定义扩展区（联机开关等） */}
        {extra && <div className="mb-4">{extra}</div>}

        <button onClick={onStart} className="btn-primary w-full py-4 rounded-2xl text-lg">
          {startLabel}
        </button>
        <p className="text-[11px] text-gray-400 mt-3 text-center">
          体感模式需要摄像头权限与 localhost / https 环境
        </p>
      </div>
    </div>
  )
}
