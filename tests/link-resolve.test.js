'use strict';
/** Shortened/bare link tracing in automod: mocked redirects + DNS, fully offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const settings = require('../src/db/repositories/settings');
const defaults = require('../src/config/defaults');
const automod = require('../src/systems/automod');
const linkResolve = require('../src/systems/linkResolve');
const { buildSchema, validateValue } = require('../src/dashboard/schema');

const makeSettings = (automodOver = {}) => settings.deepMerge(defaults, { automod: automodOver });

/** Fake network: routes = { 'host/path': { status, location } | Error }, DNS is public unless mapped. */
function fakeNet(routes, dnsMap = {}) {
  const calls = [];
  const transportImpl = async (url, { method }) => {
    calls.push(`${method} ${url.hostname}${url.pathname}`);
    const route = routes[`${url.hostname}${url.pathname}`] ?? routes[url.hostname];
    if (!route) return { status: 200, location: null };
    if (route instanceof Error) throw route;
    if (route.headStatus && method === 'HEAD') return { status: route.headStatus, location: null };
    return { status: route.status || 200, location: route.location || null };
  };
  const lookupImpl = async (hostname) => [{ address: dnsMap[hostname] || '93.184.216.34', family: 4 }];
  const resolveImpl = (href) => linkResolve.resolveUrl(href, { transportImpl, lookupImpl });
  return { calls, transportImpl, lookupImpl, resolveImpl };
}

test('extractLinks: scheme, www and bare domains; not emails or filenames', () => {
  const links = automod.extractLinks('شوف bit.ly/abc123 و www.youtube.com/watch?v=1 و https://evil.com/x. راسلني a@evil.com عن node.js');
  assert.deepStrictEqual(links.map((u) => u.hostname), ['bit.ly', 'www.youtube.com', 'evil.com']);
  assert.strictEqual(links[0].href, 'https://bit.ly/abc123');
  assert.deepStrictEqual(automod.extractLinks('normal message 1.2'), []);
});

test('sync detect (resolve off): bare links judged by visible host', () => {
  const s = makeSettings({ resolveLinks: false });
  assert.strictEqual(automod.detect('see evil.com/x', s), 'automod.reasons.link');
  assert.strictEqual(automod.detect('see bit.ly/abc', s), 'automod.reasons.link');
  assert.strictEqual(automod.detect('see youtube.com/watch?v=1', s), null);
  assert.strictEqual(automod.detect('see discord-nitro-free.com/claim', s), 'automod.reasons.link');
});

test('shortener to an allowed destination passes; to blocked/invite/scam is caught', async () => {
  const s = makeSettings();
  const toYoutube = fakeNet({ 'bit.ly/ok': { status: 302, location: 'https://www.youtube.com/watch?v=1' } });
  assert.strictEqual(await automod.detectAsync('bit.ly/ok', s, { resolveImpl: toYoutube.resolveImpl }), null);

  const toEvil = fakeNet({ 'bit.ly/bad': { status: 301, location: 'https://evil.com/phish' } });
  assert.strictEqual(await automod.detectAsync('bit.ly/bad', s, { resolveImpl: toEvil.resolveImpl }), 'automod.reasons.link');

  const toInvite = fakeNet({ 'tinyurl.com/x': { status: 302, location: 'https://discord.gg/secret' } });
  assert.strictEqual(await automod.detectAsync('tinyurl.com/x', s, { resolveImpl: toInvite.resolveImpl }), 'automod.reasons.invite');

  const toScam = fakeNet({ 'rb.gy/y': { status: 302, location: 'https://discord-nitro-free.com/claim' } });
  assert.strictEqual(await automod.detectAsync('rb.gy/y', s, { resolveImpl: toScam.resolveImpl }), 'automod.reasons.link');

  // Chain of redirects through another shortener.
  const chain = fakeNet({
    'bit.ly/a': { status: 302, location: 'https://tinyurl.com/b' },
    'tinyurl.com/b': { status: 302, location: 'https://youtu.be/xyz' },
  });
  assert.strictEqual(await automod.detectAsync('bit.ly/a', s, { resolveImpl: chain.resolveImpl }), null);
});

test('allowed host redirecting away to a blocked site is caught', async () => {
  const s = makeSettings();
  const net = fakeNet({ 'youtube.com/redirect': { status: 302, location: 'https://evil.com/x' } });
  assert.strictEqual(await automod.detectAsync('https://youtube.com/redirect', s, { resolveImpl: net.resolveImpl }), 'automod.reasons.link');
});

