# ProtonSearch developer dashboard

A private web page for the opt-in usage stats in the `protonsearch-analytics` Supabase
project. Static HTML, CSS and JS with no dependencies and no build step.

## What it shows

- Stat tiles with changes against the previous period of the same length: active users,
  total and new installs, average DAU, startup and search time, errors and crashes, and
  the share of new installs that finished setup.
- Daily charts for DAU, WAU, MAU, new installs, sessions, startup time, search time and
  errors. The previous period is the dashed gray line. Hover any chart for exact values,
  and open "Table" under it for the numbers.
- Feature adoption, AI usage, app versions, retention by install day (day 1, week 1,
  month 1) and a plain-language summary.
- Date range: 7, 30 or 90 days, or any range up to 400 days.

## How access works

The raw `usage_days` table is insert-only for the app. The dashboard reads everything
through one database function, `public.dashboard(p_from, p_to)`. It runs only for a
signed-in user whose id is in `analytics.developers`; everyone else gets "permission
denied".

## Set up

1. Copy `config.example.js` to `config.local.js` (gitignored) and fill in the project URL
   and publishable key. The same values are in `apps/desktop/src-tauri/oauth.local.json`
   under `supabase`.
2. Create your developer account: Supabase dashboard > protonsearch-analytics >
   Authentication > Users > Add user (email and password).
3. Allow it, in the SQL editor:

   ```sql
   insert into analytics.developers (user_id)
   select id from auth.users where email = 'you@example.com';
   ```

4. Serve this folder (any static server), for example:

   ```powershell
   python -m http.server 5180 --bind 127.0.0.1 --directory apps/dashboard
   ```

   Then open http://127.0.0.1:5180 and sign in. `?demo` shows generated data without
   signing in.

To remove a developer, delete their row from `analytics.developers`.
