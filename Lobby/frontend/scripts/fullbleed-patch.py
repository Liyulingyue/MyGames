# -*- coding: utf-8 -*-
"""一次性迁移：PoseCars / PoseMatch 全屏化 return 重写。用后即删。"""
import io

# ===== PoseCars =====
p = 'src/pages/games/PoseCars.tsx'
lines = io.open(p, encoding='utf-8', newline='').readlines()
start = next(i for i, l in enumerate(lines) if l.startswith('  return (') and i > 250)
end = next(i for i, l in enumerate(lines) if '</Layout>' in l and i > start)

new_return = """  return (
    <Layout>
      <Header title="🏎️ Pose Cars" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[#87CEEB]">
        <div className="absolute inset-0 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            width={400}
            height={600}
            className="h-full aspect-[2/3]"
          />
        </div>

        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          {([['pose', '📷 体感'], ['keyboard', '⌨️ 键盘']] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setControlMode(k)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] transition-all ${
                controlMode === k
                  ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
                  : 'bg-white text-gray-600 hover:translate-y-[-1px]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
            onPoseResult={handlePoseResult}
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头 · 双手方向盘</span>
          </div>
        </div>

        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {!gameStarted && (
          <GameStartPanel
            icon="🏎️"
            title="Pose Cars"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 键盘同样可以转向',
              '躲避对面来车，坚持越久分越高',
              '休闲模式来车更少更慢',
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
                { key: 'casual', label: '🌿 休闲', desc: '来车更少更慢' },
                { key: 'standard', label: '⚡ 标准', desc: '原始生成频率与车速' },
              ],
            }}
            onStart={() => startGame()}
            startLabel="开始游戏"
          />
        )}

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
    </Layout>
  )
}
"""

lines[start:end + 1] = [new_return]
io.open(p, 'w', encoding='utf-8', newline='').writelines(lines)
print('PoseCars full-bleed ok')

# ===== PoseMatch =====
p = 'src/pages/games/PoseMatch.tsx'
lines = io.open(p, encoding='utf-8', newline='').readlines()
start = next(i for i, l in enumerate(lines) if l.startswith('  return (') and i > 150)
end = next(i for i, l in enumerate(lines) if '</Layout>' in l and i > start)

new_return = """  return (
    <Layout>
      <Header title="🎯 Pose Match" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[#1a1a2e]">
        <div className="absolute inset-0 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            width={400}
            height={400}
            className="h-full aspect-square"
          />
        </div>

        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>
        <div className="absolute top-3 right-44 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)] text-center">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">TIME</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{timeLeft}s</p>
        </div>

        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          <span className="px-3.5 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white">
            📷 体感 · 摆出屏幕上的姿势
          </span>
        </div>

        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={true}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
            onPoseResult={handlePoseResult}
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头</span>
          </div>
        </div>

        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {!gameStarted && (
          <GameStartPanel
            icon="🎯"
            title="Pose Match"
            rules={[
              '摄像头捕捉你的身体姿态',
              '摆出屏幕目标姿势即可得分',
              '休闲模式匹配阈值降至 60%',
              '45 秒内尽可能多地匹配',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头姿态识别（本游戏核心玩法）', icon: '📷' },
            ]}
            mode="pose"
            onModeChange={() => {}}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '匹配阈值降至 60%，时长 45s' },
                { key: 'standard', label: '⚡ 标准', desc: '阈值 80%，时长 30s' },
              ],
            }}
            onStart={() => startGame()}
            startLabel="开始游戏"
          />
        )}

        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--brand)] font-extrabold text-3xl block mb-4">⏰ 时间到!</span>
              <span className="text-gray-800 text-xl block mb-6 font-bold">得分: {score}</span>
              <button onClick={startGame} className="btn-primary px-8 py-3 rounded-xl text-sm">
                再来一局
              </button>
            </div>
          </div>
        )}
      </main>
    </Layout>
  )
}
"""

lines[start:end + 1] = [new_return]
io.open(p, 'w', encoding='utf-8', newline='').writelines(lines)
print('PoseMatch full-bleed ok')
