#!/bin/sh
# Deploy the checked-out commit to Cloud Run: build the image, migrate the database, release.
#   npm run deploy
# One-time setup (gcloud configuration "buddy", secrets, service account) is in the README.
# Never add `set -x`: the database URL passes through this script.
set -eu

PROJECT=buddyai-516820
REGION=us-west1
SERVICE=buddy
APP_URL=https://buddy-303987941016.us-west1.run.app
REPO=$REGION-docker.pkg.dev/$PROJECT/buddy/app

cd "$(git rev-parse --show-toplevel)"
export CLOUDSDK_ACTIVE_CONFIG_NAME=buddy

if [ "$(gcloud config get project 2>/dev/null)" != "$PROJECT" ]; then
  echo "gcloud configuration 'buddy' must point at project $PROJECT (see README, Deploy)." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or stash your changes first: the image is built from the working tree." >&2
  exit 1
fi

sha=$(git rev-parse --short HEAD)
image="$REPO:$sha"

echo "Building $image ..."
gcloud builds submit --config cloudbuild.yaml --region "$REGION" \
  --substitutions "_APP_URL=$APP_URL,_IMAGE=$image" .

echo "Applying database migrations ..."
url=$(gcloud secrets versions access latest --secret=database-url) || exit 1
if [ -z "$url" ]; then
  echo "The database-url secret is empty." >&2
  exit 1
fi
DATABASE_URL="$url" REQUIRE_DATABASE_URL=1 npm run db:migrate
unset url

echo "Releasing ..."
# Only the image changes; env vars, secrets and service flags stay as they are.
gcloud run deploy "$SERVICE" --image "$image" --region "$REGION" --quiet
# After a rollback, traffic stays pinned to the old revision until this runs.
gcloud run services update-traffic "$SERVICE" --to-latest --region "$REGION" --quiet

echo "Done: $APP_URL ($sha)"
