/**
 * 成绩上报（客户端侧）—— 内置游戏与外接游戏共用。
 *
 * 为什么要开关：成绩写入必须依赖大厅（唯一的记录处），
 * 频繁写库会打爆大厅。所以上报是**四道闸门**之一，且客户端这道默认关闭：
 *   ① 玩家开关（本文件，默认关——玩家自己决定是否让平台记录）
 *   ② 作品开关（服务端：开发者须显式开启该作品的平台托管成绩）
 *   ③ 平台总闸（服务端：SCORES_ENABLED=0 应急停写）
 *   ④ 写入减量（服务端：同人同游戏只留最好成绩 + 30s 限流）
 *
 * 客户端只做两件事：记住开关状态 + 一局结束时上报一次（不逐帧刷）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

const STORAGE_KEY = 'mygames.scoreReport'

export interface ScoreReportResult {
  ok: boolean
  rank?: number
  error?: string
}

/** 读取玩家开关（默认关） */
export function readScoreReportEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeScoreReportEnabled(v: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
  } catch {
    /* 隐私模式忽略 */
  }
}

/** 玩家名：优先 URL ?player=，其次登录用户名 */
function resolvePlayerName(): string {
  try {
    const p = new URLSearchParams(window.location.search).get('player')
    if (p) return p.slice(0, 32)
  } catch {
    /* ignore */
  }
  try {
    const raw = localStorage.getItem('mygames_user')
    if (raw) {
      const u = JSON.parse(raw) as { username?: string }
      if (u.username) return u.username.slice(0, 32)
    }
  } catch {
    /* ignore */
  }
  return '玩家'
}

function authToken(): string | null {
  try {
    return localStorage.getItem('mygames_token')
  } catch {
    return null
  }
}

/**
 * 上报一次成绩。
 * @param gameId 作品 id（目录中的目录 id）
 * @param score  分数（越大越好）
 * @returns 服务端结果（rank = 名次；error = 被闸门拦下的原因）
 */
export async function reportScore(gameId: string, score: number): Promise<ScoreReportResult> {
  if (!readScoreReportEnabled()) return { ok: false, error: '未开启成绩上报' }
  try {
    const token = authToken()
    const r = await fetch('/api/scores', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        game_type: gameId,
        player_name: resolvePlayerName(),
        score: Math.max(0, Math.floor(score)),
      }),
    })
    const d = await r.json().catch(() => ({}))
    return d?.ok ? { ok: true, rank: d.rank } : { ok: false, error: d?.error ?? '上报失败' }
  } catch {
    return { ok: false, error: '网络错误' }
  }
}

/**
 * useScoreReport —— 游戏内用的成绩上报钩子。
 * - enabled：玩家开关（默认关，持久化到 localStorage）
 * - reportBest(score)：会话内只上报最大分（每局最多一次，避免刷量）
 */
export function useScoreReport(gameId: string) {
  const [enabled, setEnabled] = useState(readScoreReportEnabled)
  const reportedRef = useRef(false)
  const bestRef = useRef(0)

  useEffect(() => {
    setEnabled(readScoreReportEnabled())
  }, [])

  const toggle = useCallback(() => {
    const next = !readScoreReportEnabled()
    writeScoreReportEnabled(next)
    setEnabled(next)
    return next
  }, [])

  /** 一局结束：传入本局分数；会话内只上报一次最佳 */
  const reportBest = useCallback(
    async (score: number) => {
      if (!readScoreReportEnabled()) return { ok: false, error: '未开启成绩上报' }
      if (score > bestRef.current) bestRef.current = score
      if (reportedRef.current) return { ok: false, error: '本局已上报' }
      reportedRef.current = true
      return reportScore(gameId, bestRef.current)
    },
    [gameId]
  )

  /** 新一局：重置会话内状态 */
  const resetSession = useCallback(() => {
    reportedRef.current = false
    bestRef.current = 0
  }, [])

  return { enabled, toggle, reportBest, resetSession }
}
