ALTER TABLE passport_studio.google_users ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false;
ALTER TABLE passport_studio.google_users ADD COLUMN IF NOT EXISTS last_active timestamptz;
ALTER TABLE passport_studio.site_settings ADD COLUMN IF NOT EXISTS controls jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS passport_studio.announcements(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, message text NOT NULL, kind text NOT NULL,
 starts timestamptz NOT NULL, ends timestamptz, dismissible boolean NOT NULL, published boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS passport_studio.photo_jobs(
 id text PRIMARY KEY, google_sub text REFERENCES passport_studio.google_users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), width numeric, height numeric, bytes int, format text, background text,
 device text, mode text NOT NULL, status text NOT NULL, duration int, legacy_copies int);
CREATE TABLE IF NOT EXISTS passport_studio.photo_exports(
 id text PRIMARY KEY, google_sub text REFERENCES passport_studio.google_users ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), width numeric NOT NULL,height numeric NOT NULL,copies int NOT NULL,device text);
CREATE TABLE IF NOT EXISTS passport_studio.ai_usage(
 google_sub text REFERENCES passport_studio.google_users ON DELETE CASCADE, day date, requests int NOT NULL, PRIMARY KEY(google_sub,day));
CREATE TABLE IF NOT EXISTS passport_studio.admin_mfa(
 owner text PRIMARY KEY, encrypted text, counter bigint NOT NULL DEFAULT -1, recovery jsonb NOT NULL DEFAULT '[]',
 password_hash text, pending text, pending_session text, pending_until timestamptz);
CREATE TABLE IF NOT EXISTS passport_studio.admin_sessions(
 digest text PRIMARY KEY, owner text NOT NULL, google_digest text NOT NULL REFERENCES passport_studio.google_sessions(digest) ON DELETE CASCADE,
 csrf text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
 device text NOT NULL, version text NOT NULL);
CREATE TABLE IF NOT EXISTS passport_studio.admin_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
 action text NOT NULL, target text);
CREATE INDEX IF NOT EXISTS jobs_time ON passport_studio.photo_jobs(created_at);
CREATE INDEX IF NOT EXISTS jobs_user ON passport_studio.photo_jobs(google_sub,created_at);
CREATE INDEX IF NOT EXISTS exports_time ON passport_studio.photo_exports(created_at);
CREATE INDEX IF NOT EXISTS exports_user ON passport_studio.photo_exports(google_sub,created_at);
CREATE INDEX IF NOT EXISTS logins_time ON passport_studio.google_logins(signed_in_at);
CREATE INDEX IF NOT EXISTS google_session_by_user ON passport_studio.google_sessions(google_sub);
CREATE INDEX IF NOT EXISTS audit_time ON passport_studio.admin_audit(created_at);

CREATE TABLE IF NOT EXISTS passport_studio.saved_photos (
 id uuid PRIMARY KEY,
 google_sub text NOT NULL REFERENCES passport_studio.google_users ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 width double precision NOT NULL CHECK (width BETWEEN 10 AND 100),
 height double precision NOT NULL CHECK (height BETWEEN 10 AND 140),
 digest text NOT NULL,
 image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 6291456),
 UNIQUE(google_sub,digest)
);
