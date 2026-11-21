import { useEffect, useRef, useState, useCallback } from 'react'
import { GameDock } from '../../components'
import { Camera, GameStartPanel, createMpSession, startGameLoop, sfx, type MpSession } from '../../games/kit'
import { SettingsRow, SettingsSlider, SettingsSeg, SettingsToggle } from './settings-ui'

/**
 * PoseSnake 3D —— Three.js 第一人称贪吃蛇（懒加载 three）。
 *
 * 连续转向（原 PoseSnake2 玩法的 3D 化）：蛇头匀速前进，体感/键盘控制转向率，
 * 吃发光果实变长，撞墙即止（标准难度撞自己也结束）。追尾镜头贴着蛇头，
 * 转向时能看到自己的身体甩出去；右下角小地图补全第一人称的方位感。
 * 推理在 Worker（useMediaPipePose），主循环固定步长（startGameLoop）。
 */

const ARENA_HALF = 22 // 场地半宽
const SPACING = 1.15 // 身体节间距
const START_BODY = 6
const MAX_BODY = 50
const FOOD_COUNT = 6
const STEP_MS = 1000 / 60

const C = {
  fog: 0xefe7d6,
  ground: 0xe9e0cc,
  grid: 0xd9d0bd,
  ink: 0x3a352c,
  snake: 0x22c55e,
  snakeHead: 0x4ade80,
  food: 0xc94f4f,
  foodGlow: 0x5a1208,
}
/** 联机蛇配色（0 号留给本机绿蛇，远端从 1 号起） */
const MP_COLORWAY = [0x4ade80, 0x5b54d6, 0xe8a33d, 0x4e9d8c, 0x8a7aa8]

interface PathPoint {
  x: number
  z: number
}
interface FoodSlot {
  mesh: import('three').Mesh
  x: number
  z: number
}

