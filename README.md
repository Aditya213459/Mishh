# Mishhh Cafe & Restaurant: full restaurant system

Website, Admin, Billing/POS, Kitchen and Tables, all on **one server and one database**.
Your original `mishhh-restaurant-standalone.html` is kept untouched: its design, photos, videos,
text and all 144 menu items are migrated into the database on first start.

## Run on Android / Termux

```bash
pkg update && pkg install nodejs
cd ~/mishhh            # the folder you unzipped
npm install            # no packages to download: zero dependencies
npm start
```

| Screen | URL (same phone) | From other devices on the Wi-Fi |
|---|---|---|
| Website | http://localhost:3000 | http://PHONE-IP:3000 |
| Login | http://localhost:3000/login | |
| Admin | http://localhost:3000/admin | |
| Billing / POS | http://localhost:3000/billing | |
| Kitchen | http://localhost:3000/kitchen | |
| Tables | http://localhost:3000/tables | |

`npm start` prints the Wi-Fi address. Or find it with `ifconfig` (look for `wlan0`).
Keep Termux awake: `termux-wake-lock`. Change port: `PORT=8080 npm start`.

## First sign-in

| Role | Username | Starting password |
|---|---|---|
| Owner | `owner` | `owner@mishhh` |
| Admin | `admin` | `admin@mishhh` |
| Billing | `billing` | `billing@mishhh` |
| Kitchen | `kitchen` | `kitchen@mishhh` |

Every account is forced to choose a new password at first sign-in. To pre-set them:
`OWNER_PASSWORD=... ADMIN_PASSWORD=... BILLING_PASSWORD=... KITCHEN_PASSWORD=... npm start`
(only used the very first time, when the database is created). The owner can add/disable staff and reset passwords in Admin → Staff & backup.

## Roles

- **Owner**: everything, plus staff logins, activity log, backup download
- **Admin** (manager): menu, categories, offers, orders, tables, reports, settings, void bills; can open every screen
- **Billing**: billing/POS, bill history + reprint, tables, open orders (discount capped by a setting, default 25%)
- **Kitchen**: kitchen board and marking dishes unavailable. Nothing else

## One database

Everything is stored in `data/db.json` (copied to `data/backups/` daily, last 14 kept).
There is exactly one copy of each dish. Change Honey Chilli Potato to ₹279 in Admin and the website
(live, without reload), billing, tables, orders and reports all use ₹279 immediately.
Past bills keep the price they were sold at.

Each dish has a **billing code** (`M001`, editable but never duplicated) and a **unique code** (`MISH-0001`,
permanent). Codes of deleted dishes are never reissued.

## How an order flows

Website / Tables / Billing creates an **order** → Kitchen moves it `NEW → ACCEPTED → PREPARING → READY → COMPLETED`
→ Billing turns one or more orders into a **bill** (GST, discount, cash/UPI/card, bill number `MSH-YYYYMMDD-0001`).
Closing a table's bill frees the table.

## Notes

- Menu prices exclude GST (as on your site). GST % (default 5, split CGST/SGST), service charge, GSTIN, FSSAI and bill footer are in Admin → Settings. Set your real GSTIN there.
- Printing uses the browser print dialog, laid out for 80 mm receipt paper. Reprints say DUPLICATE COPY.
- The website's 8 MB of embedded photos and videos are extracted once to `data/media/` so the page loads in about 120 KB plus cached media.
- To back up: Admin → Staff & backup → Download backup. To restore, stop the server and replace `data/db.json`.
- If you edit `mishhh-restaurant-standalone.html`, the site rebuilds on next start. Menu, offers and contact details always come from the database, not the HTML.
- Over the internet put it behind HTTPS (for example a Cloudflare Tunnel); on shop Wi-Fi plain HTTP is fine.
- Run the checks with `npm test`.
