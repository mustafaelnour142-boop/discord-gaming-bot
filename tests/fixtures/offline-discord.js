'use strict';
// Preloaded (node -r) by render.test.js: makes the bot start fully offline – no Discord connection is ever made.
const { Client } = require('discord.js');
Client.prototype.login = async function fakeLogin() { return 'offline'; };
Client.prototype.destroy = async function fakeDestroy() { /* nothing to close */ };
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith('https://discord.com/')) return new Response(JSON.stringify({ flags: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
  return realFetch(url, opts);
};
