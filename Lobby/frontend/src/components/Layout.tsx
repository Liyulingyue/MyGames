import { ReactNode, useEffect } from 'react'

interface LayoutProps {
  children: ReactNode
}

/**
 * 页面骨架：点阵纸底，可正常滚动。
 * 注意：根节点不再使用 overflow-hidden（旧版会裁掉长页面内容导致无法滚动），
 * 装饰层全部 fixed + pointer-events-none，不参与布局与滚动。
 */
export default function Layout({ children }: LayoutProps) {
  // 滚动期间给 body 挂 scrolling 类（挂起 hover 动效，消除滚动顿挫）
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      document.body.classList.add('scrolling')
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => document.body.classList.remove('scrolling'), 160)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (timer) clearTimeout(timer)
    }
  }, [])

  return (
    <div className="min-h-screen relative">
      <div className="bg-grid fixed inset-0 z-0 pointer-events-none" />

      <div className="relative z-10">{children}</div>
    </div>
  )
}
