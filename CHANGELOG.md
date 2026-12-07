# Changelog

World and userscript share one version. "Client version" is the number the world sends in slot data: a userscript
older than that warns that it needs an update. Since 0.2.0 no item or location id has changed, so a newer apworld
still matches older seeds. Pushing a `vX.Y.Z` tag publishes the newest entry below as a GitHub release.

## [0.12.2] - 2026-12-07

Client version 8 (unchanged). No changes to generation: seeds come out the same as with 0.12.1.

### Fixed
- Client: with `Guess Time` locked, **Apply to room** never raised the room's guess time after a Progressive Guess
  Time arrived: it only shortened a timer that was too long and left a shorter one as it was. It now sets the room's
  guess time to exactly your allowed time. A shorter timer still counts; set it by hand after applying if you want one.
- Client: with `Dub & Rebroadcast` locked, correct dub songs could fail to count toward the Dub checks. The client only
  understood the song's dub and rebroadcast flags as exact `true`/`false` values. It now also reads 1/0 and
  "true"/"false" and any spelling of the field (`dub`, `isDub`, `is_dub`, ...). When the answer results don't say,
  it falls back to AMQ's song library entry for the song. The same goes for rebroadcasts.

## [0.12.1] - 2026-11-22

Client version 8 (unchanged). No changes to generation: seeds come out the same as with 0.12.0.

### Fixed
- Client: with `Song Category` locked, the Instrumental, Chanting, Character and Standard checks never progressed.
  AMQ's `answer results` don't include a song's category at all, so the client never knew one and counted every
  song without it. It now looks the song's `annSongId` up in AMQ's own song library (`libraryCacheHandler`), which it
  asks AMQ to load when you connect, the same way community userscripts read song categories. Songs the library
  doesn't know still count without a category, unless the room allows only one category for that song type: then
  the song has that one. The panel shows "unknown category" for such songs, and the log says once if the library
  doesn't load.

## [0.12.0] - 2026-11-01

Client version 8 (unchanged). No changes to generation: seeds come out the same as with 0.11.0.

### Added
- Client: **List check** in the panel. Reads an AniList or Kitsu list by username, or a MyAnimeList export file
  (every status but Planning), gets the songs from AnisongDB and genres and scores from AniList, and names the checks
  the list can't do: song types, decades, genres, formats, difficulty tiers, seasons, song categories, anime scores,
  dubs and rebroadcasts and the variety challenges. Before generating it gives an `exclude_locations` block for the
  YAML; while connected to an `own_list` seed it marks those open checks, keeps them out of Play next and gives the
  `/send_location` commands for the server console. A world test checks the client names the same checks as the
  world.

### Changed
- Client: AMQ chat and the panel log are in Archipelago's colors: you in magenta and other players in yellow, items
  by class (progression plum, useful blue, traps salmon, filler cyan), locations green, behind a colored `[AP]` tag.
  The client's own messages are colored too: traps salmon, boosts blue, warnings orange, Death Links red, goal and
  finale green.

### Fixed
- Client: disconnecting and connecting again (or reloading the page) mid-game started the game over: the streak,
  flawless start, game challenges and the game-over summary reset. Only a dropped connection that reconnected by
  itself carried on. A reconnect to the same slot now always continues the game, and a reload restores it unless AMQ
  has started a new game since. Streaks still start over with each new AMQ game.

Checked against a real room's settings (`hostModal.getSettings(true)`):
- Client: Apply to room (and `/ap lobby`) now sets the room's Answering (`answeringMode`) to match `answer_mode`:
  Typing for `typing`, Multiple Choice for `multiple_choice`, untouched for `any`. The lobby guide shows it as
  "Answering".
- Client: the room's Answering also tells how a song was answered: in a Typing room a song only counts as multiple
  choice if you took the choices as a hint, and in a Multiple Choice room every song does. Before, a room where AMQ's
  song data said nothing counted every song with a warning.
- Client: Apply to room never set song categories: AMQ keeps them per song type (`openingCategories`,
  `endingCategories`, `insertCategories`), not in one `songCategories` setting, so they were always left to set by
  hand. It now sets all three.
- Client: Apply to room only looked for the dub and rebroadcast switches at the top level of the room settings;
  AMQ keeps them in `modifiers`.

## [0.11.0] - 2026-11-01

Client version 8: seeds from this version need the 0.11.0 userscript (older ones say so when they connect). No item
or location changed, and with the default `answer_mode` seeds come out the same as with 0.10.4.

