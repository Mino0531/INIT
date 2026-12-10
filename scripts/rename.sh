#!/usr/bin/env bash
# 동아리 이름과 배포 링크를 바꿉니다.
#
#   scripts/rename.sh "새 이름"                  페이지에 적힌 이름만 바꿉니다.
#   scripts/rename.sh "새 이름" 새-저장소-이름    이름을 바꾸고, GitHub 저장소 이름(= 배포 링크 주소)도 바꿉니다.
#
# 저장소 이름에는 영문, 숫자, 하이픈(-), 밑줄(_), 마침표(.)만 쓸 수 있습니다.
# 페이지 수정 내용은 자동으로 올라가지 않습니다. 확인한 뒤 직접 커밋하고 올리세요.
set -euo pipefail
cd "$(dirname "$0")/.."

NEW_NAME="${1:-}"
NEW_REPO="${2:-}"
if [ -z "$NEW_NAME" ]; then
  echo '사용법: scripts/rename.sh "새 이름" [새-저장소-이름]' >&2
  exit 1
fi
if [ -n "$NEW_REPO" ] && ! printf '%s' "$NEW_REPO" | grep -Eq '^[A-Za-z0-9._-]+$'; then
  echo "저장소 이름에는 영문, 숫자, 하이픈, 밑줄, 마침표만 쓸 수 있습니다: $NEW_REPO" >&2
  exit 1
fi

python3 - "$NEW_NAME" <<'PY'
import re, sys

path = 'site/index.html'
new_name = sys.argv[1].strip()
if not new_name or any(c in new_name for c in '"<>&'):
    sys.exit('이름에 " < > & 는 쓸 수 없습니다.')

html = open(path, encoding='utf-8').read()

def meta(key):
    m = re.search(r'<meta name="site:%s" content="([^"]*)">' % key, html)
    if not m:
        sys.exit('site/index.html에서 site:%s 줄을 찾지 못했습니다.' % key)
    return m.group(1)

old_name, old_topic = meta('name'), meta('topic')

# "이름은/이름는" 조사 고르기: 한글이고 받침이 있으면 '은', 아니면 '는'
last = new_name[-1]
is_hangul = '가' <= last <= '힣'
particle = '은' if is_hangul and (ord(last) - 0xAC00) % 28 else '는'
new_topic = new_name + particle

if old_name == new_name:
    print('이미 "%s"입니다. 페이지는 바꾸지 않았습니다.' % new_name)
else:
    count = html.count(old_name)
    html = html.replace(old_topic, new_topic).replace(old_name, new_name)
    open(path, 'w', encoding='utf-8').write(html)
    print('페이지의 "%s" %d곳을 "%s"(으)로 바꿨습니다.' % (old_name, count, new_name))
    if not is_hangul:
        print('영문 이름이라 조사를 "%s"로 넣었습니다. 읽었을 때 어색하면 site/index.html에서 직접 고치세요.' % new_topic)
PY

if [ -n "$NEW_REPO" ]; then
  gh repo rename "$NEW_REPO" --yes
fi

OWNER="$(gh repo view --json owner --jq '.owner.login' | tr '[:upper:]' '[:lower:]')"
REPO="$(gh repo view --json name --jq '.name')"
echo
echo "배포 링크: https://${OWNER}.github.io/${REPO}/"
echo "다음 할 일: 브라우저에서 site/index.html을 열어 확인한 뒤, 커밋하고 올리세요."
if [ -n "$NEW_REPO" ]; then
  echo "주의: 예전 배포 링크는 더 이상 열리지 않습니다. 새 링크를 다시 공유하세요."
fi
