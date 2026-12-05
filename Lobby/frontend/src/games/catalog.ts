/**
 * 游戏目录（数据化）：从 /api/games 加载，替代旧的静态 registry。
 * 上架 = 后端注册一行数据，前端零改动。
 */
import { create } from 'zustand'

export type GameKind = 'internal' | 'external'

export interface CatalogGame {
  id: string
  name: string
  description: string
  icon: string
  players: string
  color1: string
  color2: string
  cats: string[]
  kind: GameKind
  path?: string | null
  url?: string | null
  supportsRoomJoin: boolean
  /** 支持的人数集合（气泡多选；含 ≥2 即多人，仅 [1] 即单机） */
  playerCounts?: number[]
  instructions?: string[]
  /** 审核状态：approved 已上架 / pending 待审核 / rejected 已驳回 */
  status?: string
  reviewNote?: string
  ownerUserId?: number
  /** 该作品是否允许平台托管成绩（作品级开关） */
  allowScores?: boolean
}

/**
 * 人数显示（单一真相源 = playerCounts）。
 *
 * 不读 `game.players` 文本列——那是历史遗留的独立存储，与 player_counts 会各说各话
 * （种子里的 Pose Cars 写着 "1-2"，但它只有 1 人且不支持联机）。
 */
export function playersLabel(game: Pick<CatalogGame, 'playerCounts'>): string {
  const counts = (game.playerCounts ?? []).filter((c) => c >= 1 && c <= 8)
  if (counts.length === 0) return '1人' // 数据缺失按单人兜底
  if (counts.length === 1) return `${counts[0]}人`
  const min = counts[0]
  const max = counts[counts.length - 1]
  if (max - min === counts.length - 1) return `${min}-${max}人`
  return counts.join('/') + '人'
}

/** 是否多人：支持人数中含 ≥2 */
export function isMulti(game: Pick<CatalogGame, 'playerCounts'>): boolean {
  return (game.playerCounts ?? []).some((c) => c >= 2)
}

/** 多人房间容量 = 支持人数中 ≥2 的最大值（只有 1 人的作品不参与联机） */
export function maxPlayersOf(game: Pick<CatalogGame, 'playerCounts' | 'players'>): number {
  const counts = game.playerCounts ?? []
  const mp = counts.filter((c) => c >= 2)
  if (mp.length) return Math.max(...mp)
  const mx = counts.length ? Math.max(...counts) : 1
  return Math.max(mx, 1)
}

/** 审核队列条目（管理台） */
export interface ReviewEntry extends CatalogGame {
  owner_name?: string | null
}

interface CatalogState {
  games: CatalogGame[]
  loaded: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
}

export const useCatalog = create<CatalogState>((set) => ({
  games: [],
  loaded: false,
  load: async () => {
    try {
      const r = await fetch('/api/games')
      const d = await r.json()
      const raw: CatalogGame[] = d.games ?? []
      // 外接地址相对路径（/embed-demo.html）规范化为绝对 URL，
      // 避免下游 new URL(url) 与 iframe src 因相对路径崩溃
      const games = raw.map((g) => ({
        ...g,
        url:
          g.url && g.url.startsWith('/') && typeof location !== 'undefined'
            ? `${location.origin}${g.url}`
            : g.url,
      }))
      set({ games, loaded: true })
    } catch {
      /* 网络错误保留现状 */
    }
  },
  reload: async () => {
    set({ loaded: false })
    await useCatalog.getState().load()
  },
}))

export function useGame(id: string | undefined): CatalogGame | undefined {
  return useCatalog((s) => s.games.find((g) => g.id === id))
}

export interface RoomLaunch {
  path: string
  /** 必须整页加载（外接承载页不带 COEP，SPA 导航会带着未隔离的文档） */
  fullPage: boolean
}

/**
 * 进房链接：内置游戏走自身路由；外接游戏走承载页 `/games/ext/:id`。
 *
 * 外接游戏没有自己的 `path`（它们是外部地址），房间会话由承载页持有，
 * 所以建房 / 匹配 / 加入都必须落到承载页上——否则会跳到 `null?player=…`。
 */
export function roomLaunchPath(
  game: Pick<CatalogGame, 'id' | 'kind' | 'path'>,
  playerName: string,
  params: { create?: boolean; match?: boolean; room?: string; max?: number } = {}
): RoomLaunch {
  const q = new URLSearchParams({ player: playerName })
  if (params.create) q.set('create', '1')
  if (params.match) q.set('match', '1')
  if (params.room) q.set('room', params.room)
  if (params.max != null) q.set('max', String(params.max))
  const external = game.kind === 'external'
  const base = external ? `/games/ext/${game.id}` : (game.path ?? `/games/${game.id}`)
  return { path: `${base}?${q.toString()}`, fullPage: external }
}

/** 卡片缩略图渐变（内联样式：目录颜色来自数据库，无法走 tailwind 静态类） */
export function artStyle(game: Pick<CatalogGame, 'color1' | 'color2'>): React.CSSProperties {
  return { background: `linear-gradient(135deg, ${game.color1}, ${game.color2})` }
}
