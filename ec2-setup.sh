#!/bin/bash
# ============================================================
# EC2 Setup Script — Dynatrace AutoFix Demo
# Tested on: Ubuntu 22.04 LTS (t2.micro free tier)
#
# What this installs:
#   1. .NET 8 SDK
#   2. Node.js 20
#   3. PM2 (process manager)
#   4. dotnet-buggy-api  (the crashy C# app)
#   5. dynatrace-autofix (the webhook + UI)
#   6. Dynatrace OneAgent
#
# Usage:
#   chmod +x ec2-setup.sh
#   sudo ./ec2-setup.sh
# ============================================================

set -e
GITHUB_USER="bommarajubhargava"
AUTOFIX_PORT=3000
BUGGY_PORT=5000

echo "============================================"
echo " Dynatrace AutoFix — EC2 Setup"
echo "============================================"

# ── System update ──────────────────────────────
echo "[1/7] Updating system packages..."
apt-get update -y && apt-get upgrade -y
apt-get install -y curl wget git unzip jq

# ── .NET 8 ─────────────────────────────────────
echo "[2/7] Installing .NET 8..."
wget -q https://packages.microsoft.com/config/ubuntu/22.04/packages-microsoft-prod.deb
dpkg -i packages-microsoft-prod.deb
apt-get update -y
apt-get install -y dotnet-sdk-8.0
dotnet --version
echo ".NET installed."

# ── Node.js 20 ─────────────────────────────────
echo "[3/7] Installing Node.js 20..."
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
node --version && npm --version
echo "Node.js installed."

# ── PM2 ────────────────────────────────────────
echo "[4/7] Installing PM2..."
npm install -g pm2
pm2 startup systemd -u ubuntu --hp /home/ubuntu
echo "PM2 installed."

# ── Clone repos ────────────────────────────────
echo "[5/7] Cloning repos..."
cd /home/ubuntu

if [ -d "dotnet-buggy-api" ]; then
  echo "dotnet-buggy-api already exists, pulling latest..."
  cd dotnet-buggy-api && git pull && cd ..
else
  git clone https://github.com/${GITHUB_USER}/dotnet-buggy-api.git
fi

if [ -d "dynatrace-autofix" ]; then
  echo "dynatrace-autofix already exists, pulling latest..."
  cd dynatrace-autofix && git pull && cd ..
else
  git clone https://github.com/${GITHUB_USER}/dynatrace-autofix.git
fi

chown -R ubuntu:ubuntu dotnet-buggy-api dynatrace-autofix

# ── Build & start dotnet-buggy-api ─────────────
echo "[6/7] Building and starting dotnet-buggy-api..."
cd /home/ubuntu/dotnet-buggy-api
dotnet publish -c Release -o ./publish

# Create env file — EDIT THESE VALUES
cat > /home/ubuntu/dotnet-buggy-api/.env << 'ENVEOF'
ASPNETCORE_URLS=http://+:5000
ASPNETCORE_ENVIRONMENT=Production
ENVEOF

pm2 start "dotnet ./publish/dotnet-buggy-api.dll" \
  --name "dotnet-buggy-api" \
  --cwd /home/ubuntu/dotnet-buggy-api
pm2 save
echo "dotnet-buggy-api running on port $BUGGY_PORT"

# ── Install & start dynatrace-autofix ──────────
echo "[7/7] Installing and starting dynatrace-autofix..."
cd /home/ubuntu/dynatrace-autofix
npm install

# Create .env — FILL IN YOUR REAL VALUES
cat > /home/ubuntu/dynatrace-autofix/.env << 'ENVEOF'
ANTHROPIC_API_KEY=YOUR_ANTHROPIC_API_KEY
GITHUB_TOKEN=YOUR_GITHUB_TOKEN
GITHUB_OWNER=bommarajubhargava
GITHUB_REPO=dotnet-buggy-api
GITHUB_BASE_BRANCH=main
DYNATRACE_WEBHOOK_TOKEN=autofix-secret-123
PORT=3000
ENVEOF

echo "⚠️  IMPORTANT: Edit /home/ubuntu/dynatrace-autofix/.env with your real keys!"

pm2 start "node --env-file=.env server.js" \
  --name "dynatrace-autofix" \
  --cwd /home/ubuntu/dynatrace-autofix
pm2 save

echo "dynatrace-autofix running on port $AUTOFIX_PORT"

# ── Firewall ───────────────────────────────────
echo "Opening ports 3000 and 5000..."
ufw allow 3000/tcp
ufw allow 5000/tcp
ufw allow 22/tcp
ufw --force enable

# ── Summary ────────────────────────────────────
PUBLIC_IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || echo "YOUR_EC2_IP")

echo ""
echo "============================================"
echo " Setup Complete!"
echo "============================================"
echo ""
echo " .NET Buggy API:      http://${PUBLIC_IP}:${BUGGY_PORT}"
echo " AutoFix Webhook:     http://${PUBLIC_IP}:${AUTOFIX_PORT}/api/webhook"
echo " AutoFix Dashboard:   http://${PUBLIC_IP}:${AUTOFIX_PORT}"
echo ""
echo " Crash endpoints to trigger Dynatrace alerts:"
echo "   GET http://${PUBLIC_IP}:${BUGGY_PORT}/api/users/999/email"
echo "   GET http://${PUBLIC_IP}:${BUGGY_PORT}/api/orders/2/price-per-unit"
echo "   GET http://${PUBLIC_IP}:${BUGGY_PORT}/api/payments/2/method"
echo ""
echo " ⚠️  Next: Install Dynatrace OneAgent"
echo "   1. Login to Dynatrace"
echo "   2. Go to: Deploy Dynatrace → Start installation → Linux"
echo "   3. Copy the install command and run it here as root"
echo ""
echo " PM2 status: pm2 list"
echo " View logs:  pm2 logs"
echo "============================================"
