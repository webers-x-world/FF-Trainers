'use strict';
// Entry point. Every export here is a deployed Cloud Function.
const player = require('./lib/player');
const payments = require('./lib/payments');
const adminApi = require('./lib/admin');

const { __internals, ...adminFns } = adminApi; // eslint-disable-line no-unused-vars

Object.assign(exports, player, payments, adminFns);
