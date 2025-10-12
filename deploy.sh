#!/bin/bash
set -e

echo "🚀 Deploying NEAR FT Transfer Full Stack (TESTNET)"
echo "=================================================="

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Clean dangling Docker images (only unused/orphaned ones)
echo -e "${YELLOW}🧹 Cleaning dangling Docker images...${NC}"
docker image prune -f 2>/dev/null || true
echo ""

# Check if .env.production exists
if [ ! -f .env.production ]; then
    echo "❌ Error: .env.production no encontrado"
    exit 1
fi

# Load environment variables
export $(cat .env.production | grep -v '^#' | xargs)

# Verify critical variables
if [ -z "$SENDER_ACCOUNT_ID" ] || [ -z "$SENDER_PRIVATE_KEY" ]; then
    echo "❌ Error: Falta SENDER_ACCOUNT_ID o SENDER_PRIVATE_KEY"
    exit 1
fi

echo -e "${YELLOW}📋 Configuración:${NC}"
echo "   Account: $SENDER_ACCOUNT_ID"
echo "   FT Contract: $FT_CONTRACT_ID"
echo "   Network: TESTNET"
echo ""

# Build and start
echo -e "${GREEN}🔨 Building Docker images...${NC}"
docker compose build

echo -e "${GREEN}🚀 Starting services...${NC}"
docker compose up -d

echo ""
echo -e "${GREEN}✅ Deployment complete!${NC}"
echo ""
echo -e "${BLUE}📊 Services deployed:${NC}"
echo "   • API Backend:  http://localhost:3002 → near-api.codexaeternum.tech"
echo "   • Frontend:     http://localhost:3001 → near-front.codexaeternum.tech"
echo ""
echo -e "${YELLOW}📋 Check status:${NC}"
echo "   docker compose ps"
echo "   docker compose logs -f api"
echo "   docker compose logs -f dashboard"
echo ""
echo -e "${YELLOW}🔍 Health checks:${NC}"
echo "   API:       curl http://localhost:3002/health"
echo "   Frontend:  curl http://localhost:3001"
echo ""
echo -e "${YELLOW}📈 API Stats:${NC}"
echo "   curl http://localhost:3002/stats"
echo ""
echo -e "${YELLOW}🌐 Configure nginx:${NC}"
echo "   sudo cp nginx-sites.conf /etc/nginx/sites-available/near-ft"
echo "   sudo ln -sf /etc/nginx/sites-available/near-ft /etc/nginx/sites-enabled/"
echo "   sudo nginx -t && sudo systemctl reload nginx"
echo ""
echo -e "${YELLOW}🔒 Setup SSL with certbot:${NC}"
echo "   sudo certbot --nginx -d near-api.codexaeternum.tech -d near-front.codexaeternum.tech"
echo ""
echo -e "${YELLOW}💾 Disk usage:${NC}"
echo "   $(df -h / | tail -1 | awk '{print "   Used: "$3" / "$2" ("$5")"}')"
echo ""
