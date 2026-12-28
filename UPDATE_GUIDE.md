# Update Guide

How to keep the hello_web data pages current. These instructions are written so
that a person **or** a scheduled AI agent (e.g. via `/schedule`) can follow them.

---

## Asian Businesses (`asian_businesses.html`)

**Edit only [`data/asian_businesses.js`](data/asian_businesses.js).** The HTML
page renders everything from that file; never put business data in the HTML.
The field reference is in the comment at the top of the data file.

### Scope rules

- **Area:** Seattle (all neighborhoods, especially Chinatown-ID, Capitol Hill,
  Beacon Hill), Bellevue, Kirkland, Bothell, Kenmore, Redmond, Lynnwood, Renton.
  - Exceptions already approved: 99 Ranch Market (Edmonds, Kent) and Great Wall
    Shopping Mall (Kent). Do not add other out-of-area places without asking.
- **Culture:** Asian-owned or Asian-focused — Chinese, Taiwanese, Japanese,
  Korean, Vietnamese, Thai, Filipino, Malaysian, Indonesian, etc.
  - **Do not include Indian / South Asian businesses** (owner's request).
- **Categories:** use the 9 in `categories`. Keep each category sorted by name
  (the page sorts automatically, but keep the file tidy too).
- **One entry per business.** Branches of the same business go in its
  `locations` array — never create a second entry for another branch.
- **Never guess.** Leave `address`, `phone` or `website` as `""` if it can't
  be confirmed; set `verified: false` and explain in `note` when a key field
  relies on a single or third-party source.
- **Only list places that are open.** Permanently closed places move to
  `excluded` with `reason: "closed"` so they are not re-added later.

### Weekly update checklist

1. **Re-verify the oldest entries first.** Sort by `lastChecked` and re-check
   the ~25 oldest (rotate so every entry is checked about once a month).
   For each one, confirm it is still open and that address/phone/website are
   current. Then set `lastChecked` to today.
2. **Closures:** remove permanently closed businesses (or closed branches from
   `locations`) and add them to `excluded` with a short `detail`.
   For *temporary* closures, keep the entry and explain in `note`.
3. **New openings:** add up to ~5 notable new Asian businesses per week that
   fit the scope rules (check `excluded` first). Fill every field you can
   verify and cite `sources`.
4. **Re-check `excluded` items marked "temporarily"** (e.g. Xi'an Noodles
   U District) and restore them if they reopened.
5. Set `lastUpdated` at the top of the data file to today's date.
6. **Validate:** run
   `node -e 'global.window={};require("./data/asian_businesses.js");console.log(window.ASIAN_BUSINESSES_DATA.businesses.length)'`
   from the project folder. It must print a number (no syntax error).
7. **Log the changes** in [`CHANGELOG.md`](CHANGELOG.md) under a new dated
   heading: Added / Removed / Updated, one line per business with the reason.

### Automated macOS `launchd` + Antigravity CLI (`agy`) job (Wednesdays at 5:00 PM)

This repo runs an unattended weekly update every **Wednesday at 5:00 PM** via
macOS `launchd` (`~/Library/LaunchAgents/com.honghaiz.hello-web-weekly.plist`)
and [`scripts/run_weekly.sh`](scripts/run_weekly.sh) -> [`scripts/weekly_update.mjs`](scripts/weekly_update.mjs),
invoking the Antigravity CLI (`agy`) in headless `stream-json` mode with
`--json-schema` and live web search.

- **Install & sign in to `agy` (one-time):**
  ```bash
  curl -fsSL https://antigravity.google/cli/install.sh | bash
  ~/.local/bin/agy   # sign in once, then /exit
  ```
- **Dry-run test (checks 5 entries without editing files):**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh --dry-run --limit 5
  ```
- **Run unit tests:**
  ```bash
  node --test /Users/honghaiz/my_apps/hello_web/scripts/test_weekly_update.mjs
  ```
- **Load & test `launchd` schedule:**
  ```bash
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.honghaiz.hello-web-weekly.plist
  launchctl kickstart -k gui/$(id -u)/com.honghaiz.hello-web-weekly
  ```
- **Inspect or undo weekly commits:**
  ```bash
  git -C /Users/honghaiz/my_apps/hello_web show --stat
  git -C /Users/honghaiz/my_apps/hello_web revert HEAD
  ```

---

## Seattle Events (`seattle_events.html`)

**Edit only [`data/seattle_events.js`](data/seattle_events.js)** (or let [`scripts/update_events.mjs`](scripts/update_events.mjs) maintain it).
The Wednesday 5:00 PM `launchd` runner [`scripts/run_weekly.sh`](scripts/run_weekly.sh)
updates **both** Asian Businesses and Seattle Events together by default.

### Scope & rules
- **Rolling window:** **4 weeks (28 days)** ahead from the run date (`--window-days 28`).
- **Area:** Broader Greater Seattle & Puget Sound — Seattle (`seattle`), Eastside (`eastside`: Bellevue, Kirkland, Redmond, Bothell, Kenmore, Issaquah, Woodinville, Renton), Snohomish County / North (`north`: Lynnwood, Edmonds, Everett, Stanwood), and nearby Puget Sound (`south`: Tukwila, Kent, Auburn, Tacoma, Puyallup, Bainbridge).
- **Automatic pruning:** Events with `endDate < today` are removed automatically each run.
- **Verification & cancellations:** Surviving events are re-checked with `agy`; an event is only removed for cancellation if `confidence: "high"` and `>= 2` independent domains confirm it (otherwise `verified: false` + warning note).
- **Empty-list safety guard:** If pruning + failed search would leave `0` events, no files are overwritten and a diagnostic file is written to `logs/events-proposal-*.json` (`exit 2`).

### Commands
- **Dry-run Seattle Events only:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh --only events --dry-run
  ```
- **Run both weekly updaters manually:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh
  ```
- **Run all unit tests (businesses + events + stocks + movies + pickleball):**
  ```bash
  node --test /Users/honghaiz/my_apps/hello_web/scripts/test_weekly_update.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_events.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_stocks.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_movies.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_pickleball.mjs
  ```

---

## Pickleball (`pickleball.html`)

**Edit only [`data/pickleball_courts.json`](data/pickleball_courts.json) and [`data/pickleball_schedule.json`](data/pickleball_schedule.json)** (or let [`scripts/update_pickleball.mjs`](scripts/update_pickleball.mjs) sync them).
The Wednesday 5:00 PM `launchd` runner [`scripts/run_weekly.sh`](scripts/run_weekly.sh) updates **Asian Businesses**, **Seattle Events**, **Movies**, and **Pickleball** together by default.

### Scope & Rules
- **Sources:** Scrapes `https://www.timeforpickleball.com/Locations.html` (courts) and `https://www.timeforpickleball.com/Calendar.html` (Monday–Sunday drop-in play times; excludes the `Any Day` section).
- **Distance from 98011 & driving time from home:** Extracts coordinates from each court's Google Maps URL (with cached Nominatim fallback in `data/pickleball_geocache.json`), computes straight-line Haversine miles from ZIP **98011**, and fetches road-network driving time via OSRM Table API from the gitignored read-only `.home_location.json` config (falling back to ZIP `98011` if absent).
- **Two tabs:** **Courts Directory** and **Play Times (Mon–Sun)**, sharing Indoor/Outdoor, multi-select Price Range (`Free`, `\$`, `\$\$`, `\$\$\$`, `Other`), Distance from 98011, and Search filters.

### Commands
- **Dry-run Pickleball only:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh --only pickleball --dry-run
  ```

---

## Stock Market (`stock_market.html`)

**Edit only [`data/stock_market.js`](data/stock_market.js)** (or let [`scripts/update_stocks.mjs`](scripts/update_stocks.mjs) update it).
A separate `launchd` job runs **Monday–Friday at 2:00 PM PT** (after U.S. market close) (`~/Library/LaunchAgents/com.honghaiz.hello-web-daily-stocks.plist`)
via [`scripts/run_daily_stocks.sh`](scripts/run_daily_stocks.sh) using `agy`.

### Scope & rules
- **5-day rolling history:** Upserts today's report by `date` and keeps the newest **5 reports** (`maxReports: 5`).
- **6 sections per daily report:** Market snapshot, top 3 news stories, top 3 next-7-day catalysts, 7-day sentiment prediction, top 3 bullish stocks, and top 3 bearish stocks.
- **Validation guard:** Rejects reports without live `search_web` execution, missing sections, missing source domains, or overlapping tickers across bullish/bearish lists, saving invalid output to `logs/stocks-proposal-*.json` (`exit 2`).

### Commands
- **Dry-run Stock Market update:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_daily_stocks.sh --dry-run
  ```
- **Load & test the weekday 2:00 PM `launchd` schedule:**
  ```bash
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.honghaiz.hello-web-daily-stocks.plist
  launchctl kickstart -k gui/$(id -u)/com.honghaiz.hello-web-daily-stocks
  ```

---

## Movies (`movies.html`)

**Edit only [`data/movies.js`](data/movies.js) and [`data/movie_channels.json`](data/movie_channels.json)** (or let [`scripts/update_movies.mjs`](scripts/update_movies.mjs) maintain `data/movies.js`).
The Wednesday 5:00 PM `launchd` runner [`scripts/run_weekly.sh`](scripts/run_weekly.sh) updates **Asian Businesses**, **Seattle Events**, and **Movies** together by default.

### Scope & Option A Verification Rules
- **Minimum duration:** Every video is deterministically verified in [`scripts/lib/youtube_verifier.mjs`](scripts/lib/youtube_verifier.mjs) (`lengthSeconds >= 3000`, strictly **>= 50 minutes**) via `youtube.com/oembed` + watch-page metadata — **no YouTube API key required**.
- **Focus & recency:** Curated full-length films across **Asian Cinema** (Chinese, Taiwanese, Hong Kong, Korean, Japanese, etc.), **English Classics** (English-language films), **AI Cinema** (movies about future AI, AGI, robotics, and superintelligence — Human-Made or AI-Generated), and **Other** (non-Asian, non-English international films), preferring photogenic lead casts and ranked by likes/views with a recency boost.
- **Explicit AI-origin labels:** Every entry carries `aiStatus` (`human` | `ai_generated` | `unknown`) plus `aiReason`. AI-upscaled/remastered/colorized human classics are treated as `human`. YouTube's *"Altered or synthetic content"* disclosure cannot be downgraded to `human`.
- **Link-rot & safety guard:** Each Wednesday re-checks every movie via `oEmbed` + the YouTube player endpoint (also refreshing view/like counts), moves confirmed unavailable/geo-blocked videos to `removed` (preserving transient network failures). If > 25% fail or < 10 survive, writes `logs/movies-proposal-*.json` (`exit 2`).
- **Quota mix (weekly rebalance, default):** ~**100 per bucket** across AI-Generated × Asian, AI-Generated × Other, Human × Asian, Human × Other, and **AI Cinema** (future AI & superintelligence topic) (~500 total; `targets` in `data/movies.js`, override with `--target-per-bucket N`). Buckets below quota are filled first; full buckets only accept up to `--refresh-per-bucket 8` new candidates that outscore the bucket's weakest film, then each bucket is trimmed back to quota.
- **Ranking:** `0.6·log10(likes) + 0.4·log10(views)` plus a small recency boost (up to +0.4 for uploads in the last 2 years). Trimmed or non-movie candidates are remembered in `rejected` so they are not re-classified every week. Use `--no-rebalance` for the legacy add-15-per-week behavior.

### Commands
- **Dry-run Movies only:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh --only movies --dry-run
  ```
- **Run all unit tests (businesses + events + stocks + movies + pickleball):**
  ```bash
  node --test /Users/honghaiz/my_apps/hello_web/scripts/test_weekly_update.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_events.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_stocks.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_movies.mjs /Users/honghaiz/my_apps/hello_web/scripts/test_update_pickleball.mjs
  ```

---

## Pickleball (`pickleball.html`)

**Edit only [`data/pickleball_courts.json`](data/pickleball_courts.json) and [`data/pickleball_schedule.json`](data/pickleball_schedule.json)** (or let [`scripts/update_pickleball.mjs`](scripts/update_pickleball.mjs) sync them).
The Wednesday 5:00 PM `launchd` runner [`scripts/run_weekly.sh`](scripts/run_weekly.sh) updates **Asian Businesses**, **Seattle Events**, **Movies**, and **Pickleball** together by default.

### Scope & Rules
- **Sources:** Scrapes `https://www.timeforpickleball.com/Locations.html` (courts) and `https://www.timeforpickleball.com/Calendar.html` (Monday–Sunday drop-in play times; excludes the `Any Day` section).
- **Distance from 98011 & driving time from home:** Extracts coordinates from each court's Google Maps URL (with cached Nominatim fallback in `data/pickleball_geocache.json`), computes straight-line Haversine miles from ZIP **98011**, and fetches road-network driving time via OSRM Table API from the gitignored read-only `.home_location.json` config (falling back to ZIP `98011` if absent).
- **Two tabs:** **Courts Directory** and **Play Times (Mon–Sun)**, sharing Indoor/Outdoor, multi-select Price Range (`Free`, `\$`, `\$\$`, `\$\$\$`, `Other`), Distance from 98011, and Search filters.

### Commands
- **Dry-run Pickleball only:**
  ```bash
  /Users/honghaiz/my_apps/hello_web/scripts/run_weekly.sh --only pickleball --dry-run
  ```
