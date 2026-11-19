# PingPong 3D · 体感乒乓球（ModelScope 创空间版）

3D 第一人称体感乒乓球：摄像头捕捉身体动作控制球拍，快速挥动手腕完成击球，对手是分级 AI。
本目录是部署到 **ModelScope 创空间（Studio / Docker 类型）** 的版本。

## 在线体验

`https://modelscope.cn/studios/<owner>/<repo>`

- 体感模式需要浏览器允许摄像头（站点为 HTTPS，可直接授权）
- 摄像头不可用时自动回退到 **鼠标 / 键盘** 模式，无需任何权限即可试玩

## 本地开发

```bash
npm install
npm run dev        # http://localhost:5180
```

## 本地构建与容器运行

```bash
npm run build      # tsc --noEmit && vite build → dist/
docker build -t pingpong-studio .
docker run --rm -p 7860:7860 pingpong-studio
# → http://localhost:7860
```

> 容器监听 **7860**（ModelScope 创空间的强制端口），不是 80。

## 目录结构

```
.
├── Dockerfile.studio        # 创空间用的多阶段构建（node → nginx，7860）
├── nginx.studio.conf       # 创空间用的 nginx 配置（SPA 兜底 + gzip + 资源长缓存）
├── package.json
├── vite.config.ts          # base: './' —— 产物可挂在任意子路径下
├── index.html
├── src/
│   ├── core/               # 纯 TS 规则与物理，不依赖浏览器 / three
│   │   ├── ai.ts           # 对手 AI：预判落点、反应延迟、瞄准空档、8% 故意失误
│   │   ├── physics.ts      # 固定步长积分、落台/下网碰撞、弹道求解
│   │   └── game.ts         # 状态机 + 规则判定 + 计分
│   ├── render/             # Three.js 场景（球室 / 夜间球场）
│   ├── input/              # MediaPipe 姿态识别、挥拍检测、键盘 / 鼠标、音效合成
│   └── App.tsx             # React 外壳：主循环、HUD、设置
└── scripts/                # 无头模拟与回归测试（见下）
```

## 回归测试（无需浏览器）

```bash
npm run test:physics   # 610 组击球组合的过网判定
npm run test:input     # 左右方向、体感映射、挥拍检测
npm run test:game      # 停顿不锁球拍、高度跟随、挥拍/失分、辅助模式、球速
npm run test:view      # 取景：默认取景不变、显示尺寸不碰相机、滑块范围不崩
npm run sim -- 11 60 perfect 60 60   # 无头规则模拟
```

## 技术栈

Three.js · React 19 · TypeScript · Vite · MediaPipe Pose（浏览器端姿态识别）· WebAudio（实时合成音效）
