'use strict';
const levels = { debug: 10, info: 20, warn: 30, error: 40 };
const current = levels[process.env.LOG_LEVEL || 'info'] || 20;
function stamp() { return new Date().toISOString(); }
function out(level, args) {
  if (levels[level] < current) return;
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`[${stamp()}] [${level.toUpperCase()}]`, ...args);
}
module.exports = {
  debug: (...a) => out('debug', a), info: (...a) => out('info', a),
  warn: (...a) => out('warn', a), error: (...a) => out('error', a),
};
