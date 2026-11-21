import { useEffect } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import GameList from './pages/GameList'
import LobbyHub from './pages/LobbyHub'
import GameDetail from './pages/GameDetail'
import SubmitGame from './pages/SubmitGame'
import UserCenter from './pages/UserCenter'
import Developer from './pages/Developer'
import AdminReview from './pages/AdminReview'
import SnakeArena from './pages/games/SnakeArena'
import ExternalGameHost from './pages/games/ExternalGameHost'
import { useCatalog } from './games/catalog'
import PoseSnake1 from './pages/games/PoseSnake1'
import PoseSnake2 from './pages/games/PoseSnake2'
import PoseMatch from './pages/games/PoseMatch'
import PoseCars from './pages/games/PoseCars'
import RLBattle from './pages/games/RLBattle'

export default function App() {
  // 目录是全站数据：启动即加载，任意直达路由（详情/外接页）都能拿到
  const load = useCatalog((s) => s.load)
  useEffect(() => {
    load()
  }, [load])

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<GameList />} />
        <Route path="/lobby" element={<LobbyHub />} />
        <Route path="/game/:id" element={<GameDetail />} />
        <Route path="/submit-game" element={<SubmitGame />} />
        <Route path="/account" element={<UserCenter />} />
        <Route path="/developer" element={<Developer />} />
        <Route path="/admin" element={<AdminReview />} />
        <Route path="/admin" element={<AdminReview />} />
        <Route path="/games/snake-arena" element={<SnakeArena />} />
        <Route path="/games/ext/:id" element={<ExternalGameHost />} />
        <Route path="/games/pose-snake" element={<PoseSnake1 />} />
        <Route path="/games/pose-snake-2" element={<PoseSnake2 />} />
        <Route path="/games/pose-match" element={<PoseMatch />} />
        <Route path="/games/pose-cars" element={<PoseCars />} />
        <Route path="/games/rl-battle" element={<RLBattle />} />
      </Routes>
    </BrowserRouter>
  )
}
