/**
 * useScoreReport —— 成绩上报的 React 钩子（游戏侧）。
 *
 * 核心实现在 SDK 的 score.ts（内置游戏 / lobby.js / 嵌入通道共用同一份）：
 * 四道闸门——① 玩家开关（默认关）② 作品开关 ③ 平台总闸 ④ 写入减量。
 * 本文件只加 React 状态与"每局最多上报一次最佳分"的会话控制。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  readScoreReportEnabled,
  reportScore,
  writeScoreReportEnabled,
  type ScoreReportResult,
} from '../../../packages/game-sdk/src/index'

export {
  reportScore,
  readScoreReportEnabled,
  writeScoreReportEnabled,
  type ScoreReportResult,
}

/**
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
