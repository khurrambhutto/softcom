# Vena: blood donors by plain SMS

**Team:** Indus Coders · **Track:** Jugaad 2.0 (Softcom '27, ACM GIKI)

**Live web app:** https://vena-1xr.pages.dev

**Try it by SMS:** text **0301-5101071** from any phone (mobile data can be off):

- `REG A+ Lahore, DHA` registers you as a donor (send `STOP` to leave)
- `NEED A+ Lahore, DHA` asks for blood. This alerts real registered donors, so please only use it for a genuine test.

Replies come while our gateway phone is online. Normal SMS charges apply.

Vena finds a blood donor for a patient's family using nothing but ordinary text messages. No app, no internet, no account. A family texts one number, nearby donors with the same blood group get an SMS, and the first donor who replies YES is connected to the family.
The system is designed to help urgent blood requests reach eligible nearby donors even on basic phones without mobile internet.

## The problem

In Pakistan, families of thalassaemia patients need blood every 2 to 4 weeks, and anyone with an emergency (surgery, delivery, an accident) may need a specific blood group within hours. Today they phone relatives and post in WhatsApp groups. That fails for the people who need it most: a parent with a basic keypad phone, no mobile data, or no smartphone at all.

## Who it is for

- **The person asking:** a patient's family member in a hospital ward, on any phone that can send an SMS.
- **The donor:** a volunteer who registers once by SMS (or on the website) and is only contacted when someone nearby needs their exact blood group.

## The design constraint (Jugaad 2.0)

Everything core works over **plain SMS on a basic phone with mobile data switched off**:

- no app to install, no account, no password, no internet on the user's side;
- one short text in, one short text back; commands are forgiving (any case, commas optional, small spelling mistakes are matched);
- the "server" side is a laptop plus an ordinary Android phone acting as the SMS gateway, so running cost is the SIM's SMS package.

A web app at `/` is an optional second door for smartphone users. It uses the same backend and the same donor list.

## How it works

```
Basic phone ──SMS──▶ Android gateway phone ──USB/HTTP──▶ Node.js backend ──▶ Neon Postgres
     ▲                      │                                  │
     └────────SMS───────────┴────────── replies / alerts ◀─────┘
```

1. A family texts `NEED A+ Lahore, DHA, Mayo Hospital URGENT`.
2. The backend finds donors with the **same blood group** in the **same city** who are able to donate now, nearest first (within 15 km, widened to 30 km if nobody is found), and texts up to **5** of them.
3. A donor replies `YES 1234` (the 4-digit request code). The first YES wins: the family gets the donor's name and number, and the donor gets the hospital and the family's number. Other donors are told a donor was found.
4. If a donor says `NO`, the next eligible donor is asked automatically.

### SMS commands

| Who | Text | What happens |
|---|---|---|
| Donor | `REG B+ Islamabad, G-9` | Registers as a donor (add `male`/`female` if you like) |
| Family | `NEED B+ Islamabad, G-8, PIMS URGENT` | Creates a request and alerts nearby donors |
| Donor | `YES 1234` / `NO 1234` | Accepts or declines request 1234 (`HAAN` / `NAHI` also work) |
| Hospital staff | `DONATED 1234` | Closes the request and starts the donor's rest period (staff numbers only, set in `STAFF_PHONES`) |
| Family | `CANCEL 1234` | Cancels the request |
| Donor | `STOP` | Deletes the donor's registration |
| Anyone | anything else | Replies with this list |

Cities in the demo data: Islamabad, Rawalpindi, Lahore, Karachi, Peshawar, each with common areas and major hospitals.

### Thalassaemia schedule

A regular patient can be saved with a blood group, hospital and interval. Three days before the next transfusion is due, Vena texts the family and opens a request by itself, so the family does not have to start the search again every month.

## Privacy and safety

- Phone numbers are never stored in plain text: an HMAC hash is used for lookup and AES-256-GCM encryption for sending. Logs show masked numbers (`0300-***-4567`).
- Numbers are exchanged **only after a donor replies YES**: that donor and the family get each other's number. Other donors never see the family's number, and families never see donors who did not accept.
- `STOP` deletes the donor's record.
- At most 2 requests per phone number per day, to stop spam.
- Every alert says the hospital will check eligibility. Vena gives no medical advice; donation always happens at a licensed blood bank.
- Demo donors are synthetic and use the unallocated `0399` prefix, so no real person is ever texted by test data.
- No secrets in the repo: all keys come from environment variables.

## Run it

Requirements: Node.js 22+, a Postgres database (we use Neon), and, for real SMS, an Android phone with the free [SMS Gateway for Android](https://github.com/capcom6/android-sms-gateway) app.

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev                  # http://localhost:3000
```

Without a phone, set `MESSAGING=sim` and use the SMS simulator at `/sim` to play any phone number.

### Real SMS through an Android phone over USB

1. Install SMS Gateway for Android on the phone, grant SMS permissions, turn on **Local server** and start it.
2. Put the gateway username/password and a random `WEBHOOK_KEY` in `.env`, with `MESSAGING=sms` and `GATEWAY_URL=http://127.0.0.1:8080`.
3. Connect the phone by USB with USB debugging on, then run `./scripts/phone-up.sh`. It sets up `adb forward` (laptop → phone API) and `adb reverse` (phone → backend) and checks each step.
4. Register the webhook on the phone once: `POST http://127.0.0.1:8080/webhooks` with `{"id":"khoon","url":"http://127.0.0.1:3000/webhook/sms?key=<WEBHOOK_KEY>","event":"sms:received"}`.

Do not text the gateway phone from itself; it would answer its own replies.

### Hosted setup (no laptop)

The live demo runs the backend on Render's free tier with `node scripts/cloud-start.mjs`. That command puts a route filter in front of `server.js`, so the simulator, message feed and admin routes are not public. The gateway phone runs SMS Gateway for Android in **Cloud server** mode: incoming SMS reach `POST /webhook/sms?key=…` over the internet, and replies go out through the cloud API (leave `GATEWAY_URL` unset). Set `MESSAGING=sms`, `GATEWAY_USER`/`GATEWAY_PASS` (the app's cloud credentials), `WEBHOOK_KEY`, `DATABASE_URL` and `ADMIN_KEY` on the host.

## Project layout

| Path | What it is |
|---|---|
| `server.js` | HTTP server: SMS/WhatsApp webhooks, web API, simulator API |
| `src/core.js` | SMS commands, matching, request lifecycle, thalassaemia schedule |
| `src/match.js` | Forgiving parsing of blood groups, cities, areas, hospitals |
| `src/places.js` | Cities, areas and hospitals with coordinates |
| `src/secure.js` | Phone hashing, encryption, masking |
| `src/sms.js` | Outgoing messages: simulator, Android SMS gateway, WhatsApp Cloud API |
| `src/db.js`, `src/seed.js` | Postgres schema and synthetic demo donors |
| `public/index.html` | Web app (built from `ui/` with `node scripts/build-ui.mjs`) |
| `public/sim.html` | SMS simulator for testing without a phone |
| `scripts/phone-up.sh` | Re-creates the USB bridges to the gateway phone |
