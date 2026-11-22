import { useState } from 'react'
import { Link } from 'react-router-dom'
import { artStyle } from '../../games/catalog'

/**
 * MyWorkCard —— 我的作品卡片（作品台组件）。
 * 作者对自己的作品拥有完整自主权：二次编辑 / 下架 / 移除 / 恢复。
 * 治理边界由服务端裁决（管理员强制下架的作品作者不能自行恢复）。
 */

export interface MyWork {
  id: string
  name: string
  description?: string
  icon: string
  status: string
  reviewNote?: string
  url?: string | null
  cats?: string[]
  instructions?: string[]
  playerCounts?: number[]
  /** 该作品是否允许平台托管成绩 */
  allowScores?: boolean
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  approved: { label: '✅ 已上架', cls: 'bg-[#bbf7d0] text-[#14532d]' },
  pending: { label: '⏳ 待审核', cls: 'bg-[#fef3c7] text-[#92400e]' },
  rejected: { label: '❌ 已驳回', cls: 'bg-[#fecaca] text-[#7f1d1d]' },
  offline: { label: '⛔ 已下架', cls: 'bg-[#e5e7eb] text-[#374151]' },
  deleted: { label: '🗑 已移除', cls: 'bg-[#e5e7eb] text-[#6b7280]' },
}

interface Props {
  work: MyWork
  token: string
  onChanged: () => void
}

export default function MyWorkCard({ work, token, onChanged }: Props) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [name, setName] = useState(work.name)
  const [description, setDescription] = useState(work.description ?? '')
  const [icon, setIcon] = useState(work.icon)
  const [url, setUrl] = useState(work.url ?? '')
  const [allowScores, setAllowScores] = useState(!!work.allowScores)

  const badge = STATUS_BADGE[work.status] ?? STATUS_BADGE.pending

  const act = async (action: string, extra?: Record<string, unknown>) => {
    if (!token) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch(`/api/mine/games/${work.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, ...(extra ?? {}) }),
      })
      const d = await r.json()
      if (d.ok === false) {
        setMsg(d.error ?? '操作失败')
      } else {
        setMsg(d.note ?? '已更新')
        if (action === 'edit') setEditing(false)
        onChanged()
      }
    } catch {
      setMsg('网络错误')
    } finally {
      setBusy(false)
    }
  }

  const startEdit = () => {
    setName(work.name)
    setDescription(work.description ?? '')
    setIcon(work.icon)
    setUrl(work.url ?? '')
    setAllowScores(!!work.allowScores)
    setEditing((e) => !e)
    setMsg(null)
  }

  const save = () => {
    void act('edit', {
      name: name.trim() || work.name,
      description,
      icon: icon.trim() || work.icon,
      allowScores,
      ...(url.trim() !== (work.url ?? '') ? { url: url.trim() } : {}),
    })
  }

  const removed = work.status === 'deleted'
  const offline = work.status === 'offline'

  return (
    <div
      className={`rounded-2xl border-2 border-[var(--ink)] p-4 shadow-[3px_3px_0_var(--ink)] flex flex-col gap-2 ${
        removed ? 'bg-[#f3f4f6] opacity-80' : 'bg-white'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className="w-11 h-11 rounded-xl border-2 border-[var(--ink)] flex items-center justify-center text-2xl flex-shrink-0 shadow-[2px_2px_0_var(--ink)]"
          style={artStyle({ color1: '#e9e0cc', color2: '#d9d0bd' })}
        >
          {icon || work.icon}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-extrabold text-gray-900 truncate">{work.name}</p>
          <p className="text-[11px] text-gray-400 font-mono truncate">{work.id}</p>
          {work.cats && work.cats.length > 0 && (
            <p className="text-[11px] text-gray-500 font-bold mt-0.5">
              {work.cats.join(' · ')}
              {work.playerCounts && work.playerCounts.length > 0
                ? ` · ${Math.max(...work.playerCounts)} 人`
                : ''}
            </p>
          )}
        </div>
        <span className={`px-2.5 py-1 rounded-lg border-2 border-[var(--ink)] text-xs font-extrabold flex-shrink-0 ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      {work.reviewNote && (
        <p className="text-[11px] text-[var(--bad)] font-bold">审核意见：{work.reviewNote}</p>
      )}
      {msg && (
        <p className={`text-[11px] font-bold ${msg.includes('失败') || msg.includes('需联系') ? 'text-[var(--bad)]' : 'text-gray-600'}`}>
          {msg}
        </p>
      )}

      {/* 编辑表单 */}
      {editing && (
        <div className="rounded-xl border-2 border-[var(--paper)] bg-[var(--paper)]/70 p-3 space-y-2">
          <div className="flex gap-2">
            <input
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              className="w-12 text-center input-field px-2 py-1.5 text-sm"
              maxLength={4}
            />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="名称"
              className="flex-1 input-field px-3 py-1.5 text-sm"
              maxLength={30}
            />
          </div>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简介"
            rows={2}
            className="w-full input-field px-3 py-1.5 text-sm resize-none"
            maxLength={200}
          />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="游戏地址（改地址会回到待审核）"
            className="w-full input-field px-3 py-1.5 text-xs"
          />
          <label className="flex items-start gap-2 text-[11px] font-bold text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={allowScores}
              onChange={(e) => setAllowScores(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              启用平台托管成绩（玩家自愿上报；关闭则不接收任何成绩写入）
            </span>
          </label>
          <div className="flex gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="btn-primary px-4 py-1.5 rounded-lg text-xs font-extrabold disabled:opacity-50"
            >
              保存
            </button>
            <button
              onClick={() => setEditing(false)}
              className="px-4 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-white"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 操作栏 */}
      <div className="flex gap-2 mt-1 flex-wrap items-center">
        {work.status === 'approved' && (
          <>
            <button
              onClick={startEdit}
              className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-white hover:translate-y-[-1px] transition-all"
            >
              ✏️ 编辑
            </button>
            <button
              onClick={() => act('unpublish')}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-white text-gray-600 hover:text-[var(--bad)] hover:bg-[#fee2e2] transition-all disabled:opacity-50"
            >
              ⛔ 下架
            </button>
            <Link
              to={`/game/${work.id}`}
              className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-white hover:translate-y-[-1px] transition-all"
            >
              查看
            </Link>
          </>
        )}
        {offline && (
          <button
            onClick={() => act('republish')}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-[#bbf7d0] text-[#14532d] hover:translate-y-[-1px] transition-all disabled:opacity-50"
          >
            ↩ 重新上架
          </button>
        )}
        {!removed && (
          <button
            onClick={() => act('remove')}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-white text-gray-400 hover:text-[var(--bad)] transition-all disabled:opacity-50"
          >
            🗑 移除
          </button>
        )}
        {removed && (
          <button
            onClick={() => act('restore')}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-[#bbf7d0] text-[#14532d] hover:translate-y-[-1px] transition-all disabled:opacity-50"
          >
            ↩ 恢复（回到待审）
          </button>
        )}
      </div>
    </div>
  )
}
