# Passport Studio

The Render service serves the app and its local processing tools together. Use Node 24, run `npm ci`, then `npm start`. Open http://localhost:8787. Use `npm test` for server regression tests. The server needs no photo API keys for standard editing.

## Print a sheet

Choose a clear portrait showing one face and all the hair. The browser downloads OpenCV and MediaPipe from the signed-in Render site. The editor searches overlapping regions and checks rotated views before cropping the high-resolution original. Studio lighting uses filtered pixels and local exposure measurements without generating facial features. The developer's computer can stay off. Hosting and bandwidth are separate from photo processing. The browser detects eye positions, estimates the foreground and adjusts exposure. Review the edges, skin tone and framing. Use **Edit photo → Framing & rotation** to adjust placement, zoom and angle. If detection fails, use the manual controls or try another photo. If a clean mask cannot be produced, the original background stays visible.

Check the issuing authority's current rules before submission. The framing is a guide. Review the A4 preview, download the Word file and print at actual size with scaling disabled. A 35 × 45 mm photo is embedded at 413 × 531 pixels with explicit physical dimensions.

## Privacy and security

- Standard edits keep images on the device. Browser-reported jobs and export metadata exclude photo bytes, filenames and paths. Successful exports count generated documents, not physical prints. Clear the active portrait with Start another photo or reload the tab.
- API access is same-origin. Admin access requires ADMIN_OWNER_SUB, ADMIN_MFA_KEY, ADMIN_PATH_SECRET, ADMIN_USERNAME and ADMIN_PASSWORD_HASH in the server environment. Use the existing scrypt format from admin/generate-password-hash.js. HTTPS cookies are automatic on Render. Use an unguessable secret path. Keep secrets out of Git.
- For cloud editing set PHOTOROOM_API_KEY, GEMINI_API_KEY, GEMINI_MODEL and STUDIO_AI_ACCESS_CODE (at least 16 characters) on the server. Set STUDIO_ENABLE_CLOUD_EDIT=false to disable. With consent, the framed portrait goes to the PhotoRoom Remove Background API. Only a validated cutout composited over white goes to Gemini. A failed removal stops the request. If Gemini has no quota or returns no image, the PhotoRoom cutout remains available for the Word sheet. Provider credits may apply. Review the result before exporting copies.
- Model files are served locally. The main page blocks inline JavaScript and remote connections. OpenCV's dynamic bindings run in a separate short-lived worker with a restricted policy. Library notices are available at /vision/notice.txt.
- Runtime files in data/ are local to the instance. Admin session digests, MFA state and security history are in PostgreSQL. API request logging has been removed. Earlier proxy documentation in docs/ describes the previous workflow.

## Model sources

- [MediaPipe BlazeFace short range, float16 v1](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite)
- [MediaPipe selfie segmentation, float16 v1](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite)

The model files are in studio-assets/models. Keep npm runtime versions pinned and test both portrait processing and Word export after upgrading.

## Neon PostgreSQL

The Node server reads DATABASE_URL from the environment, then .env.local and .env in that order. Never commit credentials. Set the pooled DATABASE_URL as a private Render environment variable for the deployed service. The local Neon CLI link and credentials stay on this machine.

At startup the app creates passport_studio.site_settings if needed. The first initialization seeds maintenance mode and the visitor message from the existing local settings if present. It never replaces an existing database row on restart. Without DATABASE_URL the previous file storage remains available. A configured database failure does not silently switch writes to disk. The migration imports available historical metadata from local SQLite without copying the photographs. Google profiles, sessions and statistics use Neon. See [owner release notes](docs/OWNER.md) before production deployment.

Run npm run db:check to initialize the settings table and verify a write inside a rolled-back transaction. npm test uses isolated local settings. If a local resolver cannot find the Neon host, NEON_DNS_FALLBACK=true enables a Google DNS-over-HTTPS lookup for the Neon hostname after a local DNS failure. TLS hostname verification remains enabled.

## Mandatory Google Sign-In

Set GOOGLE_CLIENT_ID to a Google OAuth Web application client ID. Register https://passport-photo-studio-backend.onrender.com and http://localhost:8787 as authorized JavaScript origins. A client secret is not needed. Configure DATABASE_URL before starting the service. Without the database or client ID the studio stays locked.

Google supplies verified email and profile fields. Neon stores them under passport_studio.google_users, keyed by Google subject. Successful logins append to google_logins. Session cookies expire after seven days. Only session hashes are stored in google_sessions. Sign out on shared computers. Admin pages require a Google session and separate admin credentials. In-memory sign-in challenges assume a single instance.

## Private history

Save to History uploads only the final print PNG to Neon. The signed-in Google subject owns up to 20 distinct photos until deleted. Older activity records contain no photos. Apply the saved_photos table definition in admin/schema.sql and its grant in admin/runtime.sql before deploying. History downloads reuse the stored pixels without cloud editing.
