# Logging

The log is stored on your device and works offline. Open it from Log on Operate.

![The log with 1 QSO waiting for Wavelog](img/log.webp)

1. Search by callsign, country, band, mode or date.
2. Add a QSO manually.
3. Export the filtered QSOs as an ADIF file.
4. Send QSOs waiting for Wavelog.
5. A QSO. Tap to edit it.

To do lists items that need attention: QSOs that are unsent, refused by Wavelog or edited after uploading, and activation files you haven't submitted. While the practice band is on, Log shows the [practice log](practice-band.md#the-practice-log).

## Search and Statistics

| Type | To find |
| --- | --- |
| `japan` | A country |
| `ja1` | Callsigns, grids, parks, summits, names and comments containing it |
| `20m`, `ft4` | A band or mode |
| `2026`, `2026-10`, `2026-10-13` | A year, month or day in UTC |
| `japan 20m 2026` | QSOs matching every term |

The match count appears above the list. Tap it to open Statistics, which shows countries, grids and zones worked, a grid map, and QSOs by band, mode, month and hour. Tap a band, mode, country or grid there to filter the search.

On iPad and desktop, Statistics appears beside the list whenever no QSO is selected.

## Editing a QSO

![Edit QSO for a QSO with AB4SS](img/log-qso.webp)

1. QSO fields. RTTY QSOs include Name and QTH, and contest QSOs include exchanges.
2. The activation it belongs to.
3. Upload status. Send to Wavelog appears here until the QSO is uploaded.
4. Save QSO. Delete QSO, underneath, supports Undo.

## Wavelog

1. In Settings › Logging › Wavelog, type your Wavelog's Address.
2. Paste a read-write API key from Wavelog's API page.
3. Tap Test connection.
4. Choose the Station location. Its callsign has to match the one you use on air.
5. Turn on Use Wavelog.

| Setting | Effect |
| --- | --- |
| Send automatically | Sends each QSO as it is logged. With it off, send from Log with Send to Wavelog |
| Send edits to QSOs already sent | Wavelog doesn't accept edits over the API, so make changes in Wavelog directly |
| Send radio status | Shows RR73 in Wavelog as a radio with its dial and mode |
| Read Wavelog's log | Reads QSOs from Wavelog for decode colours, New and Hide worked. Dupes, Hunt and Repeat CQ still use only this device's log |

When Wavelog refuses a QSO, Log shows the reason with Fix or Send again. QSOs queue while the device is offline.

## Backup and import

| Action (Settings › Logging › Backup) | Effect |
| --- | --- |
| Back up the log | Saves every QSO, activation and Wavelog state to one file. Settings and the API key aren't included |
| Import a log | Reads a backup or any ADIF file. Skips duplicates already in the log and doesn't send imported QSOs to Wavelog |

Backup and import are disabled while the practice band is on.

## A log in a browser tab

Safari clears website storage after 7 days of inactivity, which deletes your log. This applies to tabs on iPhone, iPad and Mac. RR73 opened from the Home Screen, or from the Dock on a Mac, keeps its log.

The Home Screen app starts with an empty log. To transfer yours:

1. In the tab, choose Back up the log in Settings › Logging.
2. Choose Share › Add to Home Screen. On a Mac, choose File › Add to Dock.
3. Open RR73 from its icon and enter your callsign and grid.
4. Choose Import a log in Settings › Logging and select the backup file.
