'use strict';
// Ordered list of migrations. Add new files as 00N_xxx.js and append here.
module.exports = [require('./001_initial'), require('./002_scheduled_actions'), require('./003_dashboard'), require('./004_backup_storage'), require('./005_stream_creators'), require('./006_efootball_ranking'), require('./007_kaljat'), require('./008_fortnite_votes'), require('./009_birthdays_freegames'), require('./010_fortnite_players'), require('./011_fortnite_pack'), require('./012_ai_intel'), require('./013_efhub_feed'), require('./014_ai_moderation'), require('./015_ai_rank_requests')];
