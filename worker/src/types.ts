export interface AuthUser {
  id: number;
  google_id: string;
  email: string;
  name: string;
  picture: string | null;
  created_at: string;
}

/**
 * Secrets injected at runtime via `wrangler secret put` (or `.dev.vars` locally),
 * merged with the Wrangler-generated `Env` bindings/vars in `worker-configuration.d.ts`.
 */
export interface WorkerBindings extends Env {
  DATABASE_URL: string;
  JWT_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_CALLBACK_URL?: string;
  CLIENT_URL?: string;
}

export interface AppVariables {
  user: AuthUser;
}

export interface AppEnv {
  Bindings: WorkerBindings;
  Variables: AppVariables;
}
