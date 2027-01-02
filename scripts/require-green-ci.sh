#!/usr/bin/env bash
# Wait for the CI run of one exact commit and fail unless it is green.
#
# docker-publish.yml calls this before it gives an image a release tag. The
# releases 1.13.0 to 1.13.4 were all published before the CI of their commit
# had finished, and the one for 1.13.0 then failed.
#
# Only runs on the commit itself count (push, or started by hand on a branch or
# tag). A pull request run tests a merge with main, which is another commit.
#
# Usage: GH_TOKEN=... GITHUB_REPOSITORY=owner/repo scripts/require-green-ci.sh <sha>
# SKIP_CI_REASON publishes without green CI and records why.

set -euo pipefail

SHA="${1:-}"
if [ -z "${SHA}" ]; then
  echo "usage: $0 <sha>" >&2
  exit 2
fi
POLL="${POLL_SECONDS:-30}"
APPEAR="${APPEAR_SECONDS:-300}"
LIMIT="${LIMIT_SECONDS:-4500}"

note() {
  echo "$1"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >> "${GITHUB_STEP_SUMMARY}"; fi
}

if [ -n "${SKIP_CI_REASON:-}" ]; then
  # One line, so the reason cannot add workflow commands of its own.
  REASON="$(printf '%s' "${SKIP_CI_REASON}" | tr '\r\n' '  ')"
  echo "::warning::Published without waiting for CI"
  note "Published ${SHA} without green CI. Started by ${GITHUB_ACTOR:-unknown}, reason: ${REASON}"
  exit 0
fi

fail() {
  echo "::error::$1" >&2
  cat >&2 <<MSG

Nothing was published. Make the CI of ${SHA} green, then run the failed jobs of
this workflow again:

  a failed or cancelled run : gh run rerun <run id> --failed
  no run for this commit    : gh workflow run ci.yml --ref <branch or tag>

To publish anyway, start this workflow by hand on the tag and say why:

  gh workflow run docker-publish.yml --ref <tag> -f tag=<tag> -f skip_ci_reason="..."
MSG
  exit 1
}

START="${SECONDS}"
while :; do
  ELAPSED=$((SECONDS - START))
  # Newest run first. A failed request counts as "no answer yet".
  RUN="$(gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${SHA}&per_page=50" \
    --jq '[.workflow_runs[] | select(.event == "push" or .event == "workflow_dispatch")]
          | sort_by(.created_at) | last | select(. != null)
          | "\(.status) \(.conclusion) \(.html_url)"')" || RUN="unknown"
  read -r STATUS CONCLUSION URL _ <<< "${RUN} - - -"

  case "${STATUS}" in
    completed)
      if [ "${CONCLUSION}" = "success" ]; then
        note "CI is green for ${SHA}: ${URL}"
        exit 0
      fi
      fail "CI of ${SHA} ended as ${CONCLUSION}: ${URL}"
      ;;
    -)
      if [ "${ELAPSED}" -ge "${APPEAR}" ]; then fail "There is no CI run for ${SHA}"; fi
      echo "No CI run for ${SHA} yet"
      ;;
    unknown) echo "GitHub did not answer, trying again" ;;
    *) echo "CI is ${STATUS}: ${URL}" ;;
  esac
  if [ "${ELAPSED}" -ge "${LIMIT}" ]; then fail "CI of ${SHA} did not finish in $((LIMIT / 60)) minutes"; fi
  sleep "${POLL}"
done
