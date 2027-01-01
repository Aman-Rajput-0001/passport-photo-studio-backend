# Passport Photo Studio - Architecture

This document explains how the project works without hiding the important
details behind AI-generated code.

## Big picture

```text
Browser (passport-photo-word-generator.html)
        |
        | HTTP: /api/status, /api/ai-enhance
        v
Node + Express (server.js)
        |
        +--> PhotoRoom (cutout) then Gemini (lighting)
        +--> Neon PostgreSQL (metadata)
        +--> admin/router.js     (private admin APIs)
```

## Request lifecycle

### Background removal and lighting

After consent, the authenticated browser sends a cropped portrait to POST /api/ai-enhance. The server checks the studio code and limits, strips metadata and sends the file to PhotoRoom. Only the validated white-backed cutout goes to Gemini. A failed first stage stops processing. If lighting fails, the cutout can still be used for the Word export.

The API keys stay in the backend `.env`; they must never be placed in HTML or
browser JavaScript.

## File responsibilities

| File | Responsibility |
| --- | --- |
| `server.js` | Express app, configuration, upload validation, external APIs, logging |
| `database.js` | SQLite setup and upload metadata queries |
| `admin/router.js` | Admin login, sessions, CSRF checks, logs, maintenance state |
| `admin/index.html` | Admin dashboard markup |
| `admin/app.js` | Admin dashboard browser behavior |
| `admin/style.css` | Admin dashboard styles |
| `passport-photo-word-generator.html` | Main UI and local image-processing pipeline |
| `.env` | Local secrets and configuration; never commit it |
| `.env.example` | Safe configuration template |
| `data/` | Runtime database, site state, and uploaded files |

## Important design decisions

- Image uploads use memory storage, which avoids temporary upload files but
  means the 12 MB limit must remain in place.
- Maintenance mode is an application state, not a process shutdown. This keeps
  the admin panel available while public processing endpoints return `503`.
- The browser performs crop, filters, and document generation locally. The
  server is mainly a secure API proxy and metadata store.
- The server logs both HTTP requests and meaningful events so failures can be
  traced from the terminal or admin panel.

## Suggested future structure

When the project grows, split `server.js` gradually:

```text
src/
  config.js              # environment variables and validation
  middleware/
    upload.js             # multer configuration
    logging.js            # request/event logging
  routes/
    health.js
    image.js              # cloud editing
    status.js
  services/
    photoroom.js
    ai-enhancement.js
  app.js
  server.js               # only starts the HTTP server
```

Do not do this as a blind move. First understand one route, move it with a
small test, then move the next route.
