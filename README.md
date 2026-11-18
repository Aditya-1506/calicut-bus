# Calicut Bus – live bus tracking (system design and setup)

**To launch (server online, Android app, Play Store): follow [LAUNCH.md](LAUNCH.md).**

A system that shows where Kozhikode city buses are and how many minutes until the next one reaches a stop. It has a full-featured map app for smartphones, a tiny list app for low-RAM and button phones, a text-only page, an SMS reply, an operator dashboard, and a tracker for each bus.

## 1. How the live data gets from the bus to the passenger

```
GPS satellites
     │  position, once a second
     ▼
Tracker box or driver's phone ──(mobile data, one ~200-byte message every 10 s)──▶ Server
                                                                                 │ snaps the point onto the route line, works out
                                                                                 │ direction, km along the route, learns route speed
        ┌──────────────────────┬──────────────────────┬──────────────────────────┤
        ▼                      ▼                      ▼                          ▼
  Map app  /             List app  /lite        Text-only page  /l          SMS reply  /sms
  pushed instantly       asks every 10 s        reloads every 30 s          "THONDAYAD" → "R1 to Medical College 4 min"
  smartphones            low-RAM, keypad        any browser, no JavaScript  any phone, no internet
```

1. The tracker reads latitude, longitude and speed from GPS.
2. Every 10 s while moving (60 s while standing) it sends `GET /u?k=KEY&id=KL11A1234&la=11.26400&lo=75.81300&s=22`.
3. The server snaps that point to the bus's route and stores "5.0 km from Mananchira, heading to Medical College, 22 km/h". With no route assigned it picks the route line the bus is actually on.
4. The map app holds an open connection and gets every change pushed to it within about a second. The other screens ask on a timer.
5. Minutes to a stop come from **learned travel times** (`tt.js`). Every route is cut into 500 m sections, and for each section and direction the server keeps the average time buses really take, separately for every hour of the day on weekdays and on Sundays. Crawling traffic counts too: a move is measured once the bus has covered 100 m, however long that takes. So the estimate knows that Mavoor Road at 9 am is slower than at 2 pm. Until a section has at least 3 measurements for that hour it uses the hours either side, then that section's all-day average, then the route's average speed. A bus going the other way is counted too: it reaches the end of the route, waits about 3 minutes and comes back. `tools/relearn.js` rebuilds everything from the position logs, for example nightly or after editing routes.
6. A bus silent for 3 minutes disappears from passenger screens and shows as "silent" on the dashboard.

## 2. The map

The street map is built here from open government data and shipped with the app as one file (`map/kozhikode.pmtiles`), so it does not depend on Google, a paid map service, or the OpenStreetMap tile servers. The phone downloads only the parts it is looking at (the server supports partial downloads).

| Layer | Source | Licence |
|---|---|---|
| Roads (class, names) | NIC Bharatmaps, AMRUT Kozhikode road centre-lines, Bhuvan NUIS urban roads | CC0 |
| Rivers, backwaters, tanks | India-WRIS, Survey of India | CC0 |
| Railway and stations | Indian Railways | CC0 |
| Coastline | OpenStreetMap India outline | ODbL (credit "© OpenStreetMap contributors") |
| Buildings | Google Open Buildings 2023 | CC BY 4.0 (credit Google) |

The extracts came via the public mirrors at github.com/yashveeeeeeer/india-geodata and github.com/ramSeraph/indian_buildings. `tools/fetch_data.sh` downloads them again; `tools/build_basemap.py` rebuilds the map file (needs tippecanoe); `tools/route_build.py` traces each route along the road network from `tools/routes.seed.json`. A route can name the road it runs on (`"via": "wayanad road|nh ?766"`) to keep its line on that road.

The credits line is in the map's (i) button. Keep it there.

To switch to full OpenStreetMap detail later (shop names, landmarks), point `map/basemap.js` at a Protomaps or OpenFreeMap vector source; nothing else changes.

## 3. What passengers get

**Map app (`/`, smartphones)**
- Real street map of Kozhikode: roads by type with names, coast, rivers and backwaters, railway and stations, building footprints when zoomed in. Light and dark versions
- Route lines follow the actual roads; buses glide along the road between position reports instead of jumping
- Route view as a timeline (stops on a line, buses shown between stops) like Chalo
- Tap a stop: next two buses in each direction, how full the next bus is, save the stop, share it
- Arrival alert: tap the bell on a line and the phone buzzes, beeps and shows a message when that bus is 3 minutes away (the page has to stay open)
- Tap a bus: route, speed, crowding, minutes to each coming stop, Follow (map moves with the bus), share
- Trip planner: pick From and To; shows direct buses and one-change journeys with wait, ride time, stop count and approximate fare
- Nearby: closest stops to you (or to the middle of the map) with the soonest bus
- Saved stops with live departures
- Service alerts posted by the operator, route list with end-to-end fares, feedback form
- Search by stop or route, English and Malayalam, dark mode, installable ("Add to Home screen"), opens offline and reconnects

