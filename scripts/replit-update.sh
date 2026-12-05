#!/bin/sh
# Update the Replit workspace from GitHub main, and apply database migrations only when the
# update brings database changes (files under drizzle/). Then click Republish.
#
# Why migrations matter here: Replit copies the Development Database's schema onto the
# Production Database when you publish, so new tables must exist in development first.
set -e

before=$(git rev-parse HEAD)
git pull --no-rebase --no-edit https://github.com/todezwood/BuddyAI.git main
after=$(git rev-parse HEAD)

if [ "$before" = "$after" ]; then
  echo "Already up to date. Nothing to migrate."
elif git diff --quiet "$before" "$after" -- drizzle/; then
  echo "No database changes in this update. Skipping migration."
else
  echo "This update changes the database. Applying migrations to the development database..."
  npm run db:migrate
fi

echo "Done. Now click Republish."