test('antiLinks off: links pass, but a shortener hiding an invite is still caught', async () => {
  const s = makeSettings({ antiLinks: false });
  const toEvil = fakeNet({ 'bit.ly/bad': { status: 302, location: 'https://evil.com/x' } });
  assert.strictEqual(await automod.detectAsync('bit.ly/bad', s, { resolveImpl: toEvil.resolveImpl }), null);
  const toInvite = fakeNet({ 'bit.ly/inv': { status: 302, location: 'https://discord.com/invite/abc' } });
  assert.strictEqual(await automod.detectAsync('bit.ly/inv', s, { resolveImpl: toInvite.resolveImpl }), 'automod.reasons.invite');
});

test('trace failure: fail-closed for shorteners, visible allowed host stays allowed', async () => {
  const s = makeSettings();
  const down = fakeNet({ 'bit.ly': new Error('boom'), 'youtube.com': new Error('boom') });
  assert.strictEqual(await automod.detectAsync('bit.ly/abc', s, { resolveImpl: down.resolveImpl }), 'automod.reasons.link');
  assert.strictEqual(await automod.detectAsync('https://youtube.com/watch?v=1', s, { resolveImpl: down.resolveImpl }), null);
});

test('SSRF: private targets are never fetched (literal, DNS, or redirect hop)', async () => {
  const s = makeSettings();
  const net = fakeNet(
    { 'bit.ly/meta': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' } },
    { 'internal.example.com': '10.0.0.5' },
  );
  assert.strictEqual(await automod.detectAsync('bit.ly/meta', s, { resolveImpl: net.resolveImpl }), 'automod.reasons.link');
  assert.ok(!net.calls.some((c) => c.includes('169.254')), 'metadata IP must not be fetched');

  const dnsPrivate = await linkResolve.resolveUrl('https://internal.example.com/', net);
  assert.deepStrictEqual({ ok: dnsPrivate.ok, error: dnsPrivate.error }, { ok: false, error: 'private' });
  assert.ok(!net.calls.some((c) => c.includes('internal.example.com')), 'private-DNS host must not be fetched');

  assert.strictEqual(await automod.detectAsync('http://127.0.0.1/admin', s, { resolveImpl: net.resolveImpl }), 'automod.reasons.link');
  assert.strictEqual((await linkResolve.resolveUrl('https://youtube.com:8443/x', net)).error, 'port');
  assert.strictEqual((await linkResolve.resolveUrl('https://user:pass@youtube.com/x', net)).error, 'credentials');
  assert.strictEqual((await linkResolve.resolveUrl('ftp://youtube.com/x', net)).error, 'scheme');
});

test('redirect budget and HEAD refusal fallback', async () => {
  const loop = fakeNet({ 'bit.ly/loop': { status: 302, location: 'https://bit.ly/loop' } });
  const res = await linkResolve.resolveUrl('https://bit.ly/loop', loop);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'too_many_redirects');
  assert.strictEqual(loop.calls.length, linkResolve.MAX_REDIRECTS + 1);

  const headRefused = fakeNet({ 'bit.ly/get': { headStatus: 405, status: 302, location: 'https://youtu.be/xyz' } });
  const ok = await linkResolve.resolveUrl('https://bit.ly/get', headRefused);
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.finalUrl.hostname, 'youtu.be');
  assert.deepStrictEqual(headRefused.calls.map((c) => c.split(' ')[0]), ['HEAD', 'GET', 'HEAD']); // final hop checked too
});

test('isPrivateIp covers v4/v6 private, loopback, mapped and metadata ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
    assert.strictEqual(linkResolve.isPrivateIp(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.strictEqual(linkResolve.isPrivateIp(ip), false, ip);
  }
});

test('per-message cap: unverified shorteners past the cap are blocked', async () => {
  const s = makeSettings();
  const routes = {};
  const links = [];
  for (let i = 0; i < 6; i += 1) { routes[`bit.ly/${i}`] = { status: 302, location: 'https://youtu.be/x' }; links.push(`bit.ly/${i}`); }
  const net = fakeNet(routes);
  assert.strictEqual(await automod.detectAsync(links.join(' '), s, { resolveImpl: net.resolveImpl }), 'automod.reasons.link');
  assert.strictEqual(net.calls.filter((c) => c.includes('bit.ly')).length, 5);
});

test('dashboard toggle: automod.resolveLinks defaults on and validates as bool', () => {
  assert.strictEqual(defaults.automod.resolveLinks, true);
  const schema = buildSchema([]);
  assert.strictEqual(validateValue('automod.resolveLinks', schema['automod.resolveLinks'], false, {}), false);
  assert.throws(() => validateValue('automod.resolveLinks', schema['automod.resolveLinks'], 'yes', {}));
});
