// 平台组件库：只收大厅自身的 UI（页面骨架/导航/目录承载/房间域）。
// 内置游戏的共享运行时（Camera/游戏循环/音效等）在 src/games/kit/ —— 游戏侧。
export { default as Header } from './Header'
export { default as Layout } from './Layout'
export { default as GameDock } from './GameDock'
export { default as RoomLobbyPanel } from './RoomLobbyPanel'
