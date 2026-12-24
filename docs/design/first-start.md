# First start

Status: proposed on `feat/next-level`, 24 December 2026, waiting for the owner's approval.

Up to 0.28.7 a new install opened on an empty list with a link to the guide. The callsign and grid were in Settings › Station, and a tap on CQ answered "Set callsign and grid in Settings" in the status line.

## What a new operator gets

- Operate's empty list (`ui/SetUp.svelte`) has the Callsign and Grid rows of Settings until both are set, in FT8, FT4, LQ8 and WSPR. Return in Callsign goes on to Grid, and Use GPS fills it.
- Under them are the practice band's switch and the getting started guide, until the log has a QSO. Decodes take their place as they arrive, but wait while the callsign or grid is being typed.
- A tap on something that transmits while the callsign or grid is missing opens a sheet with the same rows (`ui/SetUpSheet.svelte`, `lib/state/setup.svelte.ts`). It saves on Done and then goes ahead with what was tapped: FT8's sequencer carries on by itself, and the beacon and the keyboard modes start again from the tap on Done. Closed any other way, what was tapped is off, so setting the callsign later puts nothing on air. RTTY needs the callsign only.
- The rows are one component (`ui/StationFields.svelte`) in all 3 places, so a callsign typed in one shows in the others.

## The log in a Safari tab

WebKit deletes what a site has stored after 7 days of browsing without a visit to it ([Tracking Prevention in WebKit](https://webkit.org/tracking-prevention/), [Updates to Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/)). A web app on the Home Screen or in the Dock is exempt and has a store of its own. RR73 asks for persistent storage when the first QSO is logged, which Safari grants on rules of its own.

So a Safari tab on an iPhone, an iPad or a Mac gets one more row, on Operate's empty list and in the Log, that opens the guide on adding RR73 to the Home Screen and moving the log (`lib/app/platform.ts`, `keepLogBy`).

## Alternatives rejected

- A welcome screen or a tour before Operate: a step to dismiss, and the same words as the guide.
- Refusing to receive until the callsign is set: receiving needs no callsign.
- Starting the practice band by itself: its stations could be taken for real ones.

## Open risks

- Not tested on a device: the return key moving from Callsign to Grid on the iOS keyboard, and Safari's deletion itself.
- `keepLogBy` reads the browser's name for Safari on a Mac. A browser that calls itself Safari gets the row too.
