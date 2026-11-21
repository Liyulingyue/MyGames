/**
 * 程序化音效（零资源，WebAudio 合成）—— 照抄体感乒乓的音效体验。
 * AudioContext 首次调用时创建（在用户点击「开始游戏」之后，符合浏览器自动播放策略）。
 */

let ctx: AudioContext | null = null
let muted = false

function ac(): AudioContext {
  if (!ctx) ctx = new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

export const sfx = {
  get muted() {
    return muted
  },
  setMuted(m: boolean) {
    muted = m
  },

  tone(freq: number, dur = 0.1, type: OscillatorType = 'square', vol = 0.12, delay = 0) {
    if (muted) return
    try {
      const c = ac()
      const o = c.createOscillator()
      const g = c.createGain()
      o.type = type
      o.frequency.value = freq
      g.gain.setValueAtTime(vol, c.currentTime + delay)
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + delay + dur)
      o.connect(g)
      g.connect(c.destination)
      o.start(c.currentTime + delay)
      o.stop(c.currentTime + delay + dur)
    } catch {
      /* 忽略 */
    }
  },

  /** 吃食物：上扬双音 */
  eat() {
    sfx.tone(660, 0.07, 'square', 0.12)
    sfx.tone(880, 0.09, 'square', 0.12, 0.06)
  },

  /** 撞车/死亡：低频锯齿 */
  crash() {
    sfx.tone(160, 0.25, 'sawtooth', 0.18)
    sfx.tone(110, 0.3, 'sawtooth', 0.14, 0.05)
  },

  /** 匹配成功：清脆双音 */
  match() {
    sfx.tone(523, 0.09, 'sine', 0.15)
    sfx.tone(784, 0.12, 'sine', 0.15, 0.08)
  },

  /** 得分：三角波 */
  score() {
    sfx.tone(659, 0.1, 'triangle', 0.15)
    sfx.tone(880, 0.14, 'triangle', 0.12, 0.1)
  },
}
