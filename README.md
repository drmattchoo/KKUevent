# KKU Event Scanner

Live page: https://drmattchoo.github.io/KKUevent/ once GitHub Pages is on.

A QR check-in page for KKU events. Staff open a private link on their phones, scan each participant's QR code, and tap Check in. Every check-in is written to the event's Google Sheet.

The scanner knows nothing about any one event. Each event plugs in through its own Google Sheet, which holds a short standard script and a Config tab. A new event needs a new Sheet and a new link, and no code changes.

## How it fits together

1. **Scanner page.** This repository, served free by GitHub Pages. It reads QR codes with the phone's rear camera using html5-qrcode.
2. **Connector.** `apps-script/Code.gs`, pasted into the event's Sheet and deployed as a web app. It offers lookup, check-in, search, an offline list and counts.
3. **Data.** The event Sheet holds three tabs: the participant list, `Config`, and a check-in log that the connector creates.

The QR code holds only the participant ID, such as `TDCS-0001`. It holds no personal data. A QR that contains a link ending in `?id=TDCS-0001` also works.

## What staff see

- After a scan, a card shows the name, a coloured tag for the ticket type, and the fields chosen in Config.
- A red banner warns when the person has already checked in for the current session, with the time and the staff name of the first check-in.
- An amber banner warns when a status column, such as payment, is not an accepted value.
- Ticks for items handed out, such as a kit or a lunch coupon. Items given earlier are shown as already given.
- A search box finds people by name, phone, email or ID for anyone without a QR. Pressing Enter on an ID opens it directly.
- A session menu appears when the event has more than one check-in point, such as Day 1 and Day 2.

## When the network drops

- The page keeps a copy of the participant list on each phone, refreshed when the page opens.
- Lookups and searches fall back to that copy.
- Check-ins are saved on the phone and sent when the connection returns. The page retries every 15 seconds, and staff can tap Sync now.
- A repeated send never creates a second row, because each check-in carries a unique client ID.
- While offline, the duplicate warning uses what that phone has seen, so two phones offline at once can each check in the same person. The Sheet marks the later row as a duplicate once both are synced.

## What every event Sheet must have

Start from `templates/event-sheet-template.xlsx`. It has all four tabs ready. Then run Event Scanner, then Check sheet, which reports anything below that is missing.

### Tabs

| Tab | Who writes it | Purpose |
|---|---|---|
| Participants | Your registration team or form | One row per person. The scanner only reads it |
| Config | You, once per event | Settings for the scanner |
| Check-in log | The scanner only | One row per check-in. Do not edit or reorder its columns |
| Read me | Optional | Notes for the team |

The Participants and Check-in log tabs can have other names, as long as Config names them.

### Participants: required columns

| Column | Rules |
|---|---|
| RegID | The participant's private ID, which is the only thing inside the QR code. It must be unique, have no spaces, and never be reused or changed after the QR is sent. Use a random ID, such as `TDCS-7K3QX`, not a running number, so nobody can guess another person's code. Fill missing IDs makes these for you. The column name is set by `id_column`. |
| Name | The name staff see after a scan. The column name is set by `name_column`. |

| PIN | Optional. A 6-digit code the participant can read out if they have no QR. Staff type it in the search box and press Enter. Turn it on by setting `pin_column` to PIN. It must be unique, and Fill missing IDs fills it too. |

A row with a name and no ID is an error. A fully empty row is skipped. Check-ins made with a PIN are logged under the RegID.

### Participants: columns the scanner uses if Config names them

| Column | Used by | Example values |
|---|---|---|
| Ticket type | `tag_field` and `tag_colors`, for the coloured band | Online, Onsite lecture, Lecture + Workshop |
| Phone, Email | `search_fields`, for people without a QR | 081-234-5678 |
| Payment | `status_field` and `status_ok_values`, for the amber warning | Pending, Paid, Waived |
| Affiliation, Workshop room | `display_fields`, shown on the card | Faculty of Medicine, 4AB |

Any column can be shown or searched. Add it to `display_fields` or `search_fields`.

### Participants: columns other systems will want

The scanner ignores these, but keeping them in the same tab lets one Sheet drive emails, certificates and receipts. The template includes them.

| Column | Needed for |
|---|---|
| Name on certificate | Certificate generator, with title and spelling the person chose |
| Email | Confirmation email with the QR, certificate delivery |
| Receipt name, Receipt address, Tax ID | Receipts that participants claim from their organisation |
| Registered at, QR sent at | Tracking the email queue |
| Notes | Anything else |

Attendance for certificates comes from the Check-in log. Count a person once per session and skip rows where Duplicate is `yes`.

### Config: required settings

Every setting has a default, so a Config tab with only `event_name` works if the Participants tab uses the default column names `RegID`, `Name`, `Affiliation`, `Ticket type`, `Phone` and `Email`. The full list is in the Config settings table below.

### The QR code

- Content is the RegID only, such as `TDCS-7K3QX`. A link ending in `?id=TDCS-7K3QX` also works.
- Make the QR after the RegID is final. Changing a RegID later breaks the QR already sent.
- Upper and lower case do not matter, and spaces around the ID are ignored.

## Set up a new event

