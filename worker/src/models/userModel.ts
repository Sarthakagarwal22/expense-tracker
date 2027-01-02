import { query, withTransaction } from '../db';
import { randomHex } from '../auth';
import type { AuthUser, WorkerBindings } from '../types';

const USER_COLUMNS = 'id, google_id, email, name, picture, created_at';

function generateInviteCode(): string {
  return randomHex(4).toUpperCase();
}

export interface HouseholdRow {
  id: number;
  name: string;
  invite_code: string | null;
  enable_contributors: boolean;
  created_by: number | null;
  created_at: string;
  role?: 'admin' | 'member';
  member_count?: number;
}

export async function findById(
  env: WorkerBindings,
  id: number | string
): Promise<AuthUser | null> {
  const { rows } = await query<AuthUser>(
    env,
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

export async function findByGoogleId(
  env: WorkerBindings,
  googleId: string
): Promise<AuthUser | null> {
  const { rows } = await query<AuthUser>(
    env,
    `SELECT ${USER_COLUMNS} FROM users WHERE google_id = $1`,
    [googleId]
  );
  return rows[0] || null;
}

export async function findByEmail(
  env: WorkerBindings,
  email: string
): Promise<AuthUser | null> {
  const { rows } = await query<AuthUser>(
    env,
    `SELECT ${USER_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  return rows[0] || null;
}

export async function upsertFromGoogle(
  env: WorkerBindings,
  {
    googleId,
    email,
    name,
    picture,
  }: { googleId: string; email: string; name: string; picture: string | null }
): Promise<AuthUser> {
  const { rows } = await query<AuthUser>(
    env,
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

export async function getUserHouseholds(
  env: WorkerBindings,
  userId: number | string
): Promise<HouseholdRow[]> {
  const { rows } = await query<HouseholdRow>(
    env,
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

export async function findHouseholdByInviteCode(
  env: WorkerBindings,
  inviteCode: string
): Promise<HouseholdRow | null> {
  const normalized = String(inviteCode || '').trim().toUpperCase();
  if (!normalized) {
    return null;
  }
  const { rows } = await query<HouseholdRow>(
    env,
    `SELECT id, name, invite_code, enable_contributors, created_by, created_at
     FROM households
     WHERE UPPER(invite_code) = $1`,
    [normalized]
  );
  return rows[0] || null;
}

export async function createHousehold(
  env: WorkerBindings,
  name: string,
  createdByUserId: number | string
): Promise<HouseholdRow> {
  return withTransaction(env, async (client) => {
    let household: HouseholdRow | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const inviteCode = generateInviteCode();
      const { rows: householdRows } = await client.query<HouseholdRow>(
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

    return {
      ...household,
      role: 'admin' as const,
      member_count: 1,
    };
  });
}

export async function addMemberToHousehold(
  env: WorkerBindings,
  householdId: number | string,
  userId: number | string,
  role: 'admin' | 'member' = 'member'
): Promise<Record<string, unknown> | null> {
  const { rows } = await query<Record<string, unknown>>(
    env,
    `INSERT INTO household_members (household_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (household_id, user_id) DO NOTHING
     RETURNING *`,
    [householdId, userId, role]
  );

  if (rows[0]) {
    return rows[0];
  }

  return isHouseholdMember(env, householdId, userId);
}

export async function isHouseholdMember(
  env: WorkerBindings,
  householdId: number | string,
  userId: number | string
): Promise<{
  id: number;
  household_id: number;
  user_id: number;
  role: 'admin' | 'member';
  joined_at: string;
} | null> {
  const { rows } = await query<{
    id: number;
    household_id: number;
    user_id: number;
    role: 'admin' | 'member';
    joined_at: string;
  }>(
    env,
    `SELECT id, household_id, user_id, role, joined_at
     FROM household_members
     WHERE household_id = $1 AND user_id = $2`,
    [householdId, userId]
  );
  return rows[0] || null;
}

export async function getHouseholdMembers(
  env: WorkerBindings,
  householdId: number | string
): Promise<
  Array<{
    id: number;
    name: string;
    email: string;
    picture: string | null;
    role: 'admin' | 'member';
    joined_at: string;
  }>
> {
  const { rows } = await query<{
    id: number;
    name: string;
    email: string;
    picture: string | null;
    role: 'admin' | 'member';
    joined_at: string;
  }>(
    env,
    `SELECT u.id, u.name, u.email, u.picture, hm.role, hm.joined_at
     FROM household_members hm
     INNER JOIN users u ON u.id = hm.user_id
     WHERE hm.household_id = $1
     ORDER BY hm.joined_at ASC`,
    [householdId]
  );
  return rows;
}

export async function createJoinRequest(
  env: WorkerBindings,
  householdId: number | string,
  userId: number | string
): Promise<{ request: Record<string, unknown>; alreadyPending: boolean }> {
  const { rows: existingRows } = await query<Record<string, unknown>>(
    env,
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

  const { rows } = await query<Record<string, unknown>>(
    env,
    `INSERT INTO household_join_requests (household_id, user_id, status)
     VALUES ($1, $2, 'pending')
     RETURNING id, household_id, user_id, status, created_at, reviewed_at`,
    [householdId, userId]
  );

  const { rows: householdRows } = await query<{ name: string }>(
    env,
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

export async function getUserJoinRequests(
  env: WorkerBindings,
  userId: number | string
): Promise<Record<string, unknown>[]> {
  const { rows } = await query<Record<string, unknown>>(
    env,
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

export async function getHouseholdJoinRequests(
  env: WorkerBindings,
  householdId: number | string
): Promise<Record<string, unknown>[]> {
  const { rows } = await query<Record<string, unknown>>(
    env,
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

export async function findJoinRequestById(
  env: WorkerBindings,
  requestId: number | string
): Promise<{
  id: number;
  household_id: number;
  user_id: number;
  status: string;
  reviewed_by: number | null;
  created_at: string;
  reviewed_at: string | null;
} | null> {
  const { rows } = await query<{
    id: number;
    household_id: number;
    user_id: number;
    status: string;
    reviewed_by: number | null;
    created_at: string;
    reviewed_at: string | null;
  }>(
    env,
    `SELECT id, household_id, user_id, status, reviewed_by, created_at, reviewed_at
     FROM household_join_requests
     WHERE id = $1`,
    [requestId]
  );
  return rows[0] || null;
}

export async function reviewJoinRequest(
  env: WorkerBindings,
  requestId: number | string,
  reviewerId: number | string,
  action: 'approve' | 'reject'
): Promise<Record<string, unknown> | null> {
  const nextStatus = action === 'approve' ? 'approved' : 'rejected';
  return withTransaction(env, async (client) => {
    const { rows } = await client.query<{
      id: number;
      household_id: number;
      user_id: number;
      status: string;
      reviewed_by: number;
      created_at: string;
      reviewed_at: string;
    }>(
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

    return updatedRequest as unknown as Record<string, unknown>;
  });
}

export async function cancelJoinRequest(
  env: WorkerBindings,
  requestId: number | string,
  userId: number | string
): Promise<Record<string, unknown> | null> {
  const { rows } = await query<Record<string, unknown>>(
    env,
    `DELETE FROM household_join_requests
     WHERE id = $1 AND user_id = $2 AND status = 'pending'
     RETURNING id, household_id, user_id, status`,
    [requestId, userId]
  );
  return rows[0] || null;
}

export async function removeMemberFromHousehold(
  env: WorkerBindings,
  householdId: number | string,
  userId: number | string
): Promise<Record<string, unknown> | null> {
  const { rows } = await query<Record<string, unknown>>(
    env,
    `DELETE FROM household_members
     WHERE household_id = $1 AND user_id = $2
     RETURNING id, household_id, user_id, role`,
    [householdId, userId]
  );
  return rows[0] || null;
}

export async function updateHouseholdSettings(
  env: WorkerBindings,
  householdId: number | string,
  { enableContributors }: { enableContributors?: boolean } = {}
): Promise<HouseholdRow | null> {
  const { rows } = await query<HouseholdRow>(
    env,
    `UPDATE households
     SET enable_contributors = COALESCE($1, enable_contributors)
     WHERE id = $2
     RETURNING id, name, invite_code, enable_contributors, created_by, created_at`,
    [typeof enableContributors === 'boolean' ? enableContributors : null, householdId]
  );
  return rows[0] || null;
}

/** Short-lived one-time nonce store for mobile OAuth polling (atomic via Postgres). */
export async function storeMobileAuthNonce(
  env: WorkerBindings,
  nonce: string,
  token: string,
  ttlSeconds = 120
): Promise<void> {
  // Best-effort cleanup of expired rows
  await query(env, `DELETE FROM mobile_auth_nonces WHERE expires_at <= NOW()`).catch(
    () => {}
  );
  await query(
    env,
    `INSERT INTO mobile_auth_nonces (nonce, token, expires_at)
     VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 second'))
     ON CONFLICT (nonce) DO UPDATE SET
       token = EXCLUDED.token,
       expires_at = EXCLUDED.expires_at`,
    [nonce, token, ttlSeconds]
  );
}

export async function consumeMobileAuthNonce(
  env: WorkerBindings,
  nonce: string
): Promise<string | null> {
  const { rows } = await query<{ token: string }>(
    env,
    `DELETE FROM mobile_auth_nonces
     WHERE nonce = $1 AND expires_at > NOW()
     RETURNING token`,
    [nonce]
  );
  return rows[0]?.token ?? null;
}
