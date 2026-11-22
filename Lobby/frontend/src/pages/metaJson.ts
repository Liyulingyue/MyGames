/**
 * meta.json 解析 —— 登记表单的「粘贴 JSON 导入」。
 *
 * 前提：JSON 由大模型或用户直接提供，格式规整（字段名与表单一致）。
 * 所以这里不做任何容错猜测：解析失败就报错，字段缺失就留空让用户补。
 * 解析结果只用于**填表**——填完仍可修改，确认后再提交审核。
 * JSON 导入是加速器，不是绕过审核的后门。
 */

export interface ParsedMeta {
  id?: string
  name?: string
  url?: string
  icon?: string
  description?: string
  cats?: string[]
  instructions?: string[]
  playerCounts?: number[]
  allowScores?: boolean
}

export function parseMetaJson(text: string): { meta: ParsedMeta; error: string | null } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return {
      meta: {},
      error: `JSON 解析失败：${e instanceof Error ? e.message : String(e)}`,
    }
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { meta: {}, error: '需要一个 JSON 对象' }
  }

  const o = raw as Record<string, unknown>
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
  const arr = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.map((x) => String(x)) : undefined
  const nums = (v: unknown): number[] | undefined =>
    Array.isArray(v) ? v.map((x) => Number(x)).filter((n) => Number.isFinite(n)) : undefined

  return {
    meta: {
      id: str(o.id),
      name: str(o.name),
      url: str(o.url),
      icon: str(o.icon),
      description: str(o.description),
      cats: arr(o.cats),
      instructions: arr(o.instructions),
      playerCounts: nums(o.playerCounts),
      allowScores: typeof o.allowScores === 'boolean' ? o.allowScores : undefined,
    },
    error: null,
  }
}

/** 可复制给大模型的「元数据模板」——字段与表单一一对应 */
export function metaTemplate(): string {
  return JSON.stringify(
    {
      id: 'my-game',
      name: '我的游戏',
      url: 'https://example.com/game',
      icon: '🎮',
      description: '一两句话介绍',
      cats: ['外接', '休闲'],
      instructions: ['玩法第一条', '玩法第二条'],
      playerCounts: [1, 2],
      allowScores: false,
    },
    null,
    2
  )
}
