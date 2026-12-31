'use strict';
/**
 * In-process Cloudflare quick tunnel for hosts with no public port and no PM2
 * (e.g. Wispbyte: one process, src/render.js). ecosystem.config.js still runs
 * the tunnel as its own PM2 app where PM2 exists; this module covers the
 * single-process case.
 *
 * Opt-in only: DASHBOARD_TUNNEL=true (and DASHBOARD_URL=auto, handled by the
 * caller). Uses an existing cloudflared binary when one is installed
 * (CLOUDFLARED_BIN or the usual locations); otherwise downloads the official
 * Linux build once into data/bin/ and reuses it on later restarts.
 *
 * The tunnel hostname is random per start; server.js reads it back from the
 * cloudflared metrics endpoint (CLOUDFLARED_METRICS) and logs the public URL
 * plus the OAuth2 redirect URI to register in the Discord Developer Portal.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ARCH_ASSETS = { x64: 'cloudflared-linux-amd64', arm64: 'cloudflared-linux-arm64', arm: 'cloudflared-linux-arm' };

/** Official release asset name for this platform, or null when unsupported. */
function assetName(platform = process.platform, arch = process.arch) {
  if (platform !== 'linux') return null;
  return ARCH_ASSETS[arch] || null;
}

function downloadUrl(platform, arch) {
  const asset = assetName(platform, arch);
  return asset ? `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}` : null;
}

/** Installed cloudflared binary, if any (same locations ecosystem.config.js checks). */
function findInstalled(env = process.env) {
  const candidates = [env.CLOUDFLARED_BIN, path.join(os.homedir(), '.local/bin/cloudflared'), '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function ensureBinary({ env = process.env, logger = console, fetchImpl = fetch } = {}) {
  const installed = findInstalled(env);
  if (installed) return installed;
  const url = downloadUrl();
  if (!url) throw new Error(`no prebuilt cloudflared for ${process.platform}/${process.arch} — install it manually and set CLOUDFLARED_BIN`);
  const dir = path.join(process.cwd(), 'data', 'bin');
  const dest = path.join(dir, 'cloudflared');
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1_000_000) return dest;
  fs.mkdirSync(dir, { recursive: true });
  logger.info('[tunnel] downloading cloudflared (one-time, ~40MB)…');
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`cloudflared download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1_000_000) throw new Error('cloudflared download looks truncated');
  fs.writeFileSync(`${dest}.tmp`, buf, { mode: 0o755 });
  fs.renameSync(`${dest}.tmp`, dest);
  fs.chmodSync(dest, 0o755);
  logger.info('[tunnel] cloudflared downloaded to data/bin/cloudflared');
  return dest;
}

/**
 * Start (and keep restarting) the quick tunnel to the local dashboard port.
 * Returns { stop() }. Failures are logged, never fatal: the dashboard keeps
 * serving locally and the next restart attempt may succeed.
 */
function startTunnel({ port, env = process.env, logger = console } = {}) {
  const metrics = env.CLOUDFLARED_METRICS || '127.0.0.1:20241';
  let child = null;
  let stopped = false;
  let delayMs = 5_000;
  let timer = null;

  async function launch() {
    if (stopped) return;
    try {
      const bin = await ensureBinary({ env, logger });
      if (stopped) return;
      child = spawn(bin, ['tunnel', '--no-autoupdate', '--protocol', env.CLOUDFLARED_PROTOCOL || 'http2', '--url', `http://127.0.0.1:${port}`, '--metrics', metrics], { stdio: ['ignore', 'pipe', 'pipe'] });
      const onLine = (line) => {
        const m = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m) logger.info(`[tunnel] 🌐 quick tunnel: ${m[0]}`);
        else if (/error|failed/i.test(line)) logger.warn(`[tunnel] ${line.trim().slice(0, 300)}`);
      };
      for (const stream of [child.stdout, child.stderr]) {
        let buf = '';
        stream.on('data', (chunk) => {
          buf += chunk;
          const lines = buf.split('\n');
          buf = lines.pop();
          lines.forEach(onLine);
        });
      }
      child.on('error', (e) => logger.warn(`[tunnel] cloudflared failed to start: ${e.message}`));
      child.on('exit', (code) => {
        child = null;
        if (stopped) return;
        logger.warn(`[tunnel] cloudflared exited (code ${code}) — restarting in ${Math.round(delayMs / 1000)}s`);
        timer = setTimeout(launch, delayMs);
        timer.unref?.();
        delayMs = Math.min(delayMs * 2, 120_000);
      });
      // a tunnel that stays up a minute counts as healthy: reset the backoff
      setTimeout(() => { delayMs = 5_000; }, 60_000).unref?.();
    } catch (e) {
      if (stopped) return;
      logger.warn(`[tunnel] ${e.message} — retrying in ${Math.round(delayMs / 1000)}s`);
      timer = setTimeout(launch, delayMs);
      timer.unref?.();
      delayMs = Math.min(delayMs * 2, 120_000);
    }
  }

  launch();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (child) child.kill('SIGTERM');
    },
  };
}

module.exports = { startTunnel, ensureBinary, findInstalled, assetName, downloadUrl };
