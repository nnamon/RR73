# Operate

Operate is where you work stations: the waterfall at the top, the decode list under it and the [transmit controls](making-qsos.md) at the bottom.

![Operate with 2 slots of decodes](img/operate-decodes.webp)

1. Tx, in red. Tap or drag on the waterfall to move it.
2. Rx, in green. Start a drag on it to move it.
3. Slot bar, with the slot's UTC start, its decode count and its parity.
4. A message to you, marked with a red left edge.
5. A CQ.
6. Filters.
7. Map of the stations heard.
8. Saves a recent slot as a recording.

## The waterfall

The waterfall shows 0 to 3000 Hz, with the newest signals at the top. Tx moves in 5 Hz steps and stays within 200 to 2800 Hz in FT8, or 200 to 2767 Hz in FT4. With a mouse, click to set Tx and Shift-click to set Rx. To get away from other signals, use Find clear Tx in •••, which moves Tx to the quietest part.

## The decode list

The list keeps an hour of slots with the newest at the top, and pauses auto-scrolling while you touch it. While you call or work a station, unrelated decodes dim to grey while keeping their left colour bar.

## Selecting and calling

| Action | Touch | Mouse or keyboard |
| --- | --- | --- |
| Select, and move Rx | Tap | Click, or the up and down arrows |
| Call | Double-tap | Double-click, or Return |
| Open station details | Touch and hold | Right-click |

Calling a station leaves Tx where it is, because Hold Tx frequency in Settings › FT8 and FT4 is on by default. Turn it off and calling moves Tx to the station's frequency as well.

## Colours

Each row takes the colour of the first category it matches. The default scheme checks them in this order: My call, New grid, New call, Ending a QSO, CQ, Sent and Worked before. Change the categories in Settings › Decode colours.

## Marks and tags

| Mark | Meaning |
| --- | --- |
| Solid grey bar at the right | A dupe, worked today on this band and mode |
| Bar in the New call colour | Worked on another day |
| Lost | The station you called answered another |
| Next, 2nd, 3rd | Callers waiting while Repeat CQ runs |
| Dupe | A caller Repeat CQ skips |
| A reference, such as SG-0014 | The station you tapped Go on in Spots, for 60 min |

## Filters

| Chip | Shows |
| --- | --- |
| All | Every decode |
| CQ | CQ calls |
| New | Decodes marked by one of the New colour categories |
| To me | Messages with your callsign |
| Rx freq | Decodes within 10 Hz of Rx |
| Hide worked | Every decode except dupes, though messages to you always show |
| Sort | Each slot sorted by kind of message, then by frequency |

## The map

The map plots stations from the decode list centred on your grid, so distances and bearings are true. On iPhone, the map button after the filters switches between the list and the map. On iPad and desktop, the map appears below Rx frequency. The Map button in that header hides it, as does Map on Operate in Settings › Appearance.

Each dot uses its row's decode colour, scales with signal strength and fades with age. A ring marks stations from the latest slot, and a hollow dot marks a station whose country is known without a grid. The filters and Hide worked also apply to the map, and the shaded area shows night.

Tap a dot to select the station, double-tap to call, or touch and hold to open station details. Drag to pan, pinch to zoom, and use the button at the top right to re-centre the map.

## Band activity and Rx frequency

On iPad and desktop, the list splits into Band activity and Rx frequency. Rx frequency shows decodes within 50 Hz of Rx, messages to you and your own transmissions.

## In another window

In Chrome and Edge on desktop, RR73 keeps receiving and transmitting while minimised or behind another window. If a station calls you in the background, the tab title shows its callsign until you return.

Settings › FT8 and FT4 › Notify when a station calls adds a desktop notification with the message. It stays silent so notification sounds don't go out over the radio's audio device.
