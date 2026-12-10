#!/bin/sh
# 把 script/git-hooks/ 里的钩子复制到 Git 公共目录的 hooks/ 下。
# 公共目录由所有工作树共用，所以装一次，每个工作树（包括检出旧分支的）都生效。
# 用复制而不是软链接：工作树可能被移除，旧分支里也没有这些文件。
set -eu

here=$(cd "$(dirname "$0")" && pwd)
hooks=$(cd "$here" && cd "$(git rev-parse --git-common-dir)" && pwd)/hooks
marker="Parcours pre-push hook"

if configured=$(git -C "$here" config --get core.hooksPath); then
  echo "core.hooksPath 已设为 $configured，Git 不会读取 $hooks 里的钩子。先取消这个设置再安装。" >&2
  exit 1
fi

source="$here/git-hooks/pre-push"
target="$hooks/pre-push"
if [ -e "$target" ] && ! grep -q "$marker" "$target"; then
  echo "$target 已存在，而且不是本仓库的钩子。请先人工确认并移走它，再重新运行。" >&2
  exit 1
fi

mkdir -p "$hooks"
cp "$source" "$target"
chmod +x "$target"
echo "已安装：$target"

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "注意：本机还没有 gitleaks，钩子会拒绝所有带新提交的推送。安装：brew install gitleaks" >&2
fi
