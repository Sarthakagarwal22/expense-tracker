const crypto = require('crypto');
const { query, getClient } = require('../config/database');

const USER_COLUMNS = 'id, google_id, email, name, picture, created_at';

function generateInviteCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * Find a user by internal ID.
 * @param {number|string} id
 * @returns {Promise<object|null>}
 */
async function findById(id) {
  const { rows } = await query(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

/**
 * Find a user by Google OAuth ID.
 * @param {string} googleId
 * @returns {Promise<object|null>}
 */
async function findByGoogleId(googleId) {
  const { rows } = await query(
    `SELECT ${USER_COLUMNS} FROM users WHERE google_id = $1`,
    [googleId]
  );
  return rows[0] || null;
}

/**
 * Find a user by email (case-insensitive).
 * @param {string} email
 * @returns {Promise<object|null>}
 */
async function findByEmail(email) {
  const { rows } = await query(
    `SELECT ${USER_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  return rows[0] || null;
}

/**
 * Upsert a user from Google OAuth profile without automatically creating a household.
 * New users choose whether to create or join a household during onboarding.
 * @param {{ googleId: string, email: string, name: string, picture: string|null }} profile
 * @returns {Promise<object>}
 */
async function upsertFromGoogle({ googleId, email, name, picture }) {
  const { rows } = await query(
    `INSERT INTO users (google_id, email, name, picture)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_id) DO UPDATE SET
       email = EXCLUDED.email,
       name = EXCLUDED.name,
       picture = EXCLUDED.picture
     RETURNING ${USER_COLUMNS}`,
    [googleId, email, name, picture]
  );
  return rows[0];
}

/**
 * Get all households a user belongs to, including their role and total member count.
 * @param {number|string} userId
 * @returns {Promise<Array<object>>}
 */
async function getUserHouseholds(userId) {
  const { rows } = await query(
    `SELECT
       h.id,
       h.name,
       h.invite_code,
       h.enable_contributors,
       h.created_by,
       h.created_at,
       hm.role,
       (
         SELECT COUNT(*)::int
         FROM household_members hm2
         WHERE hm2.household_id = h.id
       ) AS member_count
     FROM households h
     INNER JOIN household_members hm ON hm.household_id = h.id
     WHERE hm.user_id = $1
     ORDER BY h.created_at ASC`,
    [userId]
  );

  return rows.map((row) => ({
    ...row,
    member_count: Number(row.member_count),
  }));
}

/**
 * Find a household by its shareable invite code (case-insensitive).
 * @param {string} inviteCode
 * @returns {Promise<object|null>}
 */
async function findHouseholdByInviteCode(inviteCode) {
  const normalized = String(inviteCode || '').trim().toUpperCase();
  if (!normalized) {
    return null;
  }
  const { rows } = await query(
    `SELECT id, name, invite_code, enable_contributors, created_by, created_at
     FROM households
     WHERE UPPER(invite_code) = $1`,
    [normalized]
  );
  return rows[0] || null;
}

/**
 * Create a new household with a unique invite code and add the creator as an admin member.
 * @param {string} name
 * @param {number|string} createdByUserId
 * @returns {Promise<object>}
 */
async function createHousehold(name, createdByUserId) {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    let household = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const inviteCode = generateInviteCode();
      const { rows: householdRows } = await client.query(
        `INSERT INTO households (name, invite_code, created_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (invite_code) DO NOTHING
         RETURNING id, name, invite_code, enable_contributors, created_by, created_at`,
        [name, inviteCode, createdByUserId]
      );
      if (householdRows[0]) {
        household = householdRows[0];
        break;
      }
    }

    if (!household) {
      throw new Error('Failed to generate a unique household invite code');
    }

    await client.query(
      `INSERT INTO household_members (household_id, user_id, role)
       VALUES ($1, $2, 'admin')`,
      [household.id, createdByUserId]
    );

    await client.query('COMMIT');
    return {
      ...household,
      role: 'admin',
      member_count: 1,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Add a user to a household, returning the newly created or existing membership row.
 * @param {number|string} householdId
 * @param {number|string} userId
 * @param {string} [role='member']
 * @returns {Promise<object|null>}
 */
async function addMemberToHousehold(householdId, userId, role = 'member') {
  const { rows } = await query(
    `INSERT INTO household_members (household_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (household_id, user_id) DO NOTHING
     RETURNING *`,
    [householdId, userId, role]
  );

  if (rows[0]) {
    return rows[0];
  }

  return isHouseholdMember(householdId, userId);
}

/**
 * Check if a user is a member of a household.
 * @param {number|string} householdId
 * @param {number|string} userId
 * @returns {Promise<object|null>}
 */
async function isHouseholdMember(householdId, userId) {
  const { rows } = await query(
    `SELECT id, household_id, user_id, role, joined_at
     FROM household_members
     WHERE household_id = $1 AND user_id = $2`,
    [householdId, userId]
  );
  return rows[0] || null;
}

/**
 * Get all members of a household ordered by join date ascending.
 * @param {number|string} householdId
 * @returns {Promise<Array<object>>}
 */
async function getHouseholdMembers(householdId) {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.picture, hm.role, hm.joined_at
     FROM household_members hm
     INNER JOIN users u ON u.id = hm.user_id
     WHERE hm.household_id = $1
     ORDER BY hm.joined_at ASC`,
    [householdId]
  );
  return rows;
}

/**
 * Create a pending join request for a household (or return existing pending request).
 * @param {number|string} householdId
 * @param {number|string} userId
 * @returns {Promise<{ request: object, alreadyPending: boolean }>}
 */
async function createJoinRequest(householdId, userId) {
  const { rows: existingRows } = await query(
    `SELECT jr.id, jr.household_id, jr.user_id, jr.status, jr.created_at, jr.reviewed_at,
            h.name AS household_name
     FROM household_join_requests jr
     INNER JOIN households h ON h.id = jr.household_id
     WHERE jr.household_id = $1 AND jr.user_id = $2 AND jr.status = 'pending'
     LIMIT 1`,
    [householdId, userId]
  );

  if (existingRows[0]) {
    return { request: existingRows[0], alreadyPending: true };
  }

  const { rows } = await query(
    `INSERT INTO household_join_requests (household_id, user_id, status)
     VALUES ($1, $2, 'pending')
     RETURNING id, household_id, user_id, status, created_at, reviewed_at`,
    [householdId, userId]
  );

  const { rows: householdRows } = await query(
    'SELECT name FROM households WHERE id = $1',
    [householdId]
  );

  return {
    request: {
      ...rows[0],
      household_name: householdRows[0] ? householdRows[0].name : null,
    },
    alreadyPending: false,
  };
}

/**
 * Get a user's pending and recently rejected household join requests.
 * @param {number|string} userId
 * @returns {Promise<Array<object>>}
 */
async function getUserJoinRequests(userId) {
  const { rows } = await query(
    `SELECT jr.id, jr.household_id, jr.user_id, jr.status, jr.created_at, jr.reviewed_at,
            h.name AS household_name
     FROM household_join_requests jr
     INNER JOIN households h ON h.id = jr.household_id
     WHERE jr.user_id = $1 AND jr.status IN ('pending', 'rejected')
     ORDER BY jr.created_at DESC`,
    [userId]
  );
  return rows;
}

/**
 * Get all pending join requests for a household with requester profile info.
 * @param {number|string} householdId
 * @returns {Promise<Array<object>>}
 */
async function getHouseholdJoinRequests(householdId) {
  const { rows } = await query(
    `SELECT jr.id, jr.household_id, jr.user_id, jr.status, jr.created_at,
            u.name, u.email, u.picture
     FROM household_join_requests jr
     INNER JOIN users u ON u.id = jr.user_id
     WHERE jr.household_id = $1 AND jr.status = 'pending'
     ORDER BY jr.created_at ASC`,
    [householdId]
  );
  return rows;
}

/**
 * Find a join request by ID.
 * @param {number|string} requestId
 * @returns {Promise<object|null>}
 */
async function findJoinRequestById(requestId) {
  const { rows } = await query(
    `SELECT id, household_id, user_id, status, reviewed_by, created_at, reviewed_at
     FROM household_join_requests
     WHERE id = $1`,
    [requestId]
  );
  return rows[0] || null;
}

/**
 * Approve or reject a pending join request inside a transaction.
 * Approving also inserts the requester into household_members as 'member'.
 * @param {number|string} requestId
 * @param {number|string} reviewerId
 * @param {'approve'|'reject'} action
 * @returns {Promise<object|null>}
 */
async function reviewJoinRequest(requestId, reviewerId, action) {
  const nextStatus = action === 'approve' ? 'approved' : 'rejected';
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `UPDATE household_join_requests
       SET status = $1,
           reviewed_by = $2,
           reviewed_at = NOW()
       WHERE id = $3 AND status = 'pending'
       RETURNING id, household_id, user_id, status, reviewed_by, created_at, reviewed_at`,
      [nextStatus, reviewerId, requestId]
    );

    const updatedRequest = rows[0];
    if (!updatedRequest) {
      await client.query('ROLLBACK');
      return null;
    }

    if (action === 'approve') {
      await client.query(
        `INSERT INTO household_members (household_id, user_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT (household_id, user_id) DO NOTHING`,
        [updatedRequest.household_id, updatedRequest.user_id]
      );
    }

    await client.query('COMMIT');
    return updatedRequest;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Cancel (delete) a requester's own pending join request.
 * @param {number|string} requestId
 * @param {number|string} userId
 * @returns {Promise<object|null>}
 */
async function cancelJoinRequest(requestId, userId) {
  const { rows } = await query(
    `DELETE FROM household_join_requests
     WHERE id = $1 AND user_id = $2 AND status = 'pending'
     RETURNING id, household_id, user_id, status`,
    [requestId, userId]
  );
  return rows[0] || null;
}

/**
 * Remove a member from a household (preserving historical expenses/contributions).
 * @param {number|string} householdId
 * @param {number|string} userId
 * @returns {Promise<object|null>}
 */
async function removeMemberFromHousehold(householdId, userId) {
  const { rows } = await query(
    `DELETE FROM household_members
     WHERE household_id = $1 AND user_id = $2
     RETURNING id, household_id, user_id, role`,
    [householdId, userId]
  );
  return rows[0] || null;
}

/**
 * Update configurable settings on a household.
 * @param {number|string} householdId
 * @param {{ enableContributors?: boolean }} settings
 * @returns {Promise<object|null>}
 */
async function updateHouseholdSettings(householdId, { enableContributors } = {}) {
  const { rows } = await query(
    `UPDATE households
     SET enable_contributors = COALESCE($1, enable_contributors)
     WHERE id = $2
     RETURNING id, name, invite_code, enable_contributors, created_by, created_at`,
    [typeof enableContributors === 'boolean' ? enableContributors : null, householdId]
  );
  return rows[0] || null;
}

module.exports = {
  findById,
  findByGoogleId,
  findByEmail,
  upsertFromGoogle,
  getUserHouseholds,
  findHouseholdByInviteCode,
  createHousehold,
  updateHouseholdSettings,
  addMemberToHousehold,
  removeMemberFromHousehold,
  isHouseholdMember,
  getHouseholdMembers,
  createJoinRequest,
  getUserJoinRequests,
  getHouseholdJoinRequests,
  findJoinRequestById,
  reviewJoinRequest,
  cancelJoinRequest,
};
