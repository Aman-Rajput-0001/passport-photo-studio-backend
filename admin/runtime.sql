-- Run as the migration owner after creating a new dedicated login.
GRANT USAGE ON SCHEMA passport_studio TO passport_runtime;
GRANT SELECT,INSERT,UPDATE ON passport_studio.google_users,passport_studio.announcements,
 passport_studio.ai_usage,passport_studio.admin_mfa TO passport_runtime;
GRANT SELECT,INSERT ON passport_studio.google_logins,passport_studio.photo_jobs,
 passport_studio.photo_exports,passport_studio.admin_audit TO passport_runtime;
GRANT SELECT,UPDATE ON passport_studio.site_settings TO passport_runtime;
GRANT SELECT,INSERT,DELETE ON passport_studio.google_sessions TO passport_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON passport_studio.admin_sessions TO passport_runtime;
GRANT USAGE ON SEQUENCE passport_studio.google_logins_id_seq,passport_studio.announcements_id_seq,
 passport_studio.admin_audit_id_seq TO passport_runtime;

GRANT SELECT,INSERT,DELETE ON passport_studio.saved_photos TO passport_runtime;
