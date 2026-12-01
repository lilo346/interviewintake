# Interview Intake

A small web app for magazine interviews:

1. **You** create an interview: who it's for, subject, magazine issue, tags, any custom fields (writer, section, word count…), a list of questions, and photo instructions.
2. The app gives you a **private link** to send to the interviewee.
3. **They** open the link (no account needed), answer the questions (answers autosave, so they can come back later), upload photos with captions and photo credits, and submit.
4. **You** follow progress on the **dashboard**: interviews are grouped by issue (or subject or status), and you can filter by issue, subject, tag or status, or search across names and answers. Each interview has a page with all answers and photos, plus downloads (`.md` text or a `.zip` with text and photos).

## Run it

Requires Node.js 18+.

```bash
npm install
cp .env.example .env   # then edit .env and set ADMIN_PASSWORD
npm start
```

Open http://localhost:3000 and log in with `ADMIN_PASSWORD`.

## Settings (`.env`)

| Variable | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Password for the dashboard (**required**) |
| `PUBLICATION_NAME` | Shown at the top of interviewee pages |
| `BASE_URL` | Public address used to build interview links, e.g. `https://interviews.yourmag.com` |
| `PORT` | Port to listen on (default 3000) |
| `DATA_DIR` | Where answers and photos are stored (default `./data`) |
| `MAX_PHOTO_MB` | Max size per photo (default 25) |

## Features

- Question editor: add, reorder, mark required, add hints, or paste a whole list at once
- Custom fields per interview for anything you want to track
- Deadlines, with overdue ones highlighted on the dashboard
- Status tracking: Not opened → Opened → In progress → Submitted
- Photo uploads (JPG, PNG, HEIC, WebP, GIF, TIFF) with caption + credit, at original quality
- After submitting, the interviewee's page is locked. You can **reopen** it, **generate a new link** (the old one stops working), **duplicate** an interview to reuse its questions for someone else, or delete it.
- Private notes only you can see

## Hosting

All data lives in `DATA_DIR` (a `db.json` file plus an `uploads/` folder), so **back up that folder**. Make sure your host keeps it between deploys (a persistent disk/volume). Run behind HTTPS in production: anyone with an interview link can open it, so links should only travel over HTTPS.
