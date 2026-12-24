# Logging

The log lives on the device and works with no network. Open it with Log on Operate.

![The log with 1 QSO waiting for Wavelog](img/log.webp)

1. Search by callsign, country, band, mode or date.
2. Add a QSO by hand.
3. Export the QSOs in view as an ADIF file.
4. Send the QSOs waiting for Wavelog.
5. A QSO. Tap it to edit it.

To do lists what still needs your attention: QSOs that are unsent, refused by Wavelog or changed since sending, and activation files you haven't submitted. While the practice band is on, Log shows the [practice log](practice-band.md#the-practice-log) instead.

## Search and Statistics

| Type | To find |
| --- | --- |
| `japan` | A country |
| `ja1` | Callsigns, grids, parks, summits, names and comments that contain it |
| `20m`, `ft4` | A band or a mode |
| `2026`, `2026-10`, `2026-10-13` | A year, month or day, in UTC |
| `japan 20m 2026` | QSOs that match every word |

The number of QSOs found is above the list. Tap it for Statistics, which gives the countries, grids and zones worked, a map of the grids, and QSOs by band, mode, month and hour. Tap a band, mode, country or grid there to add it to the search.

On an iPad or a computer, Statistics is beside the list while no QSO is open.

## Editing a QSO

![Edit QSO for a QSO with AB4SS](img/log-qso.webp)

1. The QSO's fields. RTTY QSOs add Name and QTH, and contest QSOs add the exchanges.
2. The activation it belongs to.
3. Where the QSO has gone. Send to Wavelog shows here until it has gone there.
4. Save QSO. Delete QSO, under it, offers Undo.

## Wavelog

1. In Settings › Logging › Wavelog, type your Wavelog's Address.
2. Paste a read-write API key from Wavelog's API page.
3. Tap Test connection.
4. Choose the Station location. Its callsign has to match the one you use on air.
5. Turn on Use Wavelog.

| Setting | Effect |
| --- | --- |
| Send automatically | Sends each QSO as it is logged. With it off, send from Log with Send to Wavelog |
| Send edits to QSOs already sent | Wavelog takes no edits, so repeat each edit in Wavelog |
| Send radio status | Shows RR73 in Wavelog as a radio, with its dial and mode |
| Read Wavelog's log | Reads every QSO Wavelog holds for the decode colours, New and Hide worked. Dupes, Hunt and Repeat CQ still use only this device's log |

When Wavelog refuses a QSO, Log shows the reason with Fix or Send again. QSOs wait while the device is offline.

## Backup and import

| Action, in Settings › Logging › Backup | Effect |
| --- | --- |
| Back up the log | Saves every QSO, activation and Wavelog state to one file. Settings and the API key aren't included |
| Import a log | Reads a backup or any ADIF file. It skips QSOs the log already holds, and doesn't send imported QSOs to Wavelog |

Backup and import wait until you turn off the practice band.

## A log in a browser tab

Safari deletes what a web page has stored after 7 days without a visit, and the log goes with it. This applies to tabs on an iPhone, an iPad and a Mac. RR73 opened from the Home Screen, or from the Dock on a Mac, keeps its log.

The app on the Home Screen starts with an empty log. To move yours:

1. In the tab, choose Back up the log in Settings › Logging.
2. Choose Share › Add to Home Screen. On a Mac, choose File › Add to Dock.
3. Open RR73 from its icon and set your callsign and grid.
4. Choose Import a log in Settings › Logging, and pick the backup.
