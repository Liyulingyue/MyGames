#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 把 PingpongGame 部署到 ModelScope 创空间（Studio）
#
# 用法：
#   scripts/deploy-studio.sh prepare            # 生成/刷新部署目录（不需要令牌）
#   scripts/deploy-studio.sh push               # 同步代码到创空间 Git 仓库
#   scripts/deploy-studio.sh deploy             # 触发部署
#   scripts/deploy-studio.sh logs [run|build]   # 拉取日志
#   scripts/deploy-studio.sh status             # 查看创空间状态
#   scripts/deploy-studio.sh visibility public  # 设为公开 / private
#   scripts/deploy-studio.sh all                # prepare + push + deploy + 轮询日志
#
# 环境变量：
#   MODELSCOPE_API_KEY   必填（https://modelscope.cn/my/myaccesstoken 获取）
#   MODELSCOPE_ENDPOINT  默认 https://modelscope.cn（国际站 www.modelscope.ai）
#   MS_REPO              owner/repo，默认 <你的用户名>/pingpong-3d
#   MS_TYPE              docker（默认，需要实名认证+阿里云绑定）| static（免实名，纯静态）
#   MS_VISIBILITY        private（默认）| public
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/PingpongGame"
MIRROR_ROOT="$ROOT/deploy"
MIRROR="$MIRROR_ROOT/pingpong-studio"

ENDPOINT="${MODELSCOPE_ENDPOINT:-https://modelscope.cn}"
ENDPOINT="${ENDPOINT%/}"
API="$ENDPOINT/openapi/v1"
TYPE="${MS_TYPE:-docker}"
VISIBILITY="${MS_VISIBILITY:-private}"