1. Upload `templates/event-sheet-template.xlsx` to Google Drive and open it as a Google Sheet. Or use an existing Sheet that meets the rules above.
2. In the Sheet, open Extensions, then Apps Script. Replace the editor contents with `apps-script/Code.gs` and save.
3. Choose `setup` in the function menu and click Run. Approve the permission prompt. This sets the Sheet's time zone to Bangkok and adds any missing `Config`, log and `Participants` tab. Reload the Sheet to see the Event Scanner menu.
4. Fill in the `Config` tab. Each setting is explained in its third column. The main ones are below.
5. Add participants. Use Event Scanner, then Fill missing IDs, to give each one a random RegID. Then run Event Scanner, then Check sheet, and fix every error.
6. Click Deploy, then New deployment. Choose Web app. Set Execute as to Me and Who has access to Anyone. Copy the URL that ends in `/exec`.
7. Build the staff link:
   `https://drmattchoo.github.io/KKUevent/?api=<the /exec URL>`
   Add `&key=<access_key>` if you set one in Config.
8. Send the link to staff. On first open each phone asks for the staff member's name. The phone then remembers the event, so the home-screen icon opens it directly.

After changing `Code.gs`, use Deploy, then Manage deployments, then edit the existing deployment and pick New version. This keeps the same URL. Config changes take effect at once and need no redeploy.

### Config settings

| Setting | Example | Purpose |
|---|---|---|
| event_name | tDCS Conference 2027 | Title on the scanner |
| participants_sheet | Participants | Tab with one row per person |
| log_sheet | Check-in log | Tab where check-ins are written |
| id_column | RegID | Column with the ID inside the QR |
| name_column | Name | Column with the display name |
| display_fields | Name, Affiliation, Ticket type, Workshop room | Columns shown after a scan |
| search_fields | Name, Phone, Email | Columns the search looks in |
| tag_field | Ticket type | Column that sets the coloured tag |
| tag_colors | Onsite lecture=#1e6fd9; Lecture + Workshop=#e07b00 | Colour for each tag value |
| tag_labels | Online=ONLINE ONLY | Optional words shown on the coloured band instead of the tag value |
| sessions | Day 1, Day 2 | Check-in points. Leave blank for one |
| items | Conference kit, Lunch coupon | Things handed out. Leave blank for none |
| status_field | Payment | Column to check. Leave blank to skip |
| status_ok_values | Paid, Waived | Values that count as fine |
| access_key | any text | Optional. If set, the link must carry `&key=` with this value |
| id_prefix | TDCS | Start of IDs made by Fill missing IDs |
| pin_column | PIN | Optional column with a 6-digit PIN that staff can type instead of scanning |

### Check-in log columns

Timestamp, Session, ID, Name, Items given, Staff, Device, Client time, Client ID, Source, Duplicate.

Source is `online` or `offline`. Duplicate is `yes` when the person was already checked in for that session. Counts, certificate lists and reports should filter out rows where Duplicate is `yes`.

## Security

The link is the only gate. Anyone with the link can look up names and record check-ins, so share it only with staff. For each event:

- Use the `?api=` link and keep it out of public pages. The `/exec` URL is long and hard to guess.
- Set `access_key` if you want a second value in the link that you can change later.
- After the event, archive the deployment in Apps Script under Manage deployments. The link then stops working.

`events.json` can map a short name to a connector, as in `?event=tdcs2027`. Anything in that file is public, so use it only for events where that is acceptable.

## Connector API

Any backend that answers these calls with the same JSON can replace the Sheet, such as a database or a KKU system. All responses carry `ok: true` or `ok: false` with `error`.

| Call | Returns |
|---|---|
| `GET ?action=config` | Event name, display fields, tag colours, sessions, items |
| `GET ?action=lookup&id=&session=` | `found`, `person`, earlier `checkins`, `alreadyCheckedIn` |
| `GET ?action=search&q=` | Up to 20 matching people |
| `GET ?action=roster` | Everyone, with sessions already checked in, for offline use |
| `GET ?action=stats` | Total and checked-in count per session |
| `POST {action:"checkin", id, session, items, staff, device, clientId, clientTime, source}` | `recorded`, `duplicate`, `firstCheckin`, `person` |

POST bodies are sent as `text/plain` so the browser makes no CORS preflight, which Apps Script cannot answer.

## Development and tests

```
npm install
npm test            # connector logic, sheet checker and ID filler against two dummy events, 22 checks
npm run dev         # local page plus two fake connectors on port 8787
npm run test:e2e    # browser test with a fake camera showing a QR; needs ffmpeg and Chrome
```

`npm run dev` serves:

- tDCS demo: `http://localhost:8787/?api=http://localhost:8787/exec/tdcs`. Two sessions, items, a payment check.
- Seminar demo: `http://localhost:8787/?api=http://localhost:8787/exec/seminar&key=demo-key-123`. Different column names, no sessions, no items, an access key.

`http://localhost:8787/admin?down=1` makes the fake connectors fail, to test offline mode. `?down=0` restores them.

The test suite runs the real `Code.gs` in Node against stand-ins for SpreadsheetApp, ContentService and LockService, found in `test/gas-mock.js`.

## Licence

html5-qrcode 2.3.8 is included in `vendor/` under the Apache 2.0 licence.
