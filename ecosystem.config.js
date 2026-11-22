// PM2:  pm2 start ecosystem.config.js && pm2 save && pm2 startup
// Apps: discord-gaming-bot (gateway bot) • discord-dashboard (web panel) • dashboard-tunnel (optional Cloudflare quick tunnel)
// Secrets are read from the launching shell's environment (or .env via dotenv) — never hard-code them here.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const pass = (...keys) => Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const shared = pass('DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'FORTNITE_API_KEY', 'OWNER_IDS', 'DATABASE_PATH', 'BACKUP_DIR', 'LOG_LEVEL', 'TZ', 'ENABLE_PRESENCE', 'EFOOTBALL_RSS_URL', 'FORTNITE_RSS_URL', 'NEWS_POLL_MINUTES', 'DEFAULT_LANGUAGE');
const dashboardPort = process.env.DASHBOARD_PORT || '3000';
const metrics = process.env.CLOUDFLARED_METRICS || '127.0.0.1:20241';
const cloudflared = process.env.CLOUDFLARED_BIN || [path.join(os.homedir(), '.local/bin/cloudflared'), '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'].find((p) => fs.existsSync(p));
const useTunnel = process.env.DASHBOARD_TUNNEL !== 'false' && Boolean(cloudflared);

const common = { exec_mode: 'fork', instances: 1, autorestart: true, watch: false, time: true, restart_delay: 3000, exp_backoff_restart_delay: 2000 };

module.exports = {
  apps: [
    {
      ...common,
      name: 'discord-gaming-bot',
      script: 'src/index.js', // SQLite + gateway: keep a single instance
      max_memory_restart: '400M',
      env: { NODE_ENV: 'production', ...shared },
      out_file: './logs/out.log',
      error_file: './logs/error.log',
    },
    {
      ...common,
      name: 'discord-dashboard',
      script: 'src/dashboard/server.js',
      max_memory_restart: '250M',
      env: {
        NODE_ENV: 'production', ...shared, ...pass('DISCORD_CLIENT_SECRET', 'DASHBOARD_HOST'),
        DASHBOARD_PORT: dashboardPort,
        // "auto" = read the public URL from the cloudflared quick tunnel; or set your own https domain
        DASHBOARD_URL: process.env.DASHBOARD_URL || 'auto',
        CLOUDFLARED_METRICS: metrics,
      },
      out_file: './logs/dashboard-out.log',
      error_file: './logs/dashboard-error.log',
    },
    ...(useTunnel ? [{
      ...common,
      name: 'dashboard-tunnel',
      script: cloudflared,
      interpreter: 'none',
      args: ['tunnel', '--no-autoupdate', '--protocol', process.env.CLOUDFLARED_PROTOCOL || 'http2', '--url', `http://127.0.0.1:${dashboardPort}`, '--metrics', metrics],
      out_file: './logs/tunnel-out.log',
      error_file: './logs/tunnel-error.log',
    }] : []),
  ],
};