log()  { printf '\033[1;34m▸ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

need_key() {
  if [ -z "${MODELSCOPE_API_KEY:-}" ]; then
    # 每次 Bash 调用都是新 shell，环境变量不保留，所以也支持从文件读
    for f in "$ROOT/deploy/.ms_token" "$ROOT/.ms_token"; do
      if [ -f "$f" ]; then
        MODELSCOPE_API_KEY="$(tr -d '\r\n' < "$f")"
        export MODELSCOPE_API_KEY
        break
      fi
    done
  fi
  [ -n "${MODELSCOPE_API_KEY:-}" ] || die "缺少 MODELSCOPE_API_KEY：请 export，或把令牌写进 deploy/.ms_token（令牌见 https://modelscope.cn/my/myaccesstoken）"
}

api() { # api <METHOD> <PATH> [JSON_BODY]
  local method="$1" path="$2" body="${3:-}"
  local args=(-sS -X "$method" "$API$path" -H "Authorization: Bearer $MODELSCOPE_API_KEY")
  [ -n "$body" ] && args+=(-H "Content-Type: application/json" -d "$body")
  curl "${args[@]}"
}

api_ok() { # 校验 {"success":true,...}
  python -c "import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get('success') else 1)" \
    || die "接口调用失败：$(cat)"
}

owner_name() {
  api GET /users/me | python -c "import json,sys; print(json.load(sys.stdin)['data']['username'])"
}

repo_slug() { # ${owner}/${repo}
  if [ -n "${MS_REPO:-}" ]; then echo "$MS_REPO"; else echo "$(owner_name)/pingpong-3d"; fi
}

# ---------------------------------------------------------------------------
# prepare：生成部署目录
# ---------------------------------------------------------------------------
prepare() {
  [ -d "$SRC" ] || die "找不到 $SRC"
  log "生成部署目录：$MIRROR"

  rm -rf "$MIRROR"
  mkdir -p "$MIRROR"

  if [ "$TYPE" = "static" ]; then
    # 静态站点：本地先构建，产物即创空间根目录
    log "本地构建（npm ci + npm run build）…"
    ( cd "$SRC" && npm ci --no-audit --no-fund >/dev/null && npm run build )
    cp -R "$SRC/dist/." "$MIRROR/"
    [ -f "$SRC/README.studio.md" ] && cp "$SRC/README.studio.md" "$MIRROR/README.md"
  else
    # Docker：整份源码进仓库，平台侧构建
    # 注意：nginx.studio.conf 保持原名（Dockerfile.studio 里引用的就是它），不要重命名
    ( cd "$SRC" && find . -mindepth 1 -maxdepth 1 \
        ! -name node_modules ! -name dist ! -name .git ! -name '*.local' \
        ! -name docker-compose.yml ! -name .gitkeep \
        ! -name Dockerfile.studio ! -name README.studio.md ! -name nginx.conf \
        -exec cp -R {} "$MIRROR/" \; )
    cp "$SRC/Dockerfile.studio" "$MIRROR/Dockerfile"
    cp "$SRC/README.studio.md"  "$MIRROR/README.md"
  fi

  # docker 模式：产物由平台构建，不提交 dist / node_modules
  # static 模式：产物就是仓库内容，只排除日志
  if [ "$TYPE" = "static" ]; then
    printf '*.log\n' > "$MIRROR/.gitignore"
  else
    printf 'node_modules\ndist\n*.log\n' > "$MIRROR/.gitignore"
  fi

  log "部署目录就绪："
  ( cd "$MIRROR" && ls -A | sed 's/^/    /' )
}

# ---------------------------------------------------------------------------
# push：同步到创空间 Git 仓库
# ---------------------------------------------------------------------------
push() {
  need_key
  [ -d "$MIRROR" ] || prepare
  local slug; slug="$(repo_slug)"
  local owner="${slug%%/*}" repo="${slug##*/}"
  local host="${ENDPOINT#https://}"; host="${host#http://}"

  log "目标创空间：$slug（类型 $TYPE）"

  if api GET "/studios/$owner/$repo" >/dev/null 2>&1; then
    log "创空间已存在，跳过创建"
  else
    warn "创空间不存在，请先执行：scripts/deploy-studio.sh create $slug"
    return 1
  fi

  ( cd "$MIRROR" && \
    git init -q -b master 2>/dev/null || git init -q && git checkout -q -b master 2>/dev/null || true
    git config user.name  "${GIT_USER_NAME:-ModelScope Deploy}"
    git config user.email "${GIT_USER_EMAIL:-deploy@modelscope.cn}"
    git add -A
    git commit -q -m "Deploy to ModelScope Studio ($(date "+%Y-%m-%d %H:%M:%S"))" || true
    git remote remove modelscope 2>/dev/null || true
    git remote add modelscope "https://oauth2:${MODELSCOPE_API_KEY}@${host}/studios/${owner}/${repo}.git"
    git fetch -q modelscope master || true
    git merge -q modelscope/master --allow-unrelated-histories -m "Merge remote" || {
      git checkout --ours . 2>/dev/null || true
      git add -A && git commit -q -m "Resolve conflicts, keep local version" || true
    }
    git push -u modelscope master )
  log "代码已推送"
}

# ---------------------------------------------------------------------------
# create：创建创空间
# ---------------------------------------------------------------------------
create() {
  need_key
  local slug="${1:-$(repo_slug)}"
  local owner="${slug%%/*}" repo="${slug##*/}"

  log "查询可用配置…"
  api GET "/studios/sdk-versions?sdk_type=gradio" >/dev/null 2>&1 || true

  local body
  body=$(python - "$owner" "$repo" "$TYPE" "$VISIBILITY" <<'PY'
import json, sys
owner, repo, sdk_type, visibility = sys.argv[1:5]
b = {
    "owner": owner,
    "repo_name": repo,
    "sdk_type": sdk_type,
    "visibility": visibility,
    "display_name": "PingPong 3D · 体感乒乓球",
}
print(json.dumps(b, ensure_ascii=False))
PY
)
  log "创建创空间：$slug（sdk_type=$TYPE, visibility=$VISIBILITY）"
  api POST /studios "$body" | tee /tmp/ms_create.json | api_ok
  log "创建成功"
}

# ---------------------------------------------------------------------------
# deploy：触发部署
# ---------------------------------------------------------------------------
deploy() {
  need_key
  local slug; slug="$(repo_slug)"
  log "触发部署：$slug"
  api POST "/studios/$slug/deploy" | api_ok
  log "部署已触发"
}

# ---------------------------------------------------------------------------
# logs / status / visibility
# ---------------------------------------------------------------------------
logs() {
  need_key
  local slug; slug="$(repo_slug)"
  local kind="${1:-run}"
  api GET "/studios/$slug/logs/$kind"
}

status() {
  need_key
  local slug; slug="$(repo_slug)"
  api GET "/studios/$slug" | python -c "
import json,sys
d=json.load(sys.stdin).get('data',{})
for k in ('name','path','sdk_type','visibility','status','url','error_message','created_at','last_updated_at'):
    if k in d: print(f'{k:16} {d[k]}')
"
}

set_visibility() {
  need_key
  local slug; slug="$(repo_slug)"
  local v="${1:-public}"
  log "设置可见性：$v"
  api PATCH "/studios/$slug/settings" "{\"visibility\":\"$v\"}" | api_ok
}

wait_logs() {
  need_key
  local slug; slug="$(repo_slug)"
  local kind="${1:-run}"
  log "轮询 $kind 日志…"
  for i in $(seq 1 40); do
    local out; out="$(api GET "/studios/$slug/logs/$kind" || true)"
    echo "$out" | python -c "
import json,sys
try:
    d=json.load(sys.stdin).get('data') or {}
    logs=d.get('logs') if isinstance(d,dict) else d
    if isinstance(logs,list):
        for l in logs[-25:]:
            print(l.get('text') or l.get('message') or l)
    elif logs: print(logs)
except Exception: pass
" || true
    if echo "$out" | grep -qi "running\|success\|error\|failed"; then
      if echo "$out" | grep -qi "error\|failed"; then warn "日志里出现错误，停止轮询"; return 1; fi
    fi
    sleep 15
  done
}

case "${1:-}" in
  prepare)    prepare ;;
  create)     create "${2:-}" ;;
  push)       push ;;
  deploy)     deploy ;;
  logs)       logs "${2:-run}" ;;
  status)     status ;;
  visibility) set_visibility "${2:-public}" ;;
  all)        prepare && push && deploy && wait_logs "${2:-run}" && status ;;
  *) sed -n '2,22p' "$0"; exit 1 ;;
esac