**Website (`/web`, computers and laptops)** – opens with a bus destination board that cycles through the live routes, in English and Malayalam. Below it are a full-screen live map with a side panel (routes, stop arrivals, trip planner, nearby stops), a routes table with fares and buses running now, and how-to sections for SMS, button phones, installing the app and bus owners. It works on phones too. The SMS number and contact details come from `contact` in `routes.json`; until they are filled in, the page says the number is coming.

**Accessibility.** A 🔊 button on stops and buses reads the arrivals aloud in Malayalam when the phone has a Malayalam text-to-speech voice (Google's speech services on Android include one), otherwise in English, and says so. The lite app has the same button. Arrival alerts are also spoken. Every control works with a screen reader (TalkBack, VoiceOver) and a keyboard: buses on the map are labelled buttons, rows are buttons, and opening a stop moves focus to its name. "Larger text" in the More tab enlarges the sheet.

**Arrival alerts with the app closed.** Tapping 🔔 asks for notification permission once, then the server sends a phone notification about 3 minutes before the bus reaches that stop, even when the app is closed. This uses Web Push, the standard built into Chrome, Firefox, Edge and Safari, delivered through the browser maker's push service. `push.js` implements it without extra packages; the server's push keys are created on first start in `vapid.json`. Needs HTTPS. On iPhone it works only after the app is added to the Home Screen (iOS 16.4 or later). Set `PUSH_SUBJECT=mailto:you@example.org` (or a website address) so push services know who to contact. Alerts expire after 2 hours; up to 3 per phone.

**Fares.** Calculated with the Kerala government rule for ordinary city and town buses (revision of 1 May 2022, still in force in November 2026): ₹10 for the first fare stage of 2.5 km, then ₹1 per km, charged by 2.5 km fare stages and rounded to the rupee. 5 km is ₹13, 10 km ₹18, 17.1 km ₹25. Students with a concession card pay from ₹1. The distances come from the road line, while conductors count official fare-stage points, so a fare can differ by one stage; the app says the conductor's chart is final. Change the rule in `fare` in `routes.json` if the government revises it.

**Safety.**
- *I'm on this bus*: in the bus view. A bar stays at the top of the map with **Share trip** and **SOS**.
- *Share trip*: sends family a WhatsApp or SMS message with the bus number, route, where it is, and a link that shows the bus moving live.
- *SOS*: one tap shows 112 (police, fire, ambulance), 181 (Mitra women helpline), 1515 (Pink Police) and 1091 (women in distress) as call buttons. It also offers a ready message with the passenger's location and the live bus link to up to 3 saved emergency contacts (kept only on the phone), and an "Alert the bus operator" button that puts a red SOS banner on the dashboard of the bus owner and administrators.
- *Report a problem on this bus*: harassment, rash driving, overcharging, refusing to stop. It goes to the bus owner and administrators, who can mark it handled.
- The app never calls the police itself and says so: in danger, call 112 first. Reports are limited to 5 per phone per 10 minutes.

**List app (`/lite`, low-RAM and button phones)** – no map. Route list with stop search, then the stops in order with the bus position and minutes. One 8 KB file, old-browser JavaScript, works with a D-pad.

**Text-only page (`/l`)** – no JavaScript at all, about 0.5 KB a view, for KaiOS/JioPhone browsers and Opera Mini. Shows alerts and marks full buses.

**SMS (`/sms?q=`)** – returns one short line for a route number or stop name. Rent a number from an Indian SMS gateway, point its incoming-message webhook here and send the returned text back. Needs DLT registration, which the gateway handles with you.

## 4. What operators get

**Dashboard (`/admin`)** with separate accounts. Passengers never need an account.

- **Bus owners** sign in with their own user name and password and see only their own buses: live status, routes, tracker keys, kilometres, overspeeding and trip history. They can register a new bus (it joins their fleet and gets its own tracker key) but cannot see, change or claim anyone else's bus.
- **Administrators** (for example the owners' association, the Corporation or the RTO) see every bus, create owner accounts, reset passwords, move a bus to another owner, post service alerts, and read passenger feedback and the activity log.
- **First start:** run the server once with `ADMIN=<password>`. That creates the first administrator, user name `admin`; change the password after signing in. Later starts don't need `ADMIN`.
- **Security:** passwords are stored hashed (scrypt) in `state.json`. Sign-in uses an HttpOnly session cookie that expires after 12 hours idle. After 8 failed attempts from one address, sign-in is blocked for 10 minutes. Changing or resetting a password signs out that user's other sessions. Every sign-in and change is written to `audit.log`. Run behind HTTPS so passwords and cookies are encrypted in transit.

What the dashboard shows:
- Fleet table: online / silent / off-route / never seen, detected route and direction, speed, km today, top speed, overspeed events, crowding, supply voltage
- Fix a bus to a route or leave it on auto-detect; add and remove buses
- A separate key for each tracker, replaceable if a box is lost or copied
- Post and remove service alerts (English and Malayalam, one route or all, timed or until removed)
- Trip history: any bus, any day, drawn on the map with start, end and top speed
- Passenger feedback, and how many people are watching live

**Driver phone tracker (`/d`)** – turns the conductor's Android phone into a tracker with Start/End trip, route choice and three crowding buttons (Seats free / Standing / Full). Zero hardware cost for a pilot. Needs HTTPS.

## 5. Files

| File | What it is |
|---|---|
| `map.html` | Map app for smartphones (MapLibre GL) |
| `web.html` | Website for computers, served at `/web` |
| `map/basemap.js` | Map style and loader shared by the app and the dashboard |
| `map/kozhikode.pmtiles` | Base map of Kozhikode: land, water, roads, railway, labels (1.9 MB) |
| `map/kozhikode-buildings.pmtiles` | Building footprints, loaded only when zoomed in close (4.3 MB) |
| `map/maplibre-gl.*`, `map/pmtiles.js`, `map/glyphs/` | Map engine (MapLibre GL 5), map file reader, label font (Noto Sans) |
| `tools/` | Scripts that build the base map and trace the routes along roads from open data (`fetch_data.sh`, `build_basemap.py`, `route_build.py`, `routes.seed.json`) |
| `index.html` | List app for low-RAM and button phones |
| `admin.html` | Operator dashboard |
| `driver.html` | Driver phone tracker |
| `server.js` | The server. Plain Node.js, nothing to install |
| `tt.js` | Learned travel times by road section, direction and hour |
| `push.js` | Phone notifications (Web Push: VAPID signing and aes128gcm encryption) |
| `tools/relearn.js` | Rebuilds learned travel times from the position logs |
| `privacy.html` | Privacy policy, served at `/privacy` (required by the Play Store) |
| `Dockerfile`, `render.yaml`, `docker-compose.yml`, `Caddyfile`, `.env.example` | Deployment: Render blueprint, or any VPS with automatic HTTPS |
| `android/` | Android app (Trusted Web Activity around the map app), built by `.github/workflows/android.yml` on GitHub |
| `tools/make-upload-key.sh` | Creates the Play Store upload key |
| `store/` | Play Store listing text, Data safety answers, icon, feature graphic, screenshots |
| `routes.json` | Routes, stops (English, Malayalam, latitude, longitude), road line of each route (`g`) and km of each stop along it (`k`), fare rule, service hours |
| `manifest.json`, `sw.js`, `icon.svg` | Make the app installable and open offline |
| `fake-bus.js` | Pretend bus for testing without hardware |
| `build.js` | Makes static copies: `dist/map`, `dist/lite`, and `dist/preview` (map data packed into .js files for hosts that refuse binary files) |
| `firmware/tracker/tracker.ino` | Code for the tracker box |

## 6. Running it

```
KEY=device-secret ADMIN=admin-password TZ=Asia/Kolkata node server.js     # port 8080
node fake-bus.js 1 KL11A1234 http://localhost:8080 device-secret          # test bus on route 1
```

Open `/` (map app), `/web` (website), `/lite`, `/l`, `/sms?q=kovoor`, `/admin`, `/d`.

Settings: `TRUST_PROXY=1` when behind a hosting proxy (Render, Caddy, nginx) so rate limits apply per visitor; `ANDROID_PACKAGE` and `ANDROID_SHA256` for the Android app link (`/.well-known/assetlinks.json`); `PORT`, `KEY` (shared tracker key for buses not yet registered; a registered bus only accepts its own key), `ADMIN` (password for the first administrator account, used only when there are no accounts yet), `OVERSPEED` (km/h, default 60), `DATA` (folder for `state.json` (accounts, buses, alerts, safety reports), daily `log-YYYY-MM-DD.csv` position logs, `learned.json` travel times, `vapid.json` push keys (keep private), `push.json` pending arrival alerts, `feedback.log`, `audit.log`), `PUSH_SUBJECT`. Run with `TZ=Asia/Kolkata` so learned times use Indian hours.

For the public: a small Linux server (1 CPU, 512 MB RAM handles a few hundred buses), a domain, and HTTPS in front (Caddy or nginx; turn off response buffering for `/api/stream`). HTTPS is needed for app install, "my location", and the driver phone tracker.

## 7. Tracker hardware (one per bus)

| Part | Why | Approx. price (₹) |
|---|---|---|
| ESP32 dev board | Small controller, runs the sketch | 350–450 |
| SIMCom A7672S 4G Cat-1 module board + antenna | Mobile data. 4G rather than 2G because Jio has no 2G and other 2G networks are being wound down | 1,100–1,500 |
| GPS module with active antenna (ATGM336H, NEO-6M or NEO-M8N) | Position and speed | 250–450 |
| DC-DC buck converter, 9–36 V in, 5 V 3 A out | Buses are 12 V or 24 V; the modem pulls up to 2 A in bursts | 150–250 |
| 2 A inline fuse, TVS diode (SMBJ33A), 1000 µF capacitor | Protects against spikes on a vehicle supply | 80 |
| 100 kΩ + 10 kΩ resistors (optional) | Lets the box report the bus supply voltage | 5 |
| Sealed ABS box, wire, connectors | Dust, vibration, monsoon | 250 |
| SIM with data | About 3 MB a day per bus | monthly |

Roughly ₹2,300–3,000 per bus. Prices are ballpark from Indian hobby-electronics sellers; check before ordering.

```
Bus battery (+) ─ fuse 2A ─┬─ TVS to ground ─ buck converter IN+      IN− ─ chassis ground
   (take + from the ignition-switched line so the box sleeps with the bus)
buck 5V ─┬─ ESP32 5V/VIN        (1000 µF capacitor across the modem supply pins)
         └─ A7672S board VIN
GPS  VCC→3V3  GND→GND  TX→GPIO16
A7672S  TX→GPIO26  RX→GPIO27  PWRKEY→GPIO4  GND→GND
Optional voltage sense: bus + ─ 100k ─┬─ GPIO34      ┴ 10k to ground
```

The firmware sends one small message per 10 s while moving and per 60 s while parked, keeps the last 60 positions when there is no network and sends them when it returns (they go to history, not the live map), and restarts itself after 10 minutes with nothing delivered.

**Flashing:** Arduino IDE → install "TinyGSM" and "TinyGPSPlus" → set `BUS_ID`, `KEY`, `HOST`, `APN` at the top of `tracker.ino` → upload. The sketch has not been compiled or run on real hardware; expect to adjust pins and the PWRKEY polarity for your A7672S board.

## 8. Before a real launch

1. **Survey the routes.** The route lines now follow real roads, but which roads each route takes was worked out by shortest path between my approximate stop positions, so some are likely wrong (route 6 to Pantheerankavu in particular takes a loop that real buses probably don't). Stops were snapped onto the nearest main road, moving some by 100–800 m. Service hours (05:30–21:30) and the fare rule (₹10 minimum, ₹1 per km after 2.5 km) are placeholders. Ride each route with a GPS logger, then either edit `tools/routes.seed.json` and rerun `route_build.py`, or put the recorded GPS track straight into `g`.
2. **Bus owners.** City buses are privately owned. Start with one willing owner or one route and the driver phone tracker, then fit boxes.
3. **Existing trackers.** Many public service vehicles in India already carry AIS-140 location devices. If Kozhikode buses have them, a feed from that system could replace new hardware; ask the RTO and the operators' association.
4. **Map data.** The base map is self-hosted and needs no tile service. Government road data has gaps and few road names compared with OpenStreetMap; check the map on the ground and rebuild it once a year.
5. **Security.** Give every tracker its own key from the dashboard, use a long `ADMIN` password, run behind HTTPS. The tracker itself talks plain HTTP; move it to HTTPS or MQTT over TLS when the modem firmware supports it.

## 9. Not built yet

- Play Store / App Store listings (the map app can be wrapped as a Trusted Web Activity without a second codebase)
- Ticketing and payments, passenger accounts
- Timetables (scheduled departures next to live estimates)
- Stop display boards (a cheap screen at big stops can simply show `/l`)
