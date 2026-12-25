# Search in Settings

Status: proposed on `feat/next-level`, 24 December 2026, waiting for the owner's approval.

Settings has 155 rows over 17 screens, and the guide 82 sections over 14 pages. Up to 0.28.7 finding a row meant knowing its screen.

## What it does

- A search field stands at the top of the list on a phone, and at the top of the sections beside the detail on a large screen (`ui/SettingsSearch.svelte`). While something is typed, the results take the list's place: rows of Settings first, then the guide.
- A result opens its screen, scrolls to the row and marks it for 1.6 s. A row that waits for another switch, such as Baud rate with Rig control off, opens the screen that has the switch.
- The query stays while results are opened, so going back returns to them. Leaving Settings clears it.
- Rows this device can't have are left out: Rig control without Web Serial, the desktop app's time server in a browser, the output choice in Safari, Map on Operate on a phone.

## The list behind it

`lib/app/settings-index.ts` has every row by hand, as titled on its screen, with other words an operator may type for it. `settings-index.test.ts` reads the screens' sources and fails when a row is missing from the list or the list names a row that is gone. The decode colour categories and the checklist come from their own lists.

Every word typed has to begin a word of the entry. Titles that begin with the query come first, then titles with its words, then the other words. A screen's name narrows a search ("rtty watchdog") and doesn't list its rows by itself. The guide is searched by heading, and from 3 letters on by its text too.

## Alternatives rejected

- Reading the rows from the screens at run time: a screen has to be shown to have rows, and other words for them would still need a list.
- Fuzzy matching: with this few entries it adds wrong results and no right ones.

## Open risks

- Not tested on a device: the phone's keyboard over the results.
