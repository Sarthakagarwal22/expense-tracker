import { SignJWT, jwtVerify } from 'jose';
import type { Context, Next } from 'hono';
import { AppError } from './errors';
import * as userModel from './models/userModel';
import type { AppEnv, WorkerBindings } from './types';

function getJwtSecretBytes(env: WorkerBindings): Uint8Array {
  const secret = env.JWT_SECRET || 'dev-jwt-secret';
  return new TextEncoder().encode(secret);
}

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

export async function signToken(
  env: WorkerBindings,
  user: { id: number | string; email: string }
): Promise<string> {
  const expiresIn = env.JWT_EXPIRES_IN || '7d';
  return new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(getJwtSecretBytes(env));
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  const authHeader = c.req.header('authorization') || c.req.header('Authorization');
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      let sub: string | undefined;
      try {
        const verified = await jwtVerify(token, getJwtSecretBytes(c.env));
        sub = verified.payload.sub;
      } catch {
        sub = undefined;
      }

      if (sub) {
        const user = await userModel.findById(c.env, sub);
        if (user) {
          c.set('user', user);
          return next();
        }
      }
    }
  }

  throw new AppError('Authentication required', 401);
}
