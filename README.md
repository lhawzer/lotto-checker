# Lotto Checker PH

A mobile app you install from the browser (a PWA) that checks Philippine lotto tickets.
Take a photo of the ticket, confirm the numbers it read, and see which lines won.

- **Ticket scanning on the phone.** Text recognition (Tesseract.js) runs in the browser.
  Your photo is never uploaded anywhere.
- **Games:** Ultra 6/58, Grand 6/55, Superlotto 6/49, Megalotto 6/45, Lotto 6/42, 6D, 4D,
  3D (Swertres), 2D (EZ2) with the 2PM, 5PM and 9PM draws.
- **Winning numbers arrive automatically.** After every draw, a free scheduled GitHub job
  collects the results and publishes them with the app. When you open the app it downloads
  them, checks all your saved tickets, and tells you if one won. You can still type a result
  or scan a screenshot of one if a draw is missing.
- **Prize amounts:** each winning line shows what it pays, using the PCSO prize table
  effective February 1, 2026 (for example ₱100 for 3 numbers in 6/58, ₱4,500 for a Swertres
  straight). The jackpot shown is the real amount for that draw. The 4- and 5-number prizes
  are a total that's split among all of that draw's winners, so the app shows them as
  "a share of ₱X".
- **Draw reminders:** the home screen lists each game's next draw and last jackpot. **Remind
  me** adds the game's draw schedule to your phone's calendar, with an alert 2 hours before
  each draw.
- **My tickets:** saves your tickets with their status (Winner, Possible prize, No win,
  Waiting for results).
- Works offline after the first scan. Data is stored only on your phone.

> Not affiliated with PCSO. Always confirm wins with the official results, and claim at a
> PCSO branch or authorized outlet. The prize table comes from a public guide
> ([lottongayon.com](https://lottongayon.com/guides/lotto-prizes/)). If PCSO changes its
> prizes, update `PRIZES` in `js/games.js`. Swertres/EZ2 "same numbers, different order"
> only wins if you played Rambolito, so the app shows it as a possible prize.

## How automatic results work

```
GMA News results page ──(after each draw)──▶ GitHub Actions runs scripts/fetch_results.py
                                                   │ writes results.json
                                                   ▼
your phone ◀── downloads results.json ── GitHub Pages (hosts the app + results.json)
```

- PCSO has no public results API, and its website blocks automated requests. GMA News Online
  republishes every PCSO draw on a daily page (for example
  `gmanetwork.com/news/lotto/results-december-04-2026/`), and its robots.txt allows these
  pages to be read.
- A phone browser can't read GMA's page directly, because GMA only lets its own website do
  that. So a GitHub job reads it instead, 6 times a day after the 2PM, 5PM and 9PM draws, and
  saves `results.json` next to the app. That's about 3 small page requests per run.
- The job keeps the last 120 days of results. You can also run it by hand from the
  **Actions** tab.
- GMA is a news site, not PCSO. Before claiming a prize, confirm the win with the official
  PCSO results.

## Put it on your phone (GitHub Pages, free, about 10 minutes)

You only need a free GitHub account. Nothing needs installing on your computer.

1. Sign in at https://github.com and click **New repository**. Name it, for example
   `lotto-checker`, and choose **Public**: free accounts get Pages and scheduled jobs only on
   public repositories. Click **Create repository**.
2. On the new repository page, click **uploading an existing file**. Drag in *everything* in
   this folder, then click **Commit changes**.
   - The `.github` folder is hidden in Finder. Press **Cmd + Shift + .** to show it so it
     gets uploaded too. Or, after uploading, use **Add file → Create new file**: name it
     `.github/workflows/update-results.yml` and paste in the contents of that file.
3. Go to **Settings → Pages**. Under *Build and deployment → Source*, pick **GitHub Actions**.
4. Go to the **Actions** tab, open **Update lotto results and publish app**, and click
   **Run workflow**. After a minute or two, your app is at
   `https://<your-username>.github.io/lotto-checker/`.
5. Open that link on your phone and install it:
   - **Android (Chrome):** tap **Install** in the app's top bar, or ⋮ → *Add to Home screen*.
   - **iPhone (Safari):** Share button → *Add to Home Screen*.

After that, results update by themselves. If GitHub ever emails you that a scheduled
workflow was paused for inactivity, click the link in the email to turn it back on.

The first ticket scan downloads the text-recognition engine (about 10 MB), so do it on Wi-Fi.

Hosting somewhere else (Netlify Drop, etc.) still works, but results won't update unless
something runs `scripts/fetch_results.py` there.

## Run it on this computer

```bash
python3 -m http.server 8765
```

Open http://localhost:8765. Logic tests are at http://localhost:8765/tests/.

To refresh results by hand:

```bash
python3 scripts/fetch_results.py --days 3
```

(If Python on macOS reports `CERTIFICATE_VERIFY_FAILED`, put `SSL_CERT_FILE=/etc/ssl/cert.pem`
before that command.)

## Tips for good scans
- Lay the ticket flat in good light, with no shadow or glare from the flash.
- Fill the frame with the ticket and keep the camera straight above it.
- Always check the numbers on the confirm screen. You can fix any digit, add or remove
  lines, and change the game or date.

## Files
| File | What it does |
|---|---|
| `index.html`, `styles.css` | App screens (Check, Results, My tickets) |
| `js/app.js` | UI, storage, flows |
| `js/games.js` | Games, draw schedule, how a line is matched and which prize tier it hits |
| `js/parse.js` | Reads game, draw date, time and number lines from text recognized in a ticket or results image |
| `js/ocr.js` | Image clean-up and on-device text recognition |
| `sw.js`, `manifest.webmanifest`, `icons/` | Install and offline support |
| `scripts/fetch_results.py` | Collects results from GMA News and writes `results.json` |
| `.github/workflows/update-results.yml` | Runs the collector after each draw and publishes the app |
| `results.json` | The latest results and jackpots (updated automatically) |
| `scripts/make_reminders.py`, `reminders/` | Calendar files with each game's draw schedule |
| `tests/index.html` | Logic tests in the browser |

## Ideas
- Push notifications on your phone when a saved ticket wins (needs a push service).
