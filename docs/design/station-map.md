# The station map

Status: proposed on `feat/next-level`, 24 December 2026, waiting for the owner's approval.

A map of the stations being heard, drawn around the operator. The decode list gives callsigns and grids; the map shows which way the band is open, how far, and where each station is. It works offline, takes nothing from a map service, and shows only what RR73 has decoded, logged or been told by PSK Reporter.

## Where it shows

| Screen | Map |
| --- | --- |
| Operate, FT8, FT4 and LQ8, on a phone | In the decode list's place, from the map button after the filters. The same button brings the list back |
| Operate, FT8, FT4 and LQ8, in regular width | Under Rx frequency, 46 % of the pane, from 640 pt of window height, or 900 pt with the bar along the bottom. Map in the pane's header turns it off and on, and so does Map on Operate in Settings › Appearance. The choice is kept (`mapPane`, on by default) |
| Operate, WSPR, on a phone | In the spot list's place, from the fifth button of the bottom bar |
| Operate, WSPR, in regular width | Beside the spots where the middle is 780 pt wide or more, else under them. Same switch, same setting |
| Spots › Heard you | Above the list, 240 pt high |
| A station's details, a WSPR spot's details | The path from the operator to that station, 168 pt high |
| Log › Statistics | The grids worked, 320 pt high, without the night side |

WSPR has no row of filters on a phone (docs/design/wspr.md), and its bottom bar has one button fewer than FT8's, so its map button goes there and costs no room.

## What it draws

- The projection is azimuthal equidistant, centred on the operator's grid, or on their country until the grid is set. Distance and bearing from the centre are true, so a great circle is a straight line and the range rings are circles. This is the projection of the great-circle maps operators use to point a beam.
- Sea, land and borders from Natural Earth (docs/reference-data.md, Coastlines and borders), the night side in four steps from sunset to 18° below the horizon, and 2 to 5 range rings with their distances.
- One dot for each callsign, from its latest decode. Size follows the SNR, and older dots fade. In FT8, FT4 and LQ8 the fill is the decode colour that ranks highest among the station's decodes, made darker or lighter where it would fall under 3:1 on the land. A ring marks the stations of the newest slot. Heard you and WSPR use one plain colour.
- A station stands at the grid in its messages, else at the last grid it sent since RR73 started, else at the grid of its latest QSO in the log. Without any of these it stands in its country and the dot is hollow. A 4-character grid covers 2° by 1°, so stations sharing one spread over it by a hash of their callsign and stay where they are from slot to slot.
- Callsigns go beside their dots in the order of the decode colours, stations calling you first. A callsign that would cover another, a dot or the edge is left out. Moving closer shows more.
- A line runs to the station being worked, red while RR73 is on air, and to the selected station.
- The caption counts the stations and gives the farthest one with a known grid.

The map takes the decode list's filter and Hide worked, so CQ shows who is calling and New shows where the new ones are. The station being worked keeps its dot whatever the filter.

## Gestures

| Action | Effect |
| --- | --- |
| Tap, click | Selects the station, as on its row. On a map 300 pt high or more, a card gives its country, distance, bearing and signal, with Call. It stands at the foot of the map, and at the top for a station near the foot, so a second tap still reaches the station |
| Tap the sea, or the selected station | Clears the selection |
| Double-tap, double-click | Calls the station |
| Touch and hold, right-click | Opens the station's details |
| Drag, pinch, wheel | Moves and zooms. The map then stays put until the button at the top right centres it again |

By itself the map keeps the operator in the middle at the smallest of 12 ranges, 1,000 to 20,015 km, that shows every station. In a page that scrolls (Heard you, the details) the map stays still, and a drag moves the page.

A screen reader gets one label with the number of stations: the list beside or behind the map holds each of them.

## Cost

Measured on 24 December 2026 in Chromium on the dev machine, a production build with the CPU slowed 4 times, an hour of slots of 30 decodes:

- A new slot made one task of up to 52 ms with the map showing, against 50 ms with the list. Idle, neither made a task over 50 ms. While the map is hidden nothing is drawn.
- The outlines add 64 kB to the precache (41 kB gzipped) and load the first time a map shows.

On an iPhone: not tested on a device.

## Alternatives rejected

- Map tiles from a service: a request for each view, no map offline, and terms to follow. Outlines are enough to place a station.
- A world map in Mercator or a plate carrée: a great circle becomes a curve and distances cannot be compared by eye.
- A globe to turn: half the Earth is always hidden.
- A screen of its own: the map would leave the waterfall and the transmit controls behind.
- Stations placed by looking callsigns up in an online directory: the owner has set callsign lookups aside.

## Open risks

- Not tested on a device: pinch and drag on an iPhone and an iPad, and the drawing time.
- A station in a large country with no grid can stand 2,000 km or more from where it is. The hollow dot says so, and no distance is given.
- The borders are Natural Earth's de facto lines. Disputed ones follow its choice.
