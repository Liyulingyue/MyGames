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
  /** 游戏模式：solo 单机 / multi 多人联机（能力声明） */
  mode?: 'solo' | 'multi'
  /** 多人模式最大人数（房间容量由服务端按此钳制） */
  maxPlayers?: number
  instructions?: string[]
  /** 审核状态：approved 已上架 / pending 待审核 / rejected 已驳回 */
  status?: string
  reviewNote?: string
  ownerUserId?: number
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

/** 内部游戏启动地址 */
export function launchPathOf(game: CatalogGame, playerName: string): string {
  const q = `player=${encodeURIComponent(playerName)}`
  return `${game.path}?${q}`
}

/** 卡片缩略图渐变（内联样式：目录颜色来自数据库，无法走 tailwind 静态类） */
export function artStyle(game: Pick<CatalogGame, 'color1' | 'color2'>): React.CSSProperties {
  return { background: `linear-gradient(135deg, ${game.color1}, ${game.color2})` }
}
