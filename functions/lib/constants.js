'use strict';
// Shared constants. Keep in sync with docs/SCHEMA.md.

const GAMES = ['BR', 'CS'];

// mode -> { game, teamSize }
const MODES = {
  solo: { game: 'BR', teamSize: 1 },
  duo: { game: 'BR', teamSize: 2 },
  squad: { game: 'BR', teamSize: 4 },
  cs1v1: { game: 'CS', teamSize: 1 },
  cs2v2: { game: 'CS', teamSize: 2 },
  cs4v4: { game: 'CS', teamSize: 4 },
};

const GAME_VERSIONS = ['FF', 'FF_MAX'];
const TOURNAMENT_GAME_VERSIONS = ['FF', 'FF_MAX', 'BOTH'];

const TOURNAMENT_STATUS = ['draft', 'upcoming', 'registration_open', 'registration_closed', 'live', 'completed', 'cancelled'];
const MATCH_STATUS = ['scheduled', 'live', 'completed', 'cancelled'];
const REG_STATUS = ['pending_payment', 'pending', 'approved', 'rejected', 'cancelled'];

// Default scoring. index 0 = 1st place.
const DEFAULT_SCORING = {
  BR: { placement: [12, 9, 8, 7, 6, 5, 4, 3, 2, 1], perKill: 1 },
  CS: { placement: [3, 0], perKill: 0 },
};

module.exports = {
  GAMES, MODES, GAME_VERSIONS, TOURNAMENT_GAME_VERSIONS,
  TOURNAMENT_STATUS, MATCH_STATUS, REG_STATUS, DEFAULT_SCORING,
};
