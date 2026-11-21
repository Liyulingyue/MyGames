import { type ReactNode } from 'react'

/**
 * 设置积木（游戏侧组件，非平台组件）——内置游戏的设置面板拼装件。
 *
 * 边界：Lobby 平台只提供 GameDock 承载位；设置的内容与积木都归游戏所有，
 * 因此这份文件放在 pages/games/ 而不是 components/。由 GameDock 弹层承载
 * （对局中点 🎮 → ⚙️ 设置），不单独成页：打断沉浸的配置页是独立站形态。
 */

export function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <span className="text-xs font-extrabold text-gray-600 flex-shrink-0">{label}</span>
      <div className="flex-1 flex justify-end items-center gap-1.5">{children}</div>
    </div>
  )
}

export function SettingsSlider({
  label, value, min, max, step, onChange, format = (v: number) => `${v}`,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  return (
    <SettingsRow label={label}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-24 accent-[var(--brand)] cursor-pointer"
      />
      <span className="text-[10px] font-extrabold text-gray-400 w-9 text-right tabular-nums">
        {format(value)}
      </span>
    </SettingsRow>
  )
}

export function SettingsToggle({
  checked, onChange, onLabel = '开', offLabel = '关',
}: {
  checked: boolean
  onChange: (v: boolean) => void
  onLabel?: string
  offLabel?: string
}) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className={`px-3 py-1 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] transition-all ${
        checked
          ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
          : 'bg-white text-gray-500'
      }`}
    >
      {checked ? onLabel : offLabel}
    </button>
  )
}

export function SettingsSeg({
  value, options, onChange,
}: {
  value: string
  options: Array<[string, string]>
  onChange: (v: string) => void
}) {
  return (
    <div className="flex gap-1">
      {options.map(([k, label]) => (
        <button
          key={k}
          onClick={() => onChange(k)}
          className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] transition-all ${
            value === k
              ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
              : 'bg-white text-gray-500 hover:translate-y-[-1px]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
