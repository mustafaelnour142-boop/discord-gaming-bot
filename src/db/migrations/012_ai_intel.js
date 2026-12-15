'use strict';
// AI intelligence system. Additive only: new tables, all bounded by retention jobs (see repositories/ai.js prune()).
//  - ai_kb: custom knowledge-base entries staff add in the dashboard (rules, FAQ, guides)
//  - ai_chunks: the RAG index (bot docs, commands, server info, rules, KB entries) with optional Gemini embeddings (JSON float array)
//  - ai_memory: short conversation context per member (bounded: last N exchanges, 7-day retention)
//  - ai_audit: every AI tool call (who, which tool, allowed or refused, short summary) — never the tool output itself
//  - ai_feedback / ai_gaps: 👍/👎/report buttons and unanswered questions (knowledge gaps → suggested KB entries, staff approve)
//  - ai_usage: per-guild daily counters (requests, tokens, errors, searches, provider counts)
//  - ai_errors: recent model / search errors for the dashboard error monitor
//  - ai_log: opt-in conversation log (off by default, retention configurable)
//  - ai_search_cache: web search / fetch results cache (30-60 min)
module.exports = {
  version: 12,
  name: 'ai intelligence (kb, rag index, memory, audit, feedback, usage, search cache)',
  up: `CREATE TABLE IF NOT EXISTS ai_kb (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, tags TEXT,
         source TEXT NOT NULL DEFAULT 'manual', created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_kb_guild ON ai_kb (guild_id, id);
       CREATE TABLE IF NOT EXISTS ai_chunks (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, source TEXT NOT NULL, ref TEXT, title TEXT, text TEXT NOT NULL,
         hash TEXT NOT NULL, embedding TEXT, updated_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_chunks_guild ON ai_chunks (guild_id, source);
       CREATE TABLE IF NOT EXISTS ai_memory (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, scope TEXT NOT NULL, user_id TEXT NOT NULL, q TEXT NOT NULL, a TEXT NOT NULL, at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_memory_scope ON ai_memory (guild_id, scope, at);
       CREATE TABLE IF NOT EXISTS ai_audit (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT, tool TEXT NOT NULL, args TEXT, allowed INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_audit_guild ON ai_audit (guild_id, id);
       CREATE TABLE IF NOT EXISTS ai_feedback (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT, message_id TEXT, question TEXT, answer TEXT, rating INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_feedback_guild ON ai_feedback (guild_id, id);
       CREATE TABLE IF NOT EXISTS ai_gaps (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, question TEXT NOT NULL, norm TEXT NOT NULL, kind TEXT, hits INTEGER NOT NULL DEFAULT 1,
         status TEXT NOT NULL DEFAULT 'open', suggestion TEXT, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, UNIQUE (guild_id, norm));
       CREATE TABLE IF NOT EXISTS ai_usage (
         guild_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
         tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, searches INTEGER NOT NULL DEFAULT 0, providers TEXT, kinds TEXT,
         PRIMARY KEY (guild_id, day));
       CREATE TABLE IF NOT EXISTS ai_errors (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, source TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL);
       CREATE TABLE IF NOT EXISTS ai_log (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT, question TEXT, answer TEXT, kind TEXT, model TEXT, tools TEXT, at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_log_guild ON ai_log (guild_id, id);
       CREATE TABLE IF NOT EXISTS ai_search_cache (
         key TEXT PRIMARY KEY, provider TEXT, result TEXT NOT NULL, at INTEGER NOT NULL);`,
};
