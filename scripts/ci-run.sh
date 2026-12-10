#!/usr/bin/env bash
# Runs a deploy command; on failure, turns the last lines of its output into a GitHub annotation
# so the reason shows on the run summary (and through the checks API) without opening the logs.
step="$1"; shift
out=$("$@" 2>&1); code=$?
echo "$out"
if [ $code -ne 0 ]; then
  msg=$(echo "$out" | grep -v '^\s*$' | tail -8 | tr '\n' ' ' | sed 's/%/%25/g' | cut -c1-900)
  echo "::error title=${step} failed::${msg}"
  exit $code
fi
