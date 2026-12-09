#!/bin/sh
set -eu
case "${DM_PAPERS_SITE:-off}" in
  on|off) ;;
  *) echo 'DM_PAPERS_SITE must be on or off.' >&2; exit 1 ;;
esac
node /opt/draftmatter/deploy/production/public-config.mjs
exec "$@"
