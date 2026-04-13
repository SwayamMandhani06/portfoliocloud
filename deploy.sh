#!/bin/bash
# ──────────────────────────────────────────────────────────────
# deploy.sh — PortfolioCloud v2 EC2 Deployment Script
# Supports both Ubuntu 22.04 and Amazon Linux 2023.
# Requires: Node.js 20+, npm, pm2
# ──────────────────────────────────────────────────────────────

set -e  # Exit immediately on error

# ── Detect OS ────────────────────────────────────────────────
if [ -f /etc/os-release ]; then
  . /etc/os-release
  OS_ID=$ID
else
  OS_ID="unknown"
fi

echo "==> [1/6] Detected OS: ${OS_ID}"

if [ "$OS_ID" = "ubuntu" ] || [ "$OS_ID" = "debian" ]; then
  echo "==> [1/6] Updating packages (apt-get)..."
  sudo apt-get update -y && sudo apt-get upgrade -y

  echo "==> [2/6] Installing Node.js 20 (NodeSource)..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs

elif [ "$OS_ID" = "amzn" ] || [ "$OS_ID" = "fedora" ]; then
  echo "==> [1/6] Updating packages (dnf)..."
  sudo dnf update -y

  echo "==> [2/6] Installing Node.js 20 (dnf)..."
  sudo dnf install -y nodejs20
  # On Amazon Linux 2023, nodejs20 installs as 'node20' — create symlink if needed
  if ! command -v node &>/dev/null; then
    sudo ln -sf /usr/bin/node20 /usr/bin/node
    sudo ln -sf /usr/bin/npm20  /usr/bin/npm
  fi

else
  echo "ERROR: Unsupported OS '${OS_ID}'. Install Node.js 20 manually."
  exit 1
fi

node --version
npm --version

echo "==> [3/6] Installing PM2 globally (process manager)..."
sudo npm install -g pm2

echo "==> [4/6] Switching to app directory..."
# Adjust this path if your project is in a different location.
# Ubuntu: /home/ubuntu/portfoliocloud
# Amazon Linux: /home/ec2-user/portfoliocloud
APP_DIR="${APP_DIR:-/home/ubuntu/portfoliocloud}"
cd "$APP_DIR"

echo "==> [5/6] Installing npm dependencies..."
npm install --omit=dev

echo "==> [6/6] Configuring environment and starting with PM2..."
# ⚠️  DO NOT create a .env file in production.
# Set environment variables using one of:
#   Option A: EC2 User Data script (set at launch time)
#   Option B: AWS Systems Manager Parameter Store (recommended)
#   Option C: Export directly in this script (only for non-secrets)

export NODE_ENV=production
export PORT=80
export AWS_REGION=ap-southeast-2
export S3_BUCKET=portfoliocloud-files
export DYNAMODB_TABLE=PortfolioUsers
export EC2_HOST=3.26.39.92
# export ANTHROPIC_API_KEY=$(aws ssm get-parameter \
#   --name /portfoliocloud/anthropic-key --with-decryption \
#   --query Parameter.Value --output text)

# ── Start with PM2 — single instance ─────────────────────────
# Cluster mode is intentionally disabled. With in-memory rate limiting,
# each PM2 worker has its own counter — users could exceed limits
# by a factor of worker count. Use Redis + rate-limit-redis if you
# want cluster mode with shared rate limit state.
pm2 start server.js \
  --name portfoliocloud \
  --env production \
  --log /var/log/portfoliocloud.log

# Save PM2 process list so it restarts on EC2 reboot
pm2 save

# Generate PM2 startup script (run the printed command as root)
pm2 startup

PUBLIC_IP=$(curl -s --max-time 5 ifconfig.me || echo "unknown")
echo ""
echo "╔═══════════════════════════════════════════════╗"
echo "║  PortfolioCloud v2 is running!               ║"
echo "║  Port   : 80 (HTTP)                          ║"
echo "║  Region : ap-southeast-2 (Sydney)            ║"
echo "║  Health : http://${PUBLIC_IP}/health"
echo "╚═══════════════════════════════════════════════╝"
