'use strict';

// POST /api/auth/logout

const { json, onlyMethod } = require('../../lib/http');
const { revokeSession, clearSessionCookie } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    await revokeSession(req);
  } catch (err) {
    console.error('[logout]', err.message);
  }

  clearSessionCookie(res, req);
  return json(res, 200, { ok: true });
};
