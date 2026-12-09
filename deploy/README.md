# Deploying Banpani to banpani.org — for ~$10/month, zero map fees

Goal: a durable, cheap, no-lock-in deployment a volunteer can reproduce in an afternoon.

- **Server + DB + API:** one small DigitalOcean droplet ($6–12/mo).
- **Frontend:** can be served by the same droplet, or free on Cloudflare Pages / Netlify.
- **Map tiles:** free. Start with OpenStreetMap raster tiles; graduate to **self-hosted Protomaps** for zero-cost-at-scale + offline. **No Google/Mapbox key, ever.**

---

## 1. The droplet (DigitalOcean)

Create the smallest Ubuntu droplet. Then:

```bash
# install Node 22 (built-in SQLite — no build tools needed)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git nginx

git clone <your-fork> /opt/banpani && cd /opt/banpani
```

Keep the program files root-owned and run Banpani as a dedicated service user:

```bash
sudo useradd --system --user-group --home-dir /var/lib/banpani --shell /usr/sbin/nologin banpani
sudo install -d -m 0750 -o banpani -g banpani /var/lib/banpani/{db,uploads,backups}
sudo sh -c 'umask 077; set -C; printf "%s\n" PORT=8080 BANPANI_HOST=127.0.0.1 BANPANI_TRUST_PROXY=1 "BANPANI_ADMIN_KEY=$(openssl rand -hex 32)" "BANPANI_IP_SALT=$(openssl rand -hex 32)" BANPANI_DB=/var/lib/banpani/db/banpani.db BANPANI_UPLOADS=/var/lib/banpani/uploads > /etc/banpani.env'
sudo cp deploy/banpani.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now banpani
systemctl status banpani           # should be active
```

Keep the existing valid admin key and any `BANPANI_VOL_KEY` during upgrades so existing volunteer emails remain readable. Keep `BANPANI_IP_SALT` stable across restarts and admin-key rotations so network votes retain their identity. For a legacy installation with the database under `/opt/banpani/server`, stop Banpani, take a SQLite backup into the new database directory, copy uploads to the new uploads directory, assign both to `banpani`, and update the existing environment paths before restarting. The one-shot installer stops before replacing the unit when it detects that legacy layout.

## 2. nginx + HTTPS + banpani.org

Point the `banpani.org` DNS **A record** at the droplet's IP (and `www` too). Then:

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/banpani
sudo ln -s /etc/nginx/sites-available/banpani /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# free HTTPS
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d banpani.org -d www.banpani.org
```

If Nginx is behind Cloudflare, restrict the origin to Cloudflare source ranges and have Nginx overwrite `X-Banpani-Client-IP` with the Cloudflare-provided visitor address. For direct Nginx, the supplied config overwrites it with `$remote_addr`. Keep Node bound to loopback when `BANPANI_TRUST_PROXY=1`.

## 3. The 6-hour situation report (cron)

```bash
sudo crontab -e
# regenerate the public snapshot every 6 hours:
0 */6 * * * cd /opt/banpani && /usr/bin/node --experimental-sqlite server/report.js
```

## 4. No admin work — it's community-run

Reports and NGO map listings are verified by community consensus
(3 confirmations / 5 endorsements). Access to full contact details has a separate approval process.

`/admin.html` exists purely for **maintenance** (paste `BANPANI_ADMIN_KEY`): override the
weather advisory or clean up abuse the community hasn't caught, and view the audit log.
You normally never open it.

### Verified contact access

Report and offer contacts are masked by default. After verifying an NGO or volunteer contact offline, issue that person one private credential generated with `openssl rand -hex 32`. Hash its exact text without a trailing newline using SHA-256. Add the lowercase digest under a stable responder ID in the root-only `BANPANI_RESPONDER_TOKENS` environment setting, then restart Banpani. The setting is a JSON object from responder IDs to digests. With no configured responders, every public contact stays masked. To rotate a credential, replace its digest under the same ID. To revoke it, remove the ID and restart.

Each responder can make 10 full contact requests per rolling hour. Each network can make 30 full contact requests per hour across reports and offers. All forms have per-network limits, including 10 report submissions and 10 photo uploads per hour. IPv6 addresses are grouped by /64. One device and one network can each contribute at most one vote per target and category. Older votes without a network hash remain in the database but do not count toward consensus.

The live database clears dedicated contact fields 30 days after the linked event is archived, or 30 days from creation for unlinked records. It checks on startup and hourly. Set a separate backup retention policy to cover historical copies.

### Auto weather advisory (cron)
```bash
crontab -e
0 */3 * * *  cd /opt/banpani && /usr/bin/node --experimental-sqlite server/weather.js
```
This pulls the rainfall forecast from **Open-Meteo** (free, no key) and writes the map's
corner advisory automatically. No admin input.

### Going live — clear the sample data
The repo ships with demo data. **Once, right before launch:** `npm run reset` (empties the board).
Then never run `npm run seed` again on the production DB.

## 5. Back up (do this — it's one file)

```bash
# SQLite in WAL mode: safest copy is via the sqlite3 backup, but a plain copy is fine for snapshots
0 * * * * cp /opt/banpani/server/banpani.db /opt/banpani/backups/banpani-$(date +\%H).db
```

---

## Maps for free — the important part

**Default (works immediately):** `frontend/config.js` already uses free OpenStreetMap raster tiles. Fine for modest relief traffic. If load grows, switch `TILE_URL` to a free tier (MapTiler / Stadia) — but better:

**Zero-cost-at-scale + offline: self-host Protomaps (PMTiles).**
1. Download a **single vector extract of just Assam / Northeast India** from <https://protomaps.com> (a `.pmtiles` file, tens of MB).
2. Put it on the droplet (or DO Spaces object storage) and serve the static file.
3. Render with **MapLibre GL + the `pmtiles` protocol** instead of Leaflet raster tiles.

Result: **no API key, no per-view billing, no rate limit, and the map works even when connectivity is poor** — exactly what a flood needs. This is the recommended long-term setup; the README calls it the "for generations" choice.

## Flood-extent layers (all free)

- **Official:** replace `frontend/data/assam-circles.geojson` with real ASDMA revenue-circle boundaries (Survey of India / OSM / data.gov.in) and update `severity`/`people` from the daily ASDMA bulletin.
- **Satellite:** add a WMS/raster overlay from **ISRO Bhuvan** (India flood layers), **Copernicus EMS / Global Flood Monitoring**, or export a Sentinel-1 water mask from **Google Earth Engine** (free, non-commercial) on a schedule.
- **Community:** already built in — approved volunteers `POST /api/flood/polygons`.

## Hardening notes (before real traffic)

- Consider phone-OTP for volunteer sign-up if abuse appears; the token model already supports issuing per-person tokens.
- The API sends permissive CORS so the frontend can live on a different host; tighten `access-control-allow-origin` to `https://banpani.org` in `server/server.js` once the frontend's home is fixed.
