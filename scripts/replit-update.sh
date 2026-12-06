#!/bin/sh
# Update the Replit workspace from GitHub main, and apply database migrations only when the
# update brings database changes (files under drizzle/). Then click Republish.
#
# Why migrations matter here: Replit copies the Development Database's schema onto the
# Production Database when you publish, so new tables must exist in development first.
#
# "Database changes" means changes since the last migration that succeeded, not since the last
# pull. So if a migration fails, running this again retries it instead of saying there's
# nothing to do. The commit of the last successful migration is kept inside .git, which git
# never tracks.
set -e

marker="$(git rev-parse --git-dir)/buddy-last-migrated"

git pull --no-rebase --no-edit https://github.com/todezwood/BuddyAI.git main
head=$(git rev-parse HEAD)
last=$(cat "$marker" 2>/dev/null || true)

if [ -n "$last" ] && git cat-file -e "$last^{commit}" 2>/dev/null && git diff --quiet "$last" "$head" -- drizzle/; then
  echo "No database changes since the last migration. Skipping migration."
else
  echo "Applying database migrations to the development database..."
  npm run db:migrate
  echo "$head" > "$marker"
fi

echo "Done. Now click Republish."
