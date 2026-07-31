#!/usr/bin/env bash
# Build and push Collabora + Go WOPI images to AWS ECR (linux/amd64).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

AWS_REGION="${AWS_REGION:-ap-south-1}"
AWS_ACCOUNT_ID="${AWS_ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text)}"
ECR="${ECR_REGISTRY:-${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com}"
RELEASE_TAG="${RELEASE_TAG:-$(date -u +%Y%m%d)-1}"
PUSH_LATEST="${PUSH_LATEST:-1}"

echo "==> Account:  $AWS_ACCOUNT_ID"
echo "==> Region:   $AWS_REGION"
echo "==> Registry: $ECR"
echo "==> Tag:      $RELEASE_TAG"

aws ecr describe-repositories --repository-names gramx/collabora --region "$AWS_REGION" >/dev/null 2>&1 ||
  aws ecr create-repository \
    --repository-name gramx/collabora \
    --image-scanning-configuration scanOnPush=true \
    --region "$AWS_REGION"

aws ecr describe-repositories --repository-names gramx/wopi-go --region "$AWS_REGION" >/dev/null 2>&1 ||
  aws ecr create-repository \
    --repository-name gramx/wopi-go \
    --image-scanning-configuration scanOnPush=true \
    --region "$AWS_REGION"

aws ecr get-login-password --region "$AWS_REGION" |
  docker login --username AWS --password-stdin "$ECR"

docker buildx create --name gramxbuilder --use >/dev/null 2>&1 || docker buildx use gramxbuilder

collabora_tags=(-t "$ECR/gramx/collabora:$RELEASE_TAG")
wopi_tags=(-t "$ECR/gramx/wopi-go:$RELEASE_TAG")
if [[ "$PUSH_LATEST" == "1" ]]; then
  collabora_tags+=(-t "$ECR/gramx/collabora:latest")
  wopi_tags+=(-t "$ECR/gramx/wopi-go:latest")
fi

echo "==> Building Collabora image"
docker buildx build \
  --platform linux/amd64 \
  -f Dockerfile \
  "${collabora_tags[@]}" \
  --push \
  .

echo "==> Building Go WOPI image"
docker buildx build \
  --platform linux/amd64 \
  -f wopi-demo-go/Dockerfile \
  "${wopi_tags[@]}" \
  --push \
  .

echo
echo "Pushed:"
echo "  $ECR/gramx/collabora:$RELEASE_TAG"
echo "  $ECR/gramx/wopi-go:$RELEASE_TAG"
echo
echo "Deploy with:"
echo "  RELEASE_TAG=$RELEASE_TAG AWS_ACCOUNT_ID=$AWS_ACCOUNT_ID AWS_REGION=$AWS_REGION"
echo "  docker compose -f docker-compose.deploy.yml --env-file .env.deploy up -d"