export default function PoseSnake3D() {
  const mountRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<HTMLCanvasElement>(null)

  const [score, setScore] = useState(0)
  const [gameStarted, setGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)
  const [mirrored] = useState(true)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])

  // —— 游戏状态（refs）——
  const headingRef = useRef(Math.PI) // 朝向角（弧度）
  const posXRef = useRef(0)
  const posZRef = useRef(8)
  const steerRef = useRef(0)
  const steerTargetRef = useRef(0)
  const scoreRef = useRef(0)
  const pathRef = useRef<PathPoint[]>([])
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)
  const clockRef = useRef(0)
  const lastKeyRef = useRef(0)
  /** 相机俯角控制：镜头高度（↑↓ 或设置面板调节） */
  const camHeightRef = useRef(3.6)
  const [camHeight, setCamHeight] = useState(3.6)
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    camHeightRef.current = camHeight
  }, [camHeight])

  // —— 联机（主机权威：主机模拟全场，快照 15Hz 下行；对端输入上行）——
  const [mpEnabled, setMpEnabled] = useState(false)
  const [mpStatus, setMpStatus] = useState<'idle' | 'connecting' | 'matched' | 'error'>('idle')
  /** 联机阶段：none=未开 / lobby=房间大厅（准备中） / playing=对局 */
  const [mpPhase, setMpPhase] = useState<'none' | 'lobby' | 'playing'>('none')
  const [mpRoom, setMpRoom] = useState<string | null>(null)
  const [mpCount, setMpCount] = useState(0)
  const [iAmHost, setIAmHost] = useState(false)
  const [lobbyPlayers, setLobbyPlayers] = useState<Array<{ id: string; name: string; ready: boolean }>>([])
  const [myReady, setMyReady] = useState(false)
  const readySetRef = useRef<Set<string>>(new Set())
  const mpRef = useRef<MpSession | null>(null)
  const isHostRef = useRef(false)
  const myNameRef = useRef('玩家')
  const inputTxRef = useRef(0)
  const snapTxRef = useRef(0)
  /** 远端蛇（非本机玩家）：id → 主机权威状态 */
  const remoteSnakesRef = useRef<Map<string, {
    name: string
    x: number
    z: number
    heading: number
    path: PathPoint[]
    score: number
    len: number
    colorIdx: number
    inputSteer: number
  }>>(new Map())
  const tubePoolRef = useRef<Map<string, import('three').Mesh>>(new Map())

  // —— Three.js refs ——
  const rendererRef = useRef<import('three').WebGLRenderer | null>(null)
  const cameraRef = useRef<import('three').PerspectiveCamera | null>(null)
  const sceneRef = useRef<import('three').Scene | null>(null)
  const headRef = useRef<import('three').Group | null>(null)
  const bodyTubeRef = useRef<import('three').Mesh | null>(null)
  const threeRef = useRef<typeof import('three') | null>(null)
  const foodsRef = useRef<FoodSlot[]>([])

  // ================= 3D 场景构建 =================
  useEffect(() => {
    let cancelled = false
    let cleanup: (() => void) | null = null

    ;(async () => {
      const THREE = await import('three')
      if (cancelled || !mountRef.current) return
      const mount = mountRef.current

      const scene = new THREE.Scene()
      scene.background = new THREE.Color(C.fog)
      scene.fog = new THREE.Fog(C.fog, 30, 110)

      const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 300)

      const renderer = new THREE.WebGLRenderer({ antialias: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(mount.clientWidth || 800, mount.clientHeight || 600)
      mount.appendChild(renderer.domElement)

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a5f, 1.15))
      const sun = new THREE.DirectionalLight(0xffffff, 1.4)
      sun.position.set(8, 14, 6)
      scene.add(sun)

      const lam = (color: number) => new THREE.MeshLambertMaterial({ color })
      const outline = (geo: import('three').BufferGeometry) =>
        new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), new THREE.LineBasicMaterial({ color: C.ink }))

      // 地面 + 网格
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2), lam(C.ground))
      floor.rotation.x = -Math.PI / 2
      scene.add(floor)
      const grid = new THREE.GridHelper(ARENA_HALF * 2, 22, C.grid, C.grid)
      grid.position.y = 0.02
      scene.add(grid)

      // 四面墨色围墙 + 奶油压顶
      const wallLen = ARENA_HALF * 2 + 1
      for (const [w, h, d, x, z] of [
        [wallLen, 1.5, 0.9, 0, -ARENA_HALF - 0.45],
        [wallLen, 1.5, 0.9, 0, ARENA_HALF + 0.45],
        [0.9, 1.5, wallLen, -ARENA_HALF - 0.45, 0],
        [0.9, 1.5, wallLen, ARENA_HALF + 0.45, 0],
      ] as Array<[number, number, number, number, number]>) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lam(C.ink))
        wall.position.set(x, h / 2, z)
        scene.add(wall)
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.12, d + 0.1), lam(0xfaf7f0))
        trim.position.set(x, h + 0.06, z)
        scene.add(trim)
      }

      // 蛇头（球 + 眼睛）
      const head = new THREE.Group()
      const headGeo = new THREE.SphereGeometry(0.95, 20, 14)
      const headMesh = new THREE.Mesh(headGeo, lam(C.snakeHead))
      headMesh.add(outline(headGeo))
      head.add(headMesh)
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), lam(0xffffff))
        eye.position.set(sx * 0.42, 0.28, 0.72)
        const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), lam(C.ink))
        pupil.position.set(0, 0, 0.16)
        eye.add(pupil)
        head.add(eye)
      }
      scene.add(head)

      // 身体：沿路径样条的连续圆管（每帧重建几何，不再是粒子串）
      const tube = new THREE.Mesh(new THREE.BufferGeometry(), lam(C.snake))
      tube.visible = false
      scene.add(tube)

      // 发光果实
      const foods: FoodSlot[] = []
      for (let i = 0; i < FOOD_COUNT; i++) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.8, 16, 12),
          new THREE.MeshLambertMaterial({ color: C.food, emissive: C.foodGlow })
        )
        scene.add(mesh)
        foods.push({ mesh, x: 0, z: 0 })
      }

      rendererRef.current = renderer
      cameraRef.current = camera
      sceneRef.current = scene
      headRef.current = head
      bodyTubeRef.current = tube
      threeRef.current = THREE
      foodsRef.current = foods

      const onResize = () => {
        const w = mount.clientWidth
        const h = mount.clientHeight
        if (!w || !h) return
        renderer.setSize(w, h)
        camera.aspect = w / h
        camera.updateProjectionMatrix()
      }
      window.addEventListener('resize', onResize)
      onResize()

      cleanup = () => {
        window.removeEventListener('resize', onResize)
        scene.traverse((obj) => {
          const mesh = obj as import('three').Mesh
          if (mesh.geometry) mesh.geometry.dispose()
          const m = mesh.material as import('three').Material | import('three').Material[] | undefined
          if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
          else m?.dispose()
        })
        renderer.dispose()
        if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement)
      }
    })()

    return () => {
      cancelled = true
      cleanup?.()
      rendererRef.current = null
      sceneRef.current = null
    }
  }, [])

  // ================= 游戏状态机 =================
  const spawnFood = useCallback((slot: FoodSlot) => {
    for (let tries = 0; tries < 40; tries++) {
      const x = (Math.random() * 2 - 1) * (ARENA_HALF - 4)
      const z = (Math.random() * 2 - 1) * (ARENA_HALF - 4)
      const dh = Math.hypot(x - posXRef.current, z - posZRef.current)
      if (dh > 8) {
        slot.x = x
        slot.z = z
        return
      }
    }
    slot.x = (Math.random() * 2 - 1) * (ARENA_HALF - 6)
    slot.z = (Math.random() * 2 - 1) * (ARENA_HALF - 6)
  }, [])

  const startGame = useCallback(() => {
    headingRef.current = Math.PI // 朝 -z 方向出发
    posXRef.current = 0
    posZRef.current = 8
    steerRef.current = 0
    steerTargetRef.current = 0
    scoreRef.current = 0
    pathRef.current = []
    gameStartedRef.current = true
    gameOverRef.current = false
    setScore(0)
    setGameOver(false)
    setGameStarted(true)
    for (const f of foodsRef.current) spawnFood(f)
  }, [spawnFood])

  const resetGame = useCallback(() => {
    gameStartedRef.current = false
    gameOverRef.current = false
    setScore(0)
    setGameOver(false)
    setGameStarted(false)
  }, [])

  // —— 房间大厅：准备 / 房主开局（哑中继：client ready 单播给房主，房主聚合广播）——
  const broadcastLobbyRef = useRef<(() => void) | null>(null)
  const beginMatchRef = useRef<(() => void) | null>(null)

  const broadcastLobby = useCallback(() => {
    const players = mpRef.current?.players() ?? []
    const list = players.map((p) => ({ id: p.id, name: p.name, ready: readySetRef.current.has(p.id) }))
    setLobbyPlayers(list)
    mpRef.current?.sendSnapshot({ t: 'lobby', players: list })
  }, [])
  broadcastLobbyRef.current = broadcastLobby

  const beginMatch = useCallback(() => {
    setMpPhase('playing')
    setMyReady(false)
    readySetRef.current.clear()
    setLobbyPlayers([])
    startGame()
  }, [startGame])
  beginMatchRef.current = beginMatch

  /** 房主：全员就绪后可开局 */
  const hostStart = useCallback(() => {
    if (!isHostRef.current) return
    const allReady = lobbyPlayers.length > 0 && lobbyPlayers.every((p) => p.ready)
    if (!allReady) return
    mpRef.current?.sendSnapshot({ t: 'start' })
    beginMatchRef.current?.()
  }, [lobbyPlayers])

  const toggleReady = useCallback(() => {
    const me = mpRef.current?.myId()
    if (!me) return
    const v = !myReady
    setMyReady(v)
    if (isHostRef.current) {
      if (v) readySetRef.current.add(me)
      else readySetRef.current.delete(me)
      broadcastLobby()
    } else {
      mpRef.current?.sendInput({ t: 'ready', v })
    }
  }, [myReady])

  // 房主在房间大厅阶段每秒广播一次大厅状态（覆盖刚进房漏包的玩家）
  useEffect(() => {
    if (mpPhase !== 'lobby' || !iAmHost) return
    const t = window.setInterval(() => broadcastLobbyRef.current?.(), 1000)
    return () => window.clearInterval(t)
  }, [mpPhase, iAmHost])

  // —— 联机会话：?room= 直连大厅房间，否则走匹配 ——
  const startMp = useCallback(() => {
    if (mpRef.current) return
    setMpStatus('connecting')
    const params = new URLSearchParams(window.location.search)
    myNameRef.current = params.get('player') || '玩家'
    const mp = createMpSession({
      gameId: 'pose-snake-2',
      playerName: myNameRef.current,
      roomId: params.get('room'),
      createRoom: params.get('create') === '1',
      maxPlayers: Number(params.get('max')) || 4,
    })
    mpRef.current = mp

    mp.onMatched((roomId) => {
      setMpRoom(roomId)
      setMpStatus('matched')
      setMpPhase('lobby')
    })
    mp.onPeers((players, host) => {
      isHostRef.current = host
      setIAmHost(host)
      setMpCount(players.length)
      // 同步远端蛇花名册：新玩家建槽，离开玩家移除
      const me = mp.myId()
      const nextMap = remoteSnakesRef.current
      const rebuilt = new Map<string, {
        name: string; x: number; z: number; heading: number
        path: PathPoint[]; score: number; len: number
        colorIdx: number; inputSteer: number
      }>()
      for (const p of players) {
        if (p.id === me) continue
        const prev = nextMap.get(p.id)
        rebuilt.set(p.id, prev ?? {
          name: p.name,
          x: (Math.random() * 2 - 1) * 10,
          z: (Math.random() * 2 - 1) * 10,
          heading: Math.random() * Math.PI * 2,
          path: [],
          score: 0,
          len: START_BODY,
          colorIdx: ((players.findIndex((q) => q.id === p.id) + 1) % MP_COLORWAY.length),
          inputSteer: 0,
        })
      }
      remoteSnakesRef.current = rebuilt
      // 房间大厅：修剪准备名单（离场玩家），本地刷新；主机向全员广播大厅状态
      const alive = new Set(players.map((p) => p.id))
      readySetRef.current = new Set([...readySetRef.current].filter((id) => alive.has(id)))
      setLobbyPlayers(players.map((p) => ({ id: p.id, name: p.name, ready: readySetRef.current.has(p.id) })))
      if (isHostRef.current) broadcastLobbyRef.current?.()
    })
    mp.onInput((from, payload) => {
      if (payload?.t === 'ready') {
        // 房主聚合准备状态（哑中继：client→host 单播，host 广播聚合结果）
        if (payload.v) readySetRef.current.add(from)
        else readySetRef.current.delete(from)
        broadcastLobbyRef.current?.()
        return
      }
      const rs = remoteSnakesRef.current.get(from)
      if (rs && payload?.t === 'steer') rs.inputSteer = Math.max(-0.35, Math.min(0.35, Number(payload.v) || 0))
    })
    mp.onSnapshot((snap) => {
      // 房间大厅状态（非主机）：玩家准备列表
      if (snap?.t === 'lobby') {
        setLobbyPlayers(snap.players ?? [])
        return
      }
      // 房主下令开局：全员同步进入对局
      if (snap?.t === 'start') {
        beginMatchRef.current?.()
        return
      }
      // 晚加入：房间对局已在进行 → 直接进场（不闲置在大厅）
      if (snap?.phase === 'playing' && !gameStartedRef.current) {
        beginMatchRef.current?.()
      }
      // 非主机：应用主机快照（远端蛇 + 果实 + 自己的分数）
      if (isHostRef.current) return
      const me = mpRef.current?.myId()
      const rebuilt = new Map<string, {
        name: string; x: number; z: number; heading: number
        path: PathPoint[]; score: number; len: number
        colorIdx: number; inputSteer: number
      }>()
      for (const s of snap.snakes ?? []) {
        if (s.id === me) {
          if (s.score !== scoreRef.current) { scoreRef.current = s.score; setScore(s.score) }
          continue
        }
        const prev = remoteSnakesRef.current.get(s.id)
        const path: PathPoint[] = []
        const trail: number[] = s.trail ?? []
        for (let i = 0; i + 1 < trail.length; i += 2) path.push({ x: trail[i], z: trail[i + 1] })
        rebuilt.set(s.id, {
          name: s.name, x: s.x, z: s.z, heading: s.h,
          path, score: s.score, len: s.len,
          colorIdx: s.colorIdx ?? 1, inputSteer: prev?.inputSteer ?? 0,
        })
      }
      remoteSnakesRef.current = rebuilt
      const foods = snap.foods ?? []
      foodsRef.current.forEach((f, i) => {
        const fd = foods[i]
        if (fd) { f.x = fd.x; f.z = fd.z }
      })
    })
    mp.onStatus((connected) => {
      if (!connected) setMpStatus((s) => (s === 'matched' ? 'error' : s))
    })
  }, [])

  // 卸载时断开联机会话
  useEffect(() => {
    return () => {
      mpRef.current?.dispose()
      mpRef.current = null
    }
  }, [])

  // ?room=（房间列表加入）/ ?create=1（大厅创建房间）：自动勾选联机并直接进入房间大厅
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('room') || params.get('create') === '1') {
      setMpEnabled(true)
      startMp()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handlePoseResult = useCallback((hasPerson: boolean, landmarks: any[] | null) => {
    // 键盘优先：刚用键盘转过向时，暂时忽略姿态结果（800ms 后体感接管）
    if (Date.now() - lastKeyRef.current < 800) return
    if (!hasPerson || !landmarks || landmarks.length < 17) {
      steerTargetRef.current = 0
      return
    }
    const leftWrist = landmarks[15]
    const rightWrist = landmarks[16]
    if (!leftWrist || !rightWrist) {
      steerTargetRef.current = 0
      return
    }
    const dx = rightWrist.x - leftWrist.x
    const dy = rightWrist.y - leftWrist.y
    const distance = Math.sqrt(dx * dx + dy * dy)

    // 双手合拢 = 开始游戏（仅单人；联机走房间大厅流程，不自动开局）
    if (distance < 0.08) {
      if (!mpRef.current && !gameStartedRef.current && !gameOverRef.current) startGame()
      steerTargetRef.current = 0
      return
    }
    const angle = Math.atan2(dy, dx) - Math.PI / 2
    steerTargetRef.current = Math.max(-0.35, Math.min(0.35, angle))
    if (!mpRef.current && !gameStartedRef.current && !gameOverRef.current && Math.abs(angle) > 0.2) startGame()
  }, [startGame])

  // ================= 固定步长模拟 =================
  const update = useCallback((dt: number) => {
    const scene = sceneRef.current
    if (!scene) return
    clockRef.current += dt

    // 待机时蛇在场里慢速遛弯（开始面板背后是活的），路径照常记录供圆管采样
    if (!gameStartedRef.current || gameOverRef.current) {
      headingRef.current += Math.sin(clockRef.current * 0.5) * 0.01
      const fx = Math.sin(headingRef.current)
      const fz = Math.cos(headingRef.current)
      posXRef.current = Math.max(-ARENA_HALF + 6, Math.min(ARENA_HALF - 6, posXRef.current + fx * 4 * dt))
      posZRef.current = Math.max(-ARENA_HALF + 6, Math.min(ARENA_HALF - 6, posZRef.current + fz * 4 * dt))
      const idlePath = pathRef.current
      idlePath.unshift({ x: posXRef.current, z: posZRef.current })
      if (idlePath.length > 400) idlePath.length = 400
      return
    }

    const casual = difficultyRef.current === 'casual'
    const speed = casual ? 7 : 11
    const turnRate = casual ? 2.2 : 2.8

    // 转向平滑 + 前进
    steerRef.current += (steerTargetRef.current - steerRef.current) * Math.min(1, 10 * dt)
    headingRef.current -= steerRef.current * turnRate * dt
    const fx = Math.sin(headingRef.current)
    const fz = Math.cos(headingRef.current)
    posXRef.current += fx * speed * dt
    posZRef.current += fz * speed * dt

    // 路径历史（身体节从历史中采样）
    const path = pathRef.current
    path.unshift({ x: posXRef.current, z: posZRef.current })
    const maxHistory = Math.ceil((MAX_BODY * SPACING) / (speed * dt)) + 20
    if (path.length > maxHistory) path.length = maxHistory

    // —— 联机模式：撞墙原地重生、主机权威模拟全场、快照/输入收发 ——
    const mp = mpRef.current
    if (mp) {
      // 撞墙原地重生（联机不结束）
      if (Math.abs(posXRef.current) > ARENA_HALF - 1.2 || Math.abs(posZRef.current) > ARENA_HALF - 1.2) {
        headingRef.current = Math.PI + (Math.random() - 0.5)
        posXRef.current = (Math.random() * 2 - 1) * 8
        posZRef.current = (Math.random() * 2 - 1) * 8
        path.length = 0
      }

      if (isHostRef.current) {
        // 主机：积分远端蛇（按其上行输入）
        for (const rs of remoteSnakesRef.current.values()) {
          rs.heading -= rs.inputSteer * turnRate * dt
          rs.x += Math.sin(rs.heading) * speed * dt
          rs.z += Math.cos(rs.heading) * speed * dt
          rs.path.unshift({ x: rs.x, z: rs.z })
          if (rs.path.length > 400) rs.path.length = 400
          if (Math.abs(rs.x) > ARENA_HALF - 1.2 || Math.abs(rs.z) > ARENA_HALF - 1.2) {
            rs.heading = Math.random() * Math.PI * 2
            rs.x = (Math.random() * 2 - 1) * 8
            rs.z = (Math.random() * 2 - 1) * 8
            rs.path.length = 0
          }
        }
        // 主机：全场吃果实判定（我的蛇 + 远端蛇）
        for (const f of foodsRef.current) {
          if (Math.hypot(f.x - posXRef.current, f.z - posZRef.current) < 1.6) {
            scoreRef.current += 1
            setScore(scoreRef.current)
            sfx.eat()
            spawnFood(f)
          }
          for (const rs of remoteSnakesRef.current.values()) {
            if (Math.hypot(f.x - rs.x, f.z - rs.z) < 1.6) {
              rs.score += 1
              spawnFood(f)
            }
          }
        }
        // 快照下行 15Hz：所有蛇（粗路径）+ 果实
        snapTxRef.current += dt * 1000
        if (snapTxRef.current >= 66) {
          snapTxRef.current = 0
          const stepDist = speed * dt
          const encode = (trail: PathPoint[], len: number) => {
            const maxIdx2 = Math.min(trail.length - 1, Math.ceil((len * SPACING + 1.4) / stepDist))
            const out: number[] = []
            for (let i = 0; i <= maxIdx2; i += 3) out.push(+trail[i].x.toFixed(2), +trail[i].z.toFixed(2))
            return out
          }
          const snakes = [
            {
              id: mp.myId(), name: myNameRef.current, score: scoreRef.current,
              len: Math.min(START_BODY + scoreRef.current * 2, MAX_BODY),
              x: +posXRef.current.toFixed(2), z: +posZRef.current.toFixed(2),
              h: +headingRef.current.toFixed(3), colorIdx: 0,
              trail: encode(path, Math.min(START_BODY + scoreRef.current * 2, MAX_BODY)),
            },
            ...Array.from(remoteSnakesRef.current.entries()).map(([id, rs], idx) => ({
              id, name: rs.name, score: rs.score, len: rs.len,
              x: +rs.x.toFixed(2), z: +rs.z.toFixed(2),
              h: +rs.heading.toFixed(3), colorIdx: rs.colorIdx || ((idx + 1) % MP_COLORWAY.length),
              trail: encode(rs.path, rs.len),
            })),
          ]
          mp.sendSnapshot({
            phase: 'playing',
            snakes,
            foods: foodsRef.current.map((f) => ({ x: +f.x.toFixed(2), z: +f.z.toFixed(2) })),
          })
        }
      } else {
        // 非主机：转向输入上行 20Hz
        inputTxRef.current += dt * 1000
        if (inputTxRef.current >= 50) {
          inputTxRef.current = 0
          mp.sendInput({ t: 'steer', v: +steerTargetRef.current.toFixed(3) })
        }
      }
      return // 联机分支接管：跳过单人结束/吃果实/自撞逻辑
    }

    // 撞墙
    if (
      Math.abs(posXRef.current) > ARENA_HALF - 1.2 ||
      Math.abs(posZRef.current) > ARENA_HALF - 1.2
    ) {
      gameOverRef.current = true
      setGameOver(true)
      sfx.crash()
      return
    }

    // 吃果实
    for (const f of foodsRef.current) {
      if (Math.hypot(f.x - posXRef.current, f.z - posZRef.current) < 1.6) {
        scoreRef.current += 1
        setScore(scoreRef.current)
        sfx.eat()
        spawnFood(f)
      }
    }

    // 自撞（标准难度）：跳过脖颈段
    if (!casual) {
      const bodyCount = Math.min(START_BODY + scoreRef.current * 2, MAX_BODY)
      const stepDist = speed * dt
      for (let i = 8; i < bodyCount; i++) {
        const p = path[Math.min(path.length - 1, Math.round((i * SPACING) / stepDist))]
        if (!p) break
        if (Math.hypot(p.x - posXRef.current, p.z - posZRef.current) < 1.4) {
          gameOverRef.current = true
          setGameOver(true)
          sfx.crash()
          return
        }
      }
    }
  }, [spawnFood])

  // ================= 渲染（追尾镜头 + 小地图）=================
  const render = useCallback(() => {
    const renderer = rendererRef.current
    const camera = cameraRef.current
    const head = headRef.current
    if (!renderer || !camera || !head) return

    const casual = difficultyRef.current === 'casual'
    const heading = headingRef.current
    const hx = posXRef.current
    const hz = posZRef.current
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const steer = steerRef.current

    // 蛇头贴地 + 朝向
    head.position.set(hx, 0.95, hz)
    head.rotation.y = heading

    // 身体：路径历史 → CatmullRom 样条 → 连续圆管（每帧重建几何）
    const path = pathRef.current
    const playing = gameStartedRef.current && !gameOverRef.current
    const bodyCount = playing ? Math.min(START_BODY + scoreRef.current * 2, MAX_BODY) : Math.min(START_BODY, MAX_BODY)
    const stepDist = (casual ? 7 : 11) * (STEP_MS / 1000)
    const T = threeRef.current
    const tube = bodyTubeRef.current
    if (T && tube) {
      if (path.length >= 3) {
        const bodyLen = bodyCount * SPACING
        const maxIdx = Math.min(path.length - 1, Math.ceil((bodyLen + 1.4) / stepDist))
        const pts: import('three').Vector3[] = []
        for (let i = 0; i <= maxIdx; i += 2) {
          const p = path[i]
          pts.push(new T.Vector3(p.x, 0.8, p.z))
        }
        if (pts.length >= 2) {
          const curve = new T.CatmullRomCurve3(pts)
          const segs = Math.min(120, Math.max(16, pts.length * 2))
          const RADIAL = 10
          const geo = new T.TubeGeometry(curve, segs, 0.78, RADIAL, false)
          // 尾尖渐细：60% 处开始向尾部平滑收窄（逐环向环心收缩，尖端约剩 1/5 半径）
          const pos = geo.attributes.position as import('three').BufferAttribute
          const rings = segs + 1
          for (let ring = 0; ring < rings; ring++) {
            const t = ring / segs // 0=蛇头, 1=尾尖
            const f = t < 0.6 ? 1 : 1 - 0.8 * Math.pow((t - 0.6) / 0.4, 1.5)
            if (f === 1) continue
            let cx = 0, cy = 0, cz = 0
            for (let k = 0; k <= RADIAL; k++) {
              const idx = ring * (RADIAL + 1) + k
              cx += pos.getX(idx); cy += pos.getY(idx); cz += pos.getZ(idx)
            }
            cx /= RADIAL + 1; cy /= RADIAL + 1; cz /= RADIAL + 1
            for (let k = 0; k <= RADIAL; k++) {
              const idx = ring * (RADIAL + 1) + k
              pos.setXYZ(idx, cx + (pos.getX(idx) - cx) * f, cy + (pos.getY(idx) - cy) * f, cz + (pos.getZ(idx) - cz) * f)
            }
          }
          pos.needsUpdate = true
          tube.geometry.dispose()
          tube.geometry = geo
          tube.visible = true
        } else {
          tube.visible = false
        }
      } else {
        tube.visible = false
      }
    }

    // —— 联机：远端蛇圆管（主机=本地积分轨迹；客机=快照轨迹）——
    if (T) {
      for (const [id, rs] of remoteSnakesRef.current) {
        let mesh = tubePoolRef.current.get(id)
        if (!mesh) {
          mesh = new T.Mesh(new T.BufferGeometry(), new T.MeshLambertMaterial({ color: MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length] }))
          mesh.visible = false
          sceneRef.current!.add(mesh)
          tubePoolRef.current.set(id, mesh)
        }
        const mat = mesh.material as import('three').MeshLambertMaterial
        if (mat.color.getHex() !== MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length]) {
          mat.color.setHex(MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length])
        }
        if (rs.path.length >= 2) {
          const pts = rs.path.filter((_, i) => i % 2 === 0).map((p) => new T.Vector3(p.x, 0.8, p.z))
          const curve = new T.CatmullRomCurve3(pts)
          const segs = Math.min(80, Math.max(10, pts.length * 2))
          mesh.geometry.dispose()
          mesh.geometry = new T.TubeGeometry(curve, segs, 0.72, 8, false)
          mesh.visible = true
        } else {
          mesh.visible = false
        }
      }
      // 离场玩家：回收管子
      for (const [id, mesh] of tubePoolRef.current) {
        if (!remoteSnakesRef.current.has(id)) {
          mesh.geometry.dispose()
          sceneRef.current!.remove(mesh)
          tubePoolRef.current.delete(id)
        }
      }
    }

    // 果实：悬浮旋转
    const t = clockRef.current
    for (let i = 0; i < foodsRef.current.length; i++) {
      const f = foodsRef.current[i]
      f.mesh.position.set(f.x, 1 + Math.sin(t * 2.2 + i * 1.3) * 0.18, f.z)
      f.mesh.rotation.y = t * 1.5 + i
    }

    // 追尾镜头：高度玩家可调（越过身体），看向蛇头前方；转向侧倾 + 游动起伏
    camera.position.set(hx - fx * 5.2, camHeightRef.current + Math.sin(t * 8) * 0.06, hz - fz * 5.2)
    camera.lookAt(hx + fx * 8, 0.3, hz + fz * 8)
    camera.rotateZ(-steer * 0.08)

    renderer.render(sceneRef.current!, camera)

    // 小地图（右下角）：场地 + 果实 + 身体 + 蛇头朝向
    const map = mapRef.current
    const ctx = map?.getContext('2d')
    if (map && ctx) {
      const S = map.width
      const toMap = (wx: number, wz: number): [number, number] => [
        ((wx + ARENA_HALF) / (ARENA_HALF * 2)) * S,
        ((wz + ARENA_HALF) / (ARENA_HALF * 2)) * S,
      ]
      ctx.clearRect(0, 0, S, S)
      ctx.fillStyle = 'rgba(250,247,240,0.92)'
      ctx.fillRect(0, 0, S, S)
      ctx.strokeStyle = '#3a352c'
      ctx.lineWidth = 2
      ctx.strokeRect(1, 1, S - 2, S - 2)
      ctx.fillStyle = '#c94f4f'
      for (const f of foodsRef.current) {
        const [mx, my] = toMap(f.x, f.z)
        ctx.beginPath()
        ctx.arc(mx, my, 3, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = '#22c55e'
      {
        const bodyLen = (playing ? Math.min(START_BODY + scoreRef.current * 2, MAX_BODY) : START_BODY) * SPACING
        const maxIdx = Math.min(path.length - 1, Math.ceil(bodyLen / stepDist))
        for (let i = 0; i <= maxIdx; i += 4) {
          const p = path[i]
          const [mx, my] = toMap(p.x, p.z)
          ctx.fillRect(mx - 1.5, my - 1.5, 3, 3)
        }
      }
      // 联机：远端蛇轨迹（各自配色）
      for (const [, rs] of remoteSnakesRef.current) {
        ctx.fillStyle = '#' + MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length].toString(16).padStart(6, '0')
        for (let i = 0; i < rs.path.length; i += 6) {
          const p = rs.path[i]
          const [mx, my] = toMap(p.x, p.z)
          ctx.fillRect(mx - 1.5, my - 1.5, 3, 3)
        }
      }
      const [hx2, hz2] = toMap(hx, hz)
      ctx.fillStyle = '#e8a33d'
      ctx.save()
      ctx.translate(hx2, hz2)
      ctx.rotate(Math.PI - Math.atan2(fz, fx))
      ctx.beginPath()
      ctx.moveTo(0, -6)
      ctx.lineTo(4.5, 5)
      ctx.lineTo(-4.5, 5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }, [])

  // 固定步长主循环（乒乓同款）
  useEffect(() => {
    return startGameLoop({
      getStepMs: () => STEP_MS,
      update: () => update(STEP_MS / 1000),
      render,
    })
  }, [update, render])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    lastKeyRef.current = Date.now()
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      steerTargetRef.current = -0.35
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      steerTargetRef.current = 0.35
    } else if (e.key === 'ArrowUp') {
      // 抬高镜头：俯角更陡，更不易晕 3D
      camHeightRef.current = Math.min(6.0, camHeightRef.current + 0.3)
      setCamHeight(camHeightRef.current)
    } else if (e.key === 'ArrowDown') {
      // 压低镜头：贴蛇背更刺激
      camHeightRef.current = Math.max(2.2, camHeightRef.current - 0.3)
      setCamHeight(camHeightRef.current)
    } else if (e.key === ' ') {
      steerTargetRef.current = 0
    }
  }, [])

  const handleKeyUp = useCallback((e: KeyboardEvent) => {
    if (['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].includes(e.key)) {
      steerTargetRef.current = 0
    }
  }, [])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [handleKeyDown, handleKeyUp])

  // ⚙️ 设置面板（挂在 GameDock 弹层中，对局中实时生效）
  const settingsNode = (
    <>
      <SettingsSlider
        label="镜头高度"
        value={camHeight}
        min={2.2}
        max={6.0}
        step={0.1}
        onChange={setCamHeight}
        format={(v) => `${v.toFixed(1)}m`}
      />
      <SettingsRow label="音效">
        <SettingsToggle
          checked={!muted}
          onChange={(v) => {
            setMuted(!v)
            sfx.setMuted(!v)
          }}
        />
      </SettingsRow>
      <SettingsRow label="操控">
        <SettingsSeg
          value={controlMode}
          options={[['pose', '📷 体感'], ['keyboard', '⌨️ 键盘']]}
          onChange={(v) => setControlMode(v as 'pose' | 'keyboard')}
        />
      </SettingsRow>
      <SettingsRow label="难度">
        <SettingsSeg
          value={difficulty}
          options={[['casual', '🌿 休闲'], ['standard', '⚡ 标准']]}
          onChange={(v) => setDifficulty(v as 'casual' | 'standard')}
        />
      </SettingsRow>
    </>
  )

  return (
    <>
      <GameDock title="🐍 PoseSnake 3D" settings={settingsNode} />

      <main className="relative h-screen w-full overflow-hidden bg-[var(--paper)]">
        {/* 3D 舞台 */}
        <div ref={mountRef} className="absolute inset-0" />

        {/* HUD：得分 */}
        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

        {/* PIP 摄像头 */}
        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode="overlay"
            onPoseResult={handlePoseResult}
            compact
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 双手握方向盘 · 倾斜转向</span>
          </div>
        </div>

        {/* 小地图 */}
        <canvas
          ref={mapRef}
          width={132}
          height={132}
          className="absolute bottom-3 right-4 z-20 rounded-xl border-2 border-[var(--ink)] shadow-[3px_3px_0_var(--ink)]"
        />

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20 flex items-center gap-2 flex-wrap">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
          <span className="tag">👁 ↑ / ↓ 调俯角</span>
          {mpRoom && gameStarted && (
            <span className="tag">
              🌐 房间 {mpRoom.slice(0, 6)} · {mpCount} 人 · {iAmHost ? '主机' : '客机'}
            </span>
          )}
        </div>

        {/* 开始面板 */}
        {/* 房间大厅：准备 → 房主开局 */}
        {mpPhase === 'lobby' && !gameStarted && (
          <div
            className="absolute inset-0 z-20 overflow-y-auto flex items-center justify-center p-6"
            style={{ backgroundColor: 'rgba(250, 247, 240, 0.96)' }}
          >
            <div className="w-full max-w-md bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] p-6 modal-in">
              <div className="flex items-center justify-between mb-1">
                <h2 className="text-xl font-extrabold">🌐 房间大厅</h2>
                <span className="tag">房间 {mpRoom?.slice(0, 6)}</span>
              </div>
              <p className="text-[11px] text-gray-400 font-bold mb-4">
                PoseSnake 3D · {iAmHost ? '你是房主 👑' : '等待房主开局'}
              </p>
              <ul className="space-y-2 mb-5">
                {lobbyPlayers.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between px-3 py-2.5 rounded-xl border-2 border-[var(--paper)]"
                  >
                    <span className="text-sm font-bold text-gray-800">
                      {p.name}
                      {p.id === mpRef.current?.myId() && (
                        <span className="text-[10px] font-extrabold text-[var(--brand)] ml-1">（你）</span>
                      )}
                      {p.id === lobbyPlayers[0]?.id && <span className="ml-1">👑</span>}
                    </span>
                    <span
                      className={`text-xs font-extrabold px-2 py-0.5 rounded-lg border-2 border-[var(--ink)] ${
                        p.ready ? 'bg-[#dcfce7] text-gray-800' : 'bg-white text-gray-400'
                      }`}
                    >
                      {p.ready ? '✓ 已准备' : '未准备'}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={toggleReady}
                  className={myReady ? 'btn-secondary w-full py-3 rounded-2xl text-sm' : 'btn-primary w-full py-3 rounded-2xl text-sm'}
                >
                  {myReady ? '取消准备' : '✓ 准备'}
                </button>
                {iAmHost ? (
                  <button
                    onClick={hostStart}
                    disabled={!(lobbyPlayers.length > 0 && lobbyPlayers.every((p) => p.ready))}
                    className={`w-full py-3 rounded-2xl text-sm font-extrabold border-2 border-[var(--ink)] transition-all ${
                      lobbyPlayers.length > 0 && lobbyPlayers.every((p) => p.ready)
                        ? 'btn-primary'
                        : 'bg-white text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    🚀 开局
                  </button>
                ) : (
                  <div className="w-full py-3 rounded-2xl text-sm font-extrabold border-2 border-[var(--paper)] text-gray-400 text-center">
                    等待所有人准备
                  </div>
                )}
              </div>
              <p className="text-[11px] text-gray-400 mt-4 text-center font-bold">
                {iAmHost
                  ? '全员准备后即可开局 · 房间已出现在大厅列表，其他人可加入'
                  : '你已准备就绪——等待房主按下开局'}
              </p>
            </div>
          </div>
        )}

        {mpPhase !== 'lobby' && !gameStarted && (
          <GameStartPanel
            icon="🐍"
            title="PoseSnake 3D"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 转向，↑ / ↓ 调整镜头俯角（晕 3D 可调高）',
              '吃发光果实变长，右下角小地图帮你找方向',
              '单人：撞墙结束；联机：撞墙原地重生，多条蛇同场抢果实',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头捕捉双手角度', icon: '📷' },
              { key: 'keyboard', label: '⌨️ 键盘', desc: '← → / A D 转向', icon: '⌨️' },
            ]}
            mode={controlMode}
            onModeChange={(m) => setControlMode(m as 'pose' | 'keyboard')}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '蛇速较慢，可穿过自己身体' },
                { key: 'standard', label: '⚡ 标准', desc: '蛇速更快，自撞即结束' },
              ],
            }}
            onStart={() => {
              if (mpEnabled) {
                // 联机：进入房间大厅（准备 → 房主开局），不直接开局
                startMp()
                setMpPhase('lobby')
              } else {
                startGame()
              }
            }}
            startLabel={mpEnabled ? '创建房间 / 快速匹配' : '开始游戏'}
            extra={
              <button
                onClick={() => setMpEnabled((v) => !v)}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl border-2 border-[var(--ink)] transition-all ${
                  mpEnabled
                    ? 'bg-[var(--ink)] text-white shadow-[3px_3px_0_var(--ink)]'
                    : 'bg-white text-gray-700 hover:translate-y-[-1px]'
                }`}
              >
                <span className="text-sm font-extrabold">🌐 联机对战（大厅房间）</span>
                <span className="text-xs font-extrabold">
                  {mpStatus === 'connecting'
                    ? '连接中…'
                    : mpStatus === 'error'
                      ? '连接失败'
                      : mpStatus === 'matched'
                        ? `已连 ${mpCount} 人`
                        : mpEnabled
                          ? '已开启'
                          : '关闭'}
                </span>
              </button>
            }
          />
        )}

        {/* 结束覆盖 */}
        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--bad)] font-extrabold text-3xl block mb-4">撞车了!</span>
              <span className="text-gray-800 text-xl block mb-6 font-bold">得分: {score}</span>
              <button onClick={resetGame} className="btn-primary px-8 py-3 rounded-xl text-sm">
                重新开始
              </button>
            </div>
          </div>
        )}
      </main>
    </>
  )
}
