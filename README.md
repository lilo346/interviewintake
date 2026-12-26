# Interview Intake

A small web app for magazine interviews:

1. **You** create an interview: who it's for, subject, magazine issue, tags, any custom fields (writer, section, word count…), a list of questions, and photo instructions.
2. The app gives you a **private link** to send to the interviewee.
3. **They** open the link (no account needed), answer the questions (answers autosave, so they can come back later), upload photos with captions and photo credits, and submit.
4. **Emails**: the app emails the invitation for you and sends reminders until they submit (see below).
5. **You** follow progress on the **dashboard**: interviews are grouped by issue (or subject or status), and you can filter by issue, subject, tag or status, or search across names and answers. Each interview has a page with all answers and photos, plus downloads (`.md` text or a `.zip` with text and photos).

## Drafts

Use **Save as draft** on the new-interview form to save an interview before sending it. While it's a draft, its link is switched off (the interviewee sees "not ready yet"), and no invitation or reminders go out. You can keep editing it with **Save draft**, and check it with **Preview**, which shows the interviewee's page read-only. **Make ready** (on the interview page, or **Save & make ready** on the edit form) switches the link on and can email the invitation at the same time. An interview that nobody has opened yet can be moved back to drafts. Duplicated interviews start as drafts. The dashboard counts and filters drafts.

## Question templates

**Templates** (top bar) holds reusable starting points for interviews: questions (with hints and required flags, drag to reorder), the intro message, photo settings, and optional pre-filled subject, tags and custom fields. When you start a new interview, pick a template at the top of the form (or **Blank**); the default one is pre-selected. Switching template keeps the name, email and issue you've typed. To use a template on an interview you've already created, open **Edit** and choose one under **Apply a template**: **Replace questions** swaps them (questions that already have an answer are kept), **Add to questions** adds the ones you don't have yet. Nothing is saved until you save the interview. Changes you make on an interview only affect that interview, and editing a template never changes interviews already created from it. Any interview's questions can be turned into a template with **Save questions as a template**. The questions every interview used to start with are kept as the "Standard interview" template.

## Exporting

- **Per interview**: download the text (`.md`) or a `.zip` with the text, a Word/Google-Docs-friendly `.html` document and all photos.
- **Per issue**: on the dashboard (grouped by issue) each issue has **Export issue (.zip)**. **Export these** downloads whatever the current filters show (e.g. one issue, submitted only). The zip holds a combined document of every interview (opens in Word, Google Docs or a browser for printing), a Markdown version, a `summary.csv` for spreadsheets, and a folder per interview with its text and photos.

## WordPress

Settings → **WordPress**: enter the blog address, a WordPress username (Author, Editor or Administrator) and an **Application Password** (WordPress → Users → Profile → Application Passwords). Then each interview has **Send to WordPress**, which uploads the photos (with captions and credits), and creates a **draft** post: Q&A with bold questions or headings, photos spread through the article or at the end, the first photo as featured image, a category and the interview's tags. Nothing is published until you publish it in WordPress. The connection can also be set with the `WP_URL`, `WP_USER` and `WP_APP_PASSWORD` environment variables.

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
| `SMTP_HOST` | Mail server for sending, e.g. `smtp.hostinger.com` |
| `SMTP_PORT` | `465` (SSL, default) or `587` |
| `SMTP_USER` | Mailbox address emails are sent from |
| `SMTP_PASS` | That mailbox's password |
| `MAIL_FROM_NAME` | Optional sender name (defaults to `PUBLICATION_NAME`) |

## Email invitations & reminders

- **Invitation**: tick "Email the invitation" when creating an interview, or use **Send invitation** on its page (you can edit the message before it goes).
- **Reminders**: **Send reminder now** on the interview page, plus automatic reminders every N days (up to a maximum) and 2 days before the deadline. They're only sent during the hours you choose, and stop once the interviewee submits. You can pause them for any interview.
- **Settings** page: reply-to address, time zone and sending hours, reminder defaults, and the wording of both emails (with placeholders like `{first_name}` and `{link}`). There's also a "Send test email" button.
- The email history for each interview shows every email sent and any that failed.

The app sleeps when nobody is using it, so set up an **hourly scheduled job** that opens `https://YOUR-DOMAIN/cron/reminders` (e.g. `curl -fsS https://YOUR-DOMAIN/cron/reminders`). Reminders are also checked whenever someone uses the app.

## Features

- Question editor: add, reorder, mark required, add hints, or paste a whole list at once
- Custom fields per interview for anything you want to track
- Deadlines, with overdue ones highlighted on the dashboard
- Status tracking: Not opened → Opened → In progress → Submitted
- Photo uploads (JPG, PNG, HEIC, WebP, GIF, TIFF) with caption + credit, at original quality
- After submitting, the interviewee's page is locked. You can **reopen** it, **generate a new link** (the old one stops working), **duplicate** an interview to reuse its questions for someone else, or delete it.
- Private notes only you can see
- Light and dark mode: follows your device setting by default; the ☾/☀ button (top bar, or top-right corner on interviewee pages) switches it and remembers your choice in that browser

## Hosting

All data lives in `DATA_DIR` (a `db.json` file plus an `uploads/` folder), so **back up that folder**. Make sure your host keeps it between deploys (a persistent disk/volume). Run behind HTTPS in production: anyone with an interview link can open it, so links should only travel over HTTPS.

## Contributor submissions

The dashboard can also show stories and feature requests from the contributor site.

1. In the contributor site's admin, open **Connection** and press **Make a key**.
2. Here, open **Settings → Contributor submissions**, paste the site address and the key, and save.

Submissions stay stored on the contributor site. **Start interview** on a submission opens a new interview with their details filled in, links the two, and marks the submission as accepted. If the contributor site can't be reached, interviews keep working.
