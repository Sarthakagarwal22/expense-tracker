const crypto = require('crypto');
const { query } = require('../config/database');

const TOKEN_PREFIX = 'et_auto_';

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateRawToken() {
  return `${TOKEN_PREFIX}${crypto.randomBytes(24).toString('hex')}`;
}

async function createToken({ userId, householdId, label = 'iOS Shortcut' }) {
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const displayPrefix = `${rawToken.slice(0, 16)}...`;
  const cleanLabel = String(label || 'iOS Shortcut').trim().slice(0, 100) || 'iOS Shortcut';

  const { rows } = await query(
    `INSERT INTO automation_tokens (user_id, household_id, token_hash, token_prefix, label)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, user_id, household_id, token_prefix, label, last_used_at, created_at`,
    [userId, householdId, tokenHash, displayPrefix, cleanLabel]
  );

  return {
    token: rawToken,
    meta: rows[0],
  };
}

async function listByUser(userId) {
  const { rows } = await query(
    `SELECT
       at.id,
       at.user_id,
       at.household_id,
       h.name AS household_name,
       at.token_prefix,
       at.label,
       at.last_used_at,
       at.created_at
     FROM automation_tokens at
     INNER JOIN households h ON h.id = at.household_id
     WHERE at.user_id = $1
     ORDER BY at.created_at DESC`,
    [userId]
  );
  return rows;
}

/**
 * Resolves a raw automation token to { tokenId, userId, householdId, enableContributors },
 * verifying the user is still a member of the target household, and updates last_used_at.
 */
async function findActiveByRawToken(rawToken) {
  if (typeof rawToken !== 'string' || !rawToken.startsWith(TOKEN_PREFIX)) {
    return null;
  }
  const tokenHash = hashToken(rawToken.trim());

  const { rows } = await query(
    `UPDATE automation_tokens at
     SET last_used_at = NOW()
     FROM households h
     INNER JOIN household_members hm ON hm.household_id = h.id
     WHERE at.token_hash = $1
       AND at.household_id = h.id
       AND hm.user_id = at.user_id
     RETURNING
       at.id AS token_id,
       at.user_id,
       at.household_id,
       h.enable_contributors`,
    [tokenHash]
  );

  return rows[0] || null;
}

async function revokeToken(id, userId) {
  const { rows } = await query(
    `DELETE FROM automation_tokens
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

module.exports = {
  TOKEN_PREFIX,
  hashToken,
  createToken,
  listByUser,
  findActiveByRawToken,
  revokeToken,
};
