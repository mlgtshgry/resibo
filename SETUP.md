# Setting up Resibo on GitHub and Supabase

Do these in order. Button names may differ slightly if the sites have changed.

**Never put these in GitHub or in a chat:** your Supabase secret key (`sb_secret_…`), database password, or Claude API key.

## 1. Supabase: the database

1. Sign up at https://supabase.com and create a project. Choose the Singapore region, which is close to the Philippines.
2. Open **SQL Editor**, paste everything from `supabase/schema.sql`, and press **Run**.
3. Go to **Authentication > Users > Add user**. Enter your email and a strong password, and turn on **Auto Confirm User**.
4. In the **Authentication** sign-in settings, turn off **Allow new users to sign up**. Only people you add can then sign in.

## 2. Connect the app

In Supabase, copy the **Project URL** and the **publishable key** (`sb_publishable_…`) into `config.js`:

```js
window.RESIBO = {
  url: "https://yourproject.supabase.co",
  key: "sb_publishable_...",
};
```

Both are meant to be public. The rules in `schema.sql` protect your entries.

## 3. GitHub Pages: the website

1. In GitHub Desktop, go to **File > Add local repository** and choose this folder. If it offers to **create a repository** here, accept. Keep the name `resibo`, and leave Git ignore and License on **None**.
2. If it lists files under **Changes**, type a short summary and press **Commit to main**. Then press **Publish repository**, untick **Keep this code private**, and publish. Free GitHub accounts need a public repository for Pages. Your code is public, but your entries aren't: they're in Supabase.
3. Open the repository on github.com and go to **Settings > Pages**. Under **Deploy from a branch**, choose `main` and `/ (root)`, then **Save**.
4. After a minute or two, your app is at `https://YOUR-USERNAME.github.io/resibo/`.
5. In Supabase, go to **Authentication > URL Configuration**. Set that address as the **Site URL** and add it to **Redirect URLs**. Password resets need this.

To update the app later, commit in GitHub Desktop and press **Push origin**. Pages updates by itself after a minute or two.

On your iPhone, open the address in Safari, sign in, then tap **Share > Add to Home Screen**.

### Using it without signal

There's nothing to set up. Open the app once with signal and sign in. After that it opens without signal, and you can log, edit and delete as usual.

- Changes are saved on the phone, then sync by themselves when you have signal and the app is open. A note on Home says how many are waiting.
- Scanning and signing in still need signal.
- **Don't delete the app or clear Safari's data while changes are waiting.** They exist only on that phone until they sync.
- If you edit the same entry on two devices, the one that syncs last is kept.

## 4. Scanning (optional, paid)

The app works without this. You would just type entries in.

1. Sign up at https://platform.claude.com, add a small amount of credit, set a monthly spend limit, and create an API key.
2. In Supabase, go to **Edge Functions > Deploy a new function > Via Editor**. Name it exactly `scan`, paste everything from `supabase/functions/scan/index.ts`, and deploy.
3. In **Edge Functions > Secrets**, add:

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your Claude API key |
| `ALLOWED_EMAILS` | the email you sign in with (separate several with commas) |
| `DAILY_SCANS` | optional, scans per person per day. Default is 40 |
| `SCAN_MODEL` | optional. Default is `claude-opus-5-5`. `claude-haiku-5-5` costs much less but may misread more |

## 5. Notifications (optional, free)

Real iPhone notifications a little after 8 in the morning, even when the app is closed. You need iOS 16.4 or newer.

1. In Supabase, open **SQL Editor**, paste everything from `supabase/notifications.sql`, and press **Run**. Step 1 must be done first.
2. Go to **Edge Functions > Deploy a new function > Via Editor**. Name it exactly `remind`, paste everything from `supabase/functions/remind/index.ts`, and deploy.
3. Open the `remind` function's settings, turn **off** "Verify JWT", and save. The morning schedule can't reach the function while this is on. It stays protected, because the function checks every caller itself.
4. On your iPhone, open Resibo **from its Home Screen icon**, not from Safari.
5. Go to **Accounts > Notifications > Turn on notifications**, and tap **Allow**.
6. Tap **Send a test**.

There are no keys to copy. The function makes its own.

You get at most one notification a day, for:

- bills, loans, insurance and utang coming due or overdue, until you mark them paid
- sweldo day, if you've set your sweldo
- running short in the next 14 days, if you've entered how much your sweldo is

Names and amounts can show on your lock screen. To hide them, go to iPhone **Settings > Notifications > Resibo > Show Previews**.

## 6. Move what you've already logged

1. In the Claude version, go to **Accounts > Save full backup**.
2. In the new version, go to **Accounts > Restore a backup** and pick that file.

Restoring only adds what's missing, so it's safe to repeat. The two versions don't sync, so use only the new one after this.

## If something goes wrong

| What you see | What to check |
|---|---|
| "Not connected to Supabase yet" | `config.js` is empty or wasn't uploaded |
| "That email and password don't match" | The user was added in step 1.3 |
| "Can't reach your saved data" | The project may be paused (free projects pause when unused). Restore it from the Supabase dashboard |
| "Not synced yet" | Open the app with signal and leave it open for a moment. If it stays, check that the Supabase project isn't paused |
| "The scan function isn't set up" | The function must be named `scan` |
| "Your email isn't on the list" | `ALLOWED_EMAILS` must match the email you sign in with |
| "First add Resibo to your Home Screen" | You opened it in Safari. Open it from the Home Screen icon |
| "The remind function isn't set up" | The function must be named `remind` |
| "Run notifications.sql in Supabase first" | Step 5.1 |
| "The morning reminders can't run yet" | Step 5.3: turn off Verify JWT |
| The test arrives but no morning reminder | Nothing may be due that day. Otherwise, the project may be paused (see above), or look in **Integrations > Cron** for `resibo-reminders` |
