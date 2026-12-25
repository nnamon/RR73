# Project status

This page records where RR73 stands, so that anyone picking the project up (a person or a coding agent) can carry on from the last release without the history of earlier sessions. Update it whenever a release changes what is open, waiting or decided. AGENTS.md has the rules for working in the repository, and `docs/writing-style.md` governs every word.

## Where it stands

The latest release is 0.30.0 (25 December 2026), live at https://nnamon.github.io/RR73/ with desktop installers on the GitHub release. Nothing is in progress: `main` is the release commit, and no branch carries unreleased work.

The design documents for the [station map](design/station-map.md), [search in Settings](design/settings-search.md) and [first start](design/first-start.md), the Log's [search and Statistics](design/log.md) and experiment [0016](experiments/0016-deeper-subtraction.md) give the reasons for what 0.30.0 adds.

The last releases, newest first:

| Version | Change |
| --- | --- |
| 0.30.0 | Decoder experiment 0016: 4.9 % more FT8 messages on 2499 recorded slots. A map of the stations heard on Operate and in WSPR; Statistics and a wider search in the Log; callsign and grid asked for on Operate at first start; search in Settings; one list in small windows and on an iPhone SE on its side |
| 0.29.0 | Rig control for the Yaesu FT-991A and FT-891, built from Yaesu's documents; Connect radio keeps the permission of a cable with 2 serial ports on macOS and Linux |
| 0.28.7 | iPhone and iPad follow a microphone that appears after audio starts; a chosen input that returns starts again; Radio and audio shows the input in use |
| 0.28.6 | On-screen text, the guide, the README and Version history rewritten to the style guide; the copy lint stops forcing fragments |
| 0.28.5 | Desktop app shows when a newer release exists; tauri-driver smoke tests run against the Linux build in CI |
| 0.28.4 | Decoder experiment 0015: stage 3 rebuilds its residual strongest first, and OSD decodes whose locator lies far from the sender's country are dropped |
| 0.28.3 | Guide has its own icon |
| 0.28.2 | LQ8 resolves 20-bit hashes sent in the reference library's form |
| 0.28.0, 0.28.1 | LQ8 as a mode; POTA files log LQ8 as MFSK |

## Waiting on the owner

These need the owner's radio or devices, and nothing that depends on them should be built first:

- **IC-705 on Windows.** Rig control opens the port and the radio never answers. Since 0.24.9, Copy connection log records the first 96 bytes each way, and that log is the next step.
- **FT-991A and FT-891.** Neither radio has been connected to RR73, and the owner has neither. The first operator who has one follows the First session under Yaesu FT-991A and FT-891 in `docs/design/cat.md`, and what that section marks Unverified stays open until then.
- **Desktop app.** Rig control through the native serial bridge, the time server and the update notice on real machines. Whether the guide's links to other websites open from the desktop app is unverified.
- **Bluetooth receive audio.** Following a late microphone (0.28.7) is not tested on a device. A FiiO BTR5 on an iPhone sends audio, but Voice Recorder hears nothing from the cable either; the BTR5's own microphone may be the one in use. The owner's BTR13 works.
- **Timing on the air.** Correct Tx timing, decode timing on a phone, and the Tx delay through Bluetooth audio on iOS.
- **On the air.** Contest exchange, LQ8 against another LQ8 station, and whether Wavelog accepts LQ8 as `MODE DATA` with `SUBMODE LQ8` (a refusal shows the QSO under To do, which the owner accepted).
- **The new screens of 0.30.0 on real devices.** Pinch and drag on the map, the keyboard over the search in Settings, the return key between Callsign and Grid, a phone on its side with its insets, the decoder's time per slot on an iPhone, and how Windows shows the notification of a caller.
- **Weekly data refresh.** A scheduled CI job that refreshes the country file and the POTA and SOTA lists between releases. The owner hasn't decided whether they want it.

Held until rig control is tested on the radios: warnings about radio settings (NR, NB and similar), ALC and SWR meters in Tune, WSPR power read from the radio, radio profiles, and the IC-705 level profile for the iPhone.

## Open work

In the owner's order of priority, decoding first:

1. **Decoder.** Experiment 0016 cut the misses beside another signal on the 6 public receivers from 1144 to 619. Overlap is still the largest cause among the 1278 left, and 375 of those 619 fail even with every other known signal subtracted. The 270 strong misses that stand alone need frequency drift and fading measured across a transmission. LDPC and OSD take almost half of WebKit's time, most of it the CQ hypothesis.
2. **FT4 recordings.** `tools/kiwi` records FT8 only. FT4 needs its dials and 7.5 s slots in the recorder before the decoder can be measured on real FT4.
3. **Android and iOS apps** through Tauri: Android self-signed and built in Docker, iOS signed with the owner's free Apple ID every 7 days. No paid accounts or certificates.
4. **Writing pass on code comments** and on the design, decision and experiment records. The on-screen text, the guide, the README and the changelog were rewritten in 0.28.6.
5. **Low priority:** other web SDR sources (the owner picks), and FST4W, Q65, PSK31 or CW.

## Decisions to keep

The owner has dropped these, and they are not to come back: activator mode, the decoder lab, decode history, the IC-705 GPS grid, Club Log, eQSL and HRDLog destinations, LoTW signing, a minimum dB to reply, SuperFox, re-decoding past slots, waterfall controls other than the palette, averaging or smoothing in the waterfall, lists that open inside the ••• menu, a log prompt, and park-to-park flags on callers.

Rules the owner has set that AGENTS.md doesn't spell out:

- Never contact anyone: no emails, issues, forms or requests to operators or organisations.
- Respect web SDR operators who block program clients (`ext_api` 0, `too_busy`): drop the receiver, never work around the block.
- The relay carries no third-party credentials. Tests never reach real services, and test spots never go to the production relay.
- No one-time migrations or compatibility shims: change a default and leave stored choices alone.
- The operator controls every setting; defaults stay sane and nothing is locked or lectured about.
- CAT keying stays opt-in.
- Rig control comes from the manufacturers' documents only. Nobody implementing it reads Hamlib or other rig libraries, and nothing in the repository cites them.
- Example callsigns are 9V1NE (the operator), AB4SS, 9V1DE and OE3OGC. Real callsigns stay where they are real data.
- Interface text is dense and frictionless: no confirmation steps, and as much room for the decode list as possible.

## Working setup

- **Layout.** The owner's project directory holds the repository as `rr73/`, task worktrees under `worktrees/`, and local files that stay out of this public repository (release notes for the relay, the LQ8 reference library). Sessions work inside that directory only.
- **Worktrees.** Each task gets its own worktree, made from the project directory with `git -C rr73 worktree add "$PWD/worktrees/<task>" -b <branch> origin/main`, with `.env` copied in. Remove the worktree and its Docker volumes (`docker volume ls`, named after the worktree directory) once its branch is merged; build output runs to gigabytes per worktree.
- **Corpus.** Recordings live outside the repository on an external drive, at the path `RR73_CORPUS` gives in `.env`. Only `docker compose` reads it, mounted at `corpus/`.
- **Releasing.** `tools/release/release.sh prepare patch|minor` on the branch, push, then `tools/release/ship.sh <worktree> <version> <previous version> <full commit SHA>`, which waits for CI, fast-forwards `main`, publishes and checks the deploy. AGENTS.md lists the checks to run first.
- **Relay deployment.** The owner runs a QSP relay at the app's version and updates it after each release. Its access details and update script are in `release-tools/` in the project directory, outside this public repository.