### Added
- `answer_mode` option: `any` (default), `typing` or `multiple_choice`. With `typing`, songs where you had AMQ's
  multiple choice options (also taken as a hint during the song) are ignored; with `multiple_choice`, typed ones are.
  Ignored songs don't break streaks, the panel marks songs answered from multiple choice, and the lobby guide lists
  the mode as a reminder (it is your own setting, not a room filter). If the client can't tell how a song was
  answered, the song counts and the log says so once.
- The Sweaty preset is typing only.

### Changed
- Client: a click on a multiple choice option locks in your answer for Quick Draw, like Enter in the answer box.
- Client: Reverse Typing and Tiny Text Traps also reach the multiple choice options.

## [0.10.4] - 2026-11-01

Client version 7 (unchanged). No changes to generation: seeds come out the same as with 0.10.3. Only the panel
changed; what the client counts and sends is the same.

### Fixed
- Client: the panel's buttons and drop-down menus were close to unreadable on AMQ, whose stylesheet gives them
  light text without a dark background. Every text box, menu and button now has its own colors, with a visible
  focus outline and readable placeholders.
- Client: a log line arriving while you typed (a reconnect attempt, chat) redrew the panel and threw away a
  half-typed server address, slot name or password. The panel now keeps what you typed, where the cursor was, and
  the Log's scroll position.
- Client: the password box no longer offers the browser's saved AMQ password, which would have been sent to the
  Archipelago server.

### Changed
- Client: a redesigned panel. A header shows the connection state and has Disconnect and close buttons; checks,
  fragments and the goal show as progress bars; counters are tiles; offline, trap and finale notes stand out; the
  last song's result is green, red or yellow for counted, missed or ignored. Sections are cards that remember
  whether they are open across page loads, and show their count as a badge. Open checks color what they hold by
  Archipelago's item classes and mark locked checks' missing unlocks. The login fields have labels, and Enter
  connects. The Log shows the whole history and follows the newest line. The **AP** button's dot shows the
  connection state while the panel is closed.

## [0.10.3] - 2026-11-01

Client version 7 (unchanged). No changes to generation: seeds come out the same as with 0.10.2.

