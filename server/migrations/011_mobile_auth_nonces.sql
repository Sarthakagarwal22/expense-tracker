-- Short-lived one-time nonces for mobile OAuth polling (stateless Cloudflare Workers)
CREATE TABLE IF NOT EXISTS mobile_auth_nonces (
  nonce VARCHAR(64) PRIMARY KEY,
  token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_nonces_expires_at
  ON mobile_auth_nonces (expires_at);
