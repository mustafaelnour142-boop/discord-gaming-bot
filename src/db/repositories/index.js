'use strict';
/**
 * Data-access layer. All SQL lives in this folder; systems/commands only call
 * these functions, so swapping SQLite for MongoDB means re-implementing these
 * modules with the same function signatures.
 */
module.exports = {
  settings: require('./settings'),
  members: require('./members'),
  moderation: require('./moderation'),
  tickets: require('./tickets'),
  economy: require('./economy'),
  clans: require('./clans'),
  tournaments: require('./tournaments'),
  streams: require('./streams'),
  efootball: require('./efootball'),
  kaljat: require('./kaljat'),
  fnvotes: require('./fnvotes'),
  birthdays: require('./birthdays'),
  fnpack: require('./fnpack'),
  freegames: require('./freegames'),
  efhub: require('./efhub'),
  ...require('./social'),
  backup: require('./backup'),
  dashboard: require('./dashboard'),
  ai: require('./ai'),
  aimod: require('./aimod'),
  airank: require('./airank'),
  fnstats: require('./fnstats'),
};
