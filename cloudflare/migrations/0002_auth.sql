CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  codigo TEXT NOT NULL REFERENCES personas(codigo) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_sessions_user ON auth_sessions(codigo);
CREATE INDEX auth_sessions_expiration ON auth_sessions(expires_at);

CREATE TABLE auth_invitations (
  codigo TEXT PRIMARY KEY REFERENCES personas(codigo) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_invitations_expiration ON auth_invitations(expires_at);

CREATE TABLE auth_passkeys (
  credential_id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL REFERENCES personas(codigo) ON DELETE CASCADE,
  rp_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL
);
CREATE INDEX auth_passkeys_user ON auth_passkeys(codigo, rp_id);

CREATE TABLE auth_challenges (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL REFERENCES personas(codigo) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  action TEXT NOT NULL,
  session_hash TEXT,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_challenges_user ON auth_challenges(codigo);
CREATE INDEX auth_challenges_expiration ON auth_challenges(expires_at);

CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_rate_limits_expiration ON auth_rate_limits(expires_at);

CREATE TABLE auth_bootstrap (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  activated_at INTEGER NOT NULL
);