### Fixed
- Client: connecting to a server without encryption (`ws://`, such as a self-hosted MultiServer) on another
  computer failed with an uncaught "insecure WebSocket connection" error. Browsers only let an https page like AMQ
  use `ws://` with a server on the same computer. The panel now says so and how to allow it in your browser (see the
  setup guide's "Servers without wss://").
- Client: a dropped connection to an address typed without `ws://` or `wss://` now reconnects with the one that
  worked. Before, a reconnect while the server was down also tried `ws://`, which the browser blocks, and that
  stopped reconnecting altogether. When neither answered at first, the retries now try both again, so a local
  server started a moment later is found.

## [0.10.2] - 2026-10-29

Client version 7 (unchanged). No changes to generation: seeds come out the same as with 0.10.1.

### Fixed
- Client: every song showed "unknown year" and none counted while Decades (or Seasons) were gated. AMQ now sends a
  song's vintage as a localization object (`{ key, data: { year } }`) instead of text like "Fall 2009"; the client
  reads both.

## [0.10.1] - 2026-10-29

Client version 7 (unchanged). No changes to generation: seeds come out the same as with 0.10.0.

### Fixed
- Client: Backspace did nothing in the panel's text boxes (server, slot, password, backup), because AMQ's page-wide
  key handlers saw those key presses too.

## [0.10.0] - 2026-10-28

Client version 7: seeds made with this version need the new userscript (an older one warns that it needs an
update). Every seed generates differently, because Liner Notes joined the filler items.

### Added
- `Seasons` as an optional unlock category: you start with `starting_seasons` random airing seasons (default 2) and
  Season Passes unlock the rest. With `season_checks`, the season checks need their passes. The room settings can't
  filter by season, so the lobby guide lists your seasons without changing the room. The Sweaty preset locks it.
- The `completionist` goal: the fragments plus `completion_percentage` percent of your checks (default 70). The
  count leaves out checks that only hold filler (`exclude_locations`, `own_list_safety`), but sending them still
  counts toward it.
- Liner Notes, a filler item: a free hint for one of your open checks, picking another player's progression item
  first. If nothing is worth hinting yet, it is kept until something is.
- Client: an open check that is out of logic says which unlocks it waits for (for example `needs Decade Pass:
  1990s` or `Genres: 3 more`) and is listed after the checks you can do now. Slot data gives each check the
  unlocks its rule needs.

## [0.9.0] - 2026-10-27

Client version 6 (unchanged; the userscript only gets a new version number). Seeds with `song_source: own_list`
generate differently.

### Added
- `own_list_safety` (on by default, only with `song_source: own_list`): checks a small anime list may not be able to
  reach (most genres, OVA, ONA and Special, the 1980s and 1990s, Brutal songs, Insert Songs, song categories,
  Overlooked anime, dubs and rebroadcasts, Nexus and the biggest variety challenges) are excluded, so they only hold
  filler or traps.
- A warning when `own_list` is combined with the `scholar` or `specialist` goal.
- The player guide explains what to do about a check your list can't reach: `exclude_locations` with group names,
  or `/send_location` from the server console.

### Fixed
- Excluded checks could fail generation when there were few traps, because most boosts are useful items and
  excluded checks only take filler. Hype Cheers now make up the difference, and milestones grow so the unlocks and
  fragments still fit outside the excluded checks.

## [0.8.1] - 2026-10-26

Client version 6 (unchanged). No changes to generation: seeds come out the same as with 0.8.0.

### Added
- Descriptions for every item, location, item group and location group, for the website and other tools.
- The userscript updates itself: its `@updateURL` and `@downloadURL` point at the latest GitHub release.
- Tagged releases on GitHub with `amq.apworld` and the userscript attached. CI checks that the world, userscript and
  changelog versions agree.

## [0.8.0] - 2026-10-26

Client version 6.

### Added
- Song Category, Anime Score and Dub & Rebroadcast as optional unlock categories, with passes, a Progressive Score
  Lens and their own checks.
- Quick Draw checks (on by default), Year Collector and optional Nexus checks.
- Mulligan and Spotlight boosts, and the Blind Trap.
- Ring Link, `death_link_trigger` (miss streak, poor game or either) and `death_link_amnesty`.
- Option presets: Casual, Watched-only Strict, Sweaty and Short Async.
- Client: keeps counting while offline and sends the held checks on reconnect (the save with more songs played
  wins), with export and import in a Backup section.
- Client: Play next suggestions with room focus (`/ap next`, `/ap lobby next`), hint buttons for missing unlocks
  (`/ap missing`) and an end-of-game summary.

### Changed
- Client: reads the new song fields leniently and counts songs when it can't read them.

## [0.7.0] - 2026-10-26

Client version 5.

### Added
- Sample Point as an optional unlock category: Start is open, Sample Passes unlock Middle, End and Random, each with
  a check for 10 correct songs.
- Comeback checks (with `challenge_checks`): Bounce Back, Comeback and Strong Finish.
- Trap Link: traps are shared, and other games' traps are matched by name to the closest trap here.
- Goals `scholar` (every Genre Scholar check) and `specialist` (every song type check). Checks collected remotely
  count.
- Universal Tracker support: slot data carries the options that shape locations and rules.
- Client: warns once per game in AMQ's chat when most of its songs didn't count, naming the most common reason.

## [0.6.0] - 2026-10-26

Client version 4.

### Added
- Client: scouts every open check on connect and shows what it holds (item and owner, importance only, or
  nothing).
- Guess Time as an optional unlock category, with Progressive Guess Time items.

## [0.5.0] - 2026-10-26

Client version 3.

### Added
- Season checks (on by default): 10 correct songs per airing season, and Four Seasons in one game.
- Client: multiworld messages, traps and Death Links in AMQ's chat, and `/ap ...` from AMQ's chat to the
  multiworld.
- Client: Apply to room (`/ap lobby`) writes your unlocks into the room settings.

### Changed
- Hype Cheer gives +2 milestone progress and shortens active traps.

## [0.4.0] - 2026-10-26

Client version 2.

### Added
- `easy_floor`, `medium_floor` and `hard_floor` set the difficulty tier boundaries, and `free_difficulty_tiers` how
  many tiers are open from the start.

## [0.3.0] - 2026-10-26

Client version 2.

### Added
- `song_source`: `any`, `own_list` (only songs from your own anime list count) or `mixed` (extra on-list and
  off-list checks).

## [0.2.0] - 2026-10-26

Client version 2.

### Added
- Mahou Shoujo, Psychological and Thriller genres, location groups, `start_inventory_from_pool` and Death Link.
- Stage-locked checks wait for fragments in the client.
- Client: progress, boosts and pending traps are saved on the Archipelago server, a lobby settings guide, a result
  line per song, auto-reconnect.
- World and client test suites, and CI against Archipelago 0.6.7 and `main`.

### Changed
- Stable ids: adding content no longer shifts existing item or location ids.
- Friendlier start: neighbouring starting decades, a broad starting genre, Easy and Medium open.

### Fixed
- The packed `.apworld` failed to load in Archipelago ("No functional world found"). `build.py` replaces
  `build.sh`.
- Generation no longer fails when the item pool doesn't fit; `milestone_count` is raised instead.

## [0.1.0] - 2026-10-26

First version of the world and the userscript client.
