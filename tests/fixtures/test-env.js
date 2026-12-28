'use strict';
// Preloaded for every test run: tests must never touch a real (production) remote database, even if
// TURSO_* variables are present in the shell. scripts/test-libsql.js passes a throw-away local sqld via TEST_LIBSQL_URL.
for (const k of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'LIBSQL_URL', 'LIBSQL_AUTH_TOKEN']) delete process.env[k];
// Tests never call the real Gemini API (quota!): tests that need a key set a fake one and stub fetch.
delete process.env.GEMINI_API_KEY;
// Keyless free AI routes (OVHcloud/Kilo) must not hit the real network in tests either;
// tests that exercise them turn this back on explicitly.
process.env.NEXORA_KEYLESS_AI = 'off';
if (process.env.TEST_LIBSQL_URL) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEST_LIBSQL_URL)) throw new Error('TEST_LIBSQL_URL must be a local sqld (http://127.0.0.1:<port>)');
  process.env.TURSO_DATABASE_URL = process.env.TEST_LIBSQL_URL;
}
if (!process.env.TEST_KEEP_DB_DRIVER && !process.env.TEST_LIBSQL_URL && process.env.DB_DRIVER !== 'libsql') process.env.DB_DRIVER = 'sqlite';
