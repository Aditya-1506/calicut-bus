# Launch Calicut Bus: from this folder to the Play Store

Four stages. Stages 1 and 2 put the service online for everyone, including button phones and SMS. Stage 3 makes the Android app, and stage 4 puts it in the Play Store.

What you need: a GitHub account (free), a hosting account (about ₹600–800 a month), a domain name (about ₹800 a year), and a Google Play developer account (US$25 once).

---

## Stage 1. Put the code on GitHub (15 minutes)

1. Create a new **private** repository on github.com, for example `calicut-bus`.
2. Upload the contents of this folder (drag and drop on the repository page works), or with git:
   ```
   cd calicut-bus
   git init && git add . && git commit -m "Calicut Bus"
   git branch -M main
   git remote add origin https://github.com/YOU/calicut-bus.git
   git push -u origin main
   ```
   `.gitignore` already keeps data files, keys and `.env` out of the repository.

## Stage 2. Put the server online with HTTPS (30 minutes)

Pick one.

**A. Render (easiest, about US$7.25 a month).** On render.com: New → Blueprint → choose the repository. `render.yaml` sets everything up: Docker, a 1 GB disk for data, health checks, Singapore region. It asks you for:
- `ADMIN`: password for the first administrator account (8+ characters)
- `PUSH_SUBJECT`: `mailto:your-email`
- `ANDROID_SHA256`: leave empty for now (stage 4)

Then Settings → Custom Domains → add `bus.yourdomain.in` and create the CNAME record it shows at your domain registrar. Render issues the HTTPS certificate.

**B. Your own server (cheapest).** Any Ubuntu VPS (₹400–800 a month, or Oracle Cloud's free VM). Point your domain's A record to the server, then:
```
sudo apt install -y docker.io docker-compose-v2 git
git clone https://github.com/YOU/calicut-bus.git && cd calicut-bus
cp .env.example .env && nano .env      # set DOMAIN, KEY, ADMIN, PUSH_SUBJECT
sudo docker compose up -d
```
Caddy gets the HTTPS certificate automatically. Data lives in the `app_data` volume: back it up.

**Check it works:**
- `https://YOUR-DOMAIN/healthz` shows `ok`
- `https://YOUR-DOMAIN/` (app), `/web` (website), `/lite`, `/l`, `/privacy`
- `https://YOUR-DOMAIN/admin`: sign in as `admin` with your ADMIN password, then change it
- In the dashboard, create owner accounts and add buses; each bus gets a tracker key
- Put a bus key in the driver page (`/d`) on a conductor's phone: the bus appears on the map

Fill in `contact` in `routes.json` (SMS number, phone, email) and push; the website, privacy page and notifications use it.

## Stage 3. Build the Android app (20 minutes, no software to install)

1. **Make your upload key** on your Mac, once:
   ```
   brew install openjdk        # only if `keytool` is missing
   sh tools/make-upload-key.sh
   ```
   It creates `upload.jks` (back it up, never upload it anywhere public) and `upload.jks.base64.txt`.
2. In the GitHub repository → Settings → Secrets and variables → Actions:
   - **Variables** → `APP_HOST` = `bus.yourdomain.in`
   - **Secrets** → `KEYSTORE_BASE64` = the contents of `upload.jks.base64.txt`; `KEYSTORE_PASSWORD` = your key password
   Then delete `upload.jks.base64.txt`.
3. Actions tab → "Android app" → Run workflow. In about 5 minutes the run page offers:
   - `calicut-bus-apk`: install on an Android phone to try it (allow "install unknown apps")
   - `calicut-bus-aab`: the file for the Play Store
   - the summary shows the key's **SHA-256 fingerprint**
4. Put that fingerprint in the server setting `ANDROID_SHA256` and restart. `https://YOUR-DOMAIN/.well-known/assetlinks.json` should now show it. Without it, the app still works but shows a small browser address bar at the top.

The app is a Trusted Web Activity: Google's supported way to publish a web app on Play. It opens your server's map app full screen using the phone's Chrome. Notifications, location, calls and WhatsApp links work, and every update to the server reaches the app at once, with no new app version needed.

## Stage 4. Publish on Google Play (2–3 weeks, mostly waiting)

1. Create a developer account at play.google.com/console (US$25). If you can register as an **organisation** (needs a D-U-N-S number), step 4 below does not apply.
2. Create the app: name "Calicut Bus: Live Bus Tracker", free, app.
3. Fill in the store listing, Data safety, content rating and the other forms from `store/listing.md`, using the graphics in `store/`.
4. **Closed test (required for new personal accounts):** create a closed testing track, upload the `.aab`, and invite at least 12 testers by email (conductors, friends, college students). They must stay opted in for **14 days in a row**. Then apply for production access in Play Console.
5. Turn on Play App Signing (the default). Play Console → Test and release → App integrity shows Google's **app signing key SHA-256**. Add it to `ANDROID_SHA256` next to your upload key's fingerprint, separated by a comma. Phones installing from Play get the version Google signs, and links only open full screen when this matches.
6. Release to production. Google's review usually takes a few days.

Every later Android build: run the workflow again; the version number goes up by itself. Most changes (routes, features, fixes) are server changes and need no new app version.

## iPhone

iPhone users install the app from Safari (Share → Add to Home Screen). Notifications work there on iOS 16.4 and later. An App Store version is possible, but Apple often rejects apps that only wrap a website (guideline 4.2), so it is better attempted once the service has real users and an iPhone-specific feature.

## Before launch day

- [ ] Ride each route and correct stops and road lines (`tools/routes.seed.json`, then `python3 tools/route_build.py`)
- [ ] Set real service hours, and check the fare rule against the conductor's chart
- [ ] At least one bus reporting live, through a tracker box or the driver page
- [ ] Contact details filled in `routes.json`
- [ ] Test an arrival notification and an SOS alert end to end on a real phone
- [ ] Back up the server data folder regularly
