/**
 * games/kit —— 内置游戏共享运行时（游戏侧，非平台组件）。
 *
 * 边界：这里的一切只被 pages/games/ 下的游戏使用；
 * 平台（大厅/目录/Dock）不 import 本目录。
 * 基础性的代码与游戏跟随平台"开机自带"，但归属在游戏侧。
 */

export { default as Camera } from './Camera'
export { default as GameStartPanel } from './GameStartPanel'
export { startGameLoop, type GameLoopHandle } from './gameLoop'
export { sfx } from './sfx'
export { useMediaPipePose, type EngineInfo } from './useMediaPipePose'
export { type Direction } from './usePoseDetection'
export { useRoomSession, type RoomPhase, type StartRoomOptions } from './useRoomSession'
export {
  useScoreReport,
  reportScore,
  readScoreReportEnabled,
  writeScoreReportEnabled,
  type ScoreReportResult,
} from './scoreReport'
