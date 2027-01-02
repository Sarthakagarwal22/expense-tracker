import { query } from '../db';
import { randomHex, sha256Hex } from '../auth';
import type { WorkerBindings } from '../types';

export const TOKEN_PREFIX = 'et_auto_';

export async function createToken(
  env: WorkerBindings,
  {
    userId,
    householdId,
    label = 'iOS Shortcut',
  }: { userId: number | string; householdId: number | string; label?: string }
): Promise<{ token: string; meta: Record<string, unknown> }> {
  const rawToken = `${TOKEN_PREFIX}${randomHex(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const displayPrefix = `${rawToken.slice(0, 16)}...`;
  const cleanLabel =
    String(label || 'iOS Shortcut').trim().slice(0, 100) || 'iOS Shortcut';

  const { rows } = await query<Record<string, unknown>>(
    env,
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

export async function listByUser(
  env: WorkerBindings,
  userId: number | string
): Promise<Record<string, unknown>[]> {
  const { rows } = await query<Record<string, unknown>>(
    env,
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

export async function findActiveByRawToken(
  env: WorkerBindings,
  rawToken: string
): Promise<{
  token_id: number;
  user_id: number;
  household_id: number;
  enable_contributors: boolean;
} | null> {
  if (typeof rawToken !== 'string' || !rawToken.startsWith(TOKEN_PREFIX)) {
    return null;
  }
  const tokenHash = await sha256Hex(rawToken.trim());

  const { rows } = await query<{
    token_id: number;
    user_id: number;
    household_id: number;
    enable_contributors: boolean;
  }>(
    env,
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

export async function revokeToken(
  env: WorkerBindings,
  id: number | string,
  userId: number | string
): Promise<{ id: number } | null> {
  const { rows } = await query<{ id: number }>(
    env,
    `DELETE FROM automation_tokens
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}
