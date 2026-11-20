/**
 * 账号状态：注册 / 登录 / 会话 / 登出。
 * 令牌存 localStorage，启动时用 /api/auth/me 校验恢复。
 */
import { create } from 'zustand'
import { useGameStore } from './gameStore'
import { makeGuestName } from '../../packages/game-sdk/src/index'

export interface AuthUser {
  id: number
  username: string
  is_admin?: boolean
}

interface AuthState {
  user: AuthUser | null
  token: string | null
  modalOpen: boolean
  openModal: () => void
  closeModal: () => void
  init: () => Promise<void>
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const TOKEN_KEY = 'mygames_token'

async function postJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const d = await r.json()
  if (!r.ok || d.ok === false) throw new Error(d.error ?? '请求失败')
  return d as T
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: localStorage.getItem(TOKEN_KEY),
  modalOpen: false,

  openModal: () => set({ modalOpen: true }),
  closeModal: () => set({ modalOpen: false }),

  init: async () => {
    const token = get().token
    if (!token) return
    try {
      const r = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      if (r.ok) {
        const d = await r.json()
        set({ user: d.user })
      } else {
        localStorage.removeItem(TOKEN_KEY)
        set({ token: null, user: null })
      }
    } catch {
      /* 网络错误时保留 token，下次再试 */
    }
  },

  login: async (username, password) => {
    const d = await postJson<{ token: string; user_id: number; username: string; is_admin?: boolean }>(
      '/api/auth/login',
      { username, password },
    )
    localStorage.setItem(TOKEN_KEY, d.token)
    set({
      token: d.token,
      user: { id: d.user_id, username: d.username, is_admin: d.is_admin === true },
      modalOpen: false,
    })
  },

  register: async (username, password) => {
    await postJson('/api/auth/register', { username, password })
    await get().login(username, password) // 注册成功即自动登录
  },

  logout: async () => {
    const token = get().token
    if (token) {
      try {
        await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      } catch {
        /* 忽略网络错误 */
      }
    }
    localStorage.removeItem(TOKEN_KEY)
    set({ token: null, user: null })
    // 退出后换一个游客临时名，避免旧账号名继续被冒用
    useGameStore.getState().setPlayerName(makeGuestName())
  },
}))
