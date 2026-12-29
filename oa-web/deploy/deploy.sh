#!/usr/bin/env bash
# 用法：./deploy/deploy.sh user@192.168.1.50 /home/user/oa/web
# 先上传到 dist_new，再原子切换，保留上一版 dist_prev 便于回滚。
set -euo pipefail
HOST="${1:?用法: deploy.sh user@host /remote/web/dir}"
DIR="${2:?缺少远程目录}"

npm ci
npm run build
rsync -az --delete dist/ "$HOST:$DIR/dist_new/"
ssh "$HOST" "cd '$DIR' && rm -rf dist_prev && { [ -d dist ] && mv dist dist_prev || true; } && mv dist_new dist"
echo "已发布：$(date '+%F %T')（回滚：ssh $HOST 'cd $DIR && rm -rf dist && mv dist_prev dist'）"
