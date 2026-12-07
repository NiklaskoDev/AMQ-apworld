// ==UserScript==
// @name         Anime Music Quiz - Archipelago Client
// @namespace    https://github.com/niklaskodev/amq-apworld
// @version      0.12.2
// @description  Connects Anime Music Quiz to an Archipelago multiworld. Unaffiliated fan project.
// @homepageURL  https://github.com/niklaskodev/amq-apworld
// @supportURL   https://github.com/niklaskodev/amq-apworld/issues
// @updateURL    https://github.com/niklaskodev/amq-apworld/releases/latest/download/amq_archipelago.user.js
// @downloadURL  https://github.com/niklaskodev/amq-apworld/releases/latest/download/amq_archipelago.user.js
// @match        https://animemusicquiz.com/*
// @match        https://*.animemusicquiz.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/* Everything read from AMQ lives in the "AMQ adapters" section. If the site changes, only that section needs edits.
   Debug from the browser console with window.AMQAP (state, last payload, helpers). */
(function () {
  'use strict';

  const GAME = 'Anime Music Quiz';
  const CLIENT_VERSION = 8;
  const TYPES = { 1: 'Opening', 2: 'Ending', 3: 'Insert Song' };
  const DECADES = ['1980s & Earlier', '1990s', '2000s', '2010s', '2020s'];
  const DECADE_YEARS = { '1980s & Earlier': [null, 1989], '1990s': [1990, 1999], '2000s': [2000, 2009], '2010s': [2010, 2019], '2020s': [2020, null] };
  const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mecha', 'Music', 'Mystery', 'Romance',
    'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Mahou Shoujo', 'Psychological', 'Thriller'];
  const FORMATS = ['TV', 'Movie', 'OVA', 'ONA', 'Special'];
  const TIERS = ['Easy', 'Medium', 'Hard', 'Brutal'];
  const SEASONS = ['Winter', 'Spring', 'Summer', 'Fall'];
  const SAMPLE_POINTS = ['Start', 'Middle', 'End', 'Random']; // Start is always open
  const SAMPLE_VALUES = { 1: 'Start', 2: 'Middle', 3: 'End' }; // AMQ's samplePoint.standardValue
  // guess-rate floors (%) matching the lobby slider; seeds set their own via slot data, these are the defaults
  const DEFAULT_FLOORS = { Easy: 60, Medium: 25, Hard: 10, Brutal: 0 };
  const DEFAULT_FREE_TIERS = 2;
  const tierFloor = t => ((S.data && S.data.difficulty_floors) || DEFAULT_FLOORS)[t];
  const freeTiers = () => (S.data && S.data.free_difficulty_tiers) || DEFAULT_FREE_TIERS;
  const GUESS_TIME_MAX = 60; // AMQ's longest guess time
  const CATEGORIES = ['Standard', 'Instrumental', 'Chanting', 'Character']; // Standard is always open
  const SCORE_TIERS = ['Acclaimed', 'Well Liked', 'Mixed', 'Overlooked'];
  const DEFAULT_SCORE_FLOORS = { Acclaimed: 8, 'Well Liked': 7, Mixed: 6, Overlooked: 0 };
  const scoreFloor = t => ((S.data && S.data.score_floors) || DEFAULT_SCORE_FLOORS)[t];
  const DEFAULT_FREE_SCORE_TIERS = 2;
  const freeScoreTiers = () => (S.data && S.data.free_score_tiers) || DEFAULT_FREE_SCORE_TIERS;
  const TIMED_TRAPS = { 'Mute Trap': 'mute', 'Reverse Typing Trap': 'reverse', 'Tiny Text Trap': 'tiny', 'Blind Trap': 'blind' };
  const TRAPS = [...Object.keys(TIMED_TRAPS), 'Streak Wipe Trap', 'Tax Collector Trap'];
  const DEATH_GAME_SONGS = 10; // a Poor Game death needs at least this many eligible songs

  // ---------- storage (never throws) ----------
  const LS = 'amq_ap_';
  const load = (k, d) => { try { const v = localStorage.getItem(LS + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } };
  const uuid = () => {
    let u = load('uuid', null);
    if (!u) { u = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); save('uuid', u); }
    return u;
  };

  // ---------- state ----------
  const freshProgress = () => ({
    v: 1, total: 0, type: {}, decade: {}, genre: {}, format: {}, rarity: {}, season: {}, sample: {},
    category: {}, score: {}, dub: {}, years: {}, quick: {}, nexus: 0,
    listOn: 0, listOff: 0, bounce: 0,
    processed: 0, encore: 0, shield: 0, mulligan: 0, spotlight: 0, traps: { mute: 0, reverse: 0, tiny: 0, blind: 0 },
    finaleDone: false, ringBank: 0, deathCharges: 0, answered: 0, linerNotes: 0, noted: [],
  });
  const freshGame = () => ({
    songs: 0, eligible: 0, eligibleCorrect: 0, streak: 0, best: 0, missRun: 0,
    types: new Set(), decades: new Set(), genres: new Set(), seasons: new Set(), listOn: 0, listOff: 0, standing: null,
    finalized: false, afterMiss: false, dry: 0, armed: false, comebackBest: 0, ignored: 0, reasons: {}, lobbyWarned: false,
    checksSent: 0,
  });
  const S = {
    ws: null, connected: false, ready: false, offline: false, manualClose: false, retries: 0, retryTimer: null,
    conn: load('conn', { url: 'archipelago.gg:38281', slot: '' }), password: '',
    seed: '', team: 0, slot: 0, slotName: '', data: null, players: {}, slotInfo: {}, games: {},
    checked: new Set(), received: [], queued: [], scouts: {}, scoutMode: load('scout', 'items'), warned: new Set(),
    unlocks: null, fragments: 0, prog: freshProgress(), game: freshGame(), pending: [],
    goalSent: false, quizSeen: false, lastPayload: null, lastSong: '', log: [], logHtml: [], chatMode: load('chat', 'mine'), connError: '',
    songStart: 0, lastSubmit: 0, songChoices: null, ringSource: Math.floor(Math.random() * 2 ** 31),
    library: { asked: 0, loaded: false }, // AMQ's song library, see loadLibrary
  };

  // ---------- AMQ adapters ----------
  const canon = (list, value) => {
    if (typeof value !== 'string') return null;
    const v = value.trim().toLowerCase().replace(/[-_]/g, ' ');
    return list.find(x => x.toLowerCase().replace(/-/g, ' ') === v) || null;
  };
  // vintage is a string ("Fall 2009") on older AMQ and a localization object ({ key, data: { year } }) on newer AMQ;
  // both become "Season Year" text here. The season is a season word in the key (e.g. "...fall") or a 0-3 season id.
  function vintageText(vintage) {
    if (!vintage || typeof vintage !== 'object') return String(vintage || '');
    const data = vintage.data || {};
    const year = data.year !== undefined ? data.year : vintage.year;
    const word = [data.season, vintage.season, vintage.key].find(v => typeof v === 'string');
    const id = [data.seasonId, data.season, vintage.seasonId].find(v => typeof v === 'number');
    const season = (word && (/(?:^|[^a-z])(winter|spring|summer|fall|autumn)(?![a-z])/i.exec(word) || [])[1]) || SEASONS[id];
    if (year !== undefined && year !== null) return `${season || ''} ${year}`.trim();
    try { // last resort: let AMQ render it
      if (typeof localizationHandler !== 'undefined' && vintage.key) return String(localizationHandler.translate(vintage.key, data));
    } catch (e) { /* fall through */ }
    return '';
  }
  function yearOf(vintage) {
    const m = /(\d{4})/.exec(vintageText(vintage));
    return m ? +m[1] : null;
  }
  function decadeOf(vintage) {
    const y = yearOf(vintage);
    if (y === null) return null;
    return y < 1990 ? DECADES[0] : y < 2000 ? DECADES[1] : y < 2010 ? DECADES[2] : y < 2020 ? DECADES[3] : DECADES[4];
  }
  function seasonOf(vintage) {
    const m = /^\s*([a-z]+)/i.exec(vintageText(vintage));
    if (!m) return null;
    return /^autumn$/i.test(m[1]) ? 'Fall' : canon(SEASONS, m[1]);
  }
  function tierOf(rate) { // animeDifficulty is a number, or the string "Unrated"
    if (typeof rate !== 'number' || !isFinite(rate)) return null;
    return TIERS.find(t => rate >= tierFloor(t));
  }
  function formatOf(type) {
    if (typeof type !== 'string') return null;
    const t = type.toLowerCase();
    if (t.includes('special')) return 'Special';
    if (t.includes('movie') || t.includes('film')) return 'Movie';
    return canon(FORMATS, type);
  }
  function genresOf(raw) {
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object') ? Object.values(raw) : [];
    const names = list.map(g => (typeof g === 'string' ? g : g && (g.name || g.genre || g.tag || g.title)));
    return [...new Set(names.map(n => canon(GENRES, n)).filter(Boolean))];
  }
  const firstSet = (s, keys) => keys.map(k => s[k]).find(v => v !== undefined && v !== null);
  // answer results don't say a song's category. AMQ's song library (libraryCacheHandler, as community scripts read it)
  // does, by annSongId, numbered as below; it is only filled once something asks for it, see loadLibrary.
  const LIBRARY_CATEGORIES = { 1: 'Instrumental', 2: 'Chanting', 3: 'Character', 4: 'Standard' }; // 0: none
  const LIBRARY_WAIT = 60000; // how long a library load may take before the client says it is missing
  const CATEGORY_SETTINGS = { Opening: 'openingCategories', Ending: 'endingCategories', 'Insert Song': 'insertCategories' };
  const library = () => (typeof libraryCacheHandler !== 'undefined' && libraryCacheHandler) || null;
  /** 'ready', 'loading' or 'missing' (no library on the page, or it didn't load in time). */
  function libraryState() {
    const L = library();
    if (!L || typeof L.getCachedAnnSongEntry !== 'function') return 'missing';
    if (S.library.loaded || (L.animeCache && Object.keys(L.animeCache).length)) return 'ready';
    return S.library.asked && Date.now() - S.library.asked < LIBRARY_WAIT ? 'loading' : 'missing';
  }
  /** Song categories, and dubs and rebroadcasts the answer results don't flag, come from the song library. */
  const needsLibrary = () => gated('Song Category') || gated('Dub & Rebroadcast');
  /** Asks AMQ once to load its song library, which the song category, dub and rebroadcast checks read. */
  function loadLibrary() {
    const L = library();
    if (S.library.asked || !L || typeof L.getCache !== 'function' || libraryState() === 'ready') return;
    S.library.asked = Date.now();
    try { L.getCache(() => { S.library.loaded = true; }); } catch (e) { S.library.asked = -LIBRARY_WAIT; }
  }
  /** The song's category from AMQ's song library, or else from the room when it allows one category for the song's
   *  type. undefined when neither tells: the song counts and its category's checks can't progress. */
  /** The song's entry in AMQ's song library, or null when the library doesn't know it (or isn't loaded). */
  function libraryEntryOf(s) {
    try {
      const entry = s.annSongId !== undefined && s.annSongId !== null && library() && library().getCachedAnnSongEntry(s.annSongId);
      return entry && typeof entry === 'object' ? entry : null;
    } catch (e) { return null; } // library not ready
  }
  function categoryOf(s, type) {
    const entry = libraryEntryOf(s);
    const known = entry && entry.songEntry && LIBRARY_CATEGORIES[entry.songEntry.category];
    if (known) return known;
    const set = roomSetting(CATEGORY_SETTINGS[type]);
    const open = set && typeof set === 'object' ? CATEGORIES.filter(c => set[c.toLowerCase()] === true) : [];
    return open.length === 1 ? open[0] : undefined;
  }
  function scoreTierOf(s) { // null: the anime has no score
    if (!('animeScore' in s)) return undefined;
    const v = typeof s.animeScore === 'string' ? parseFloat(s.animeScore) : s.animeScore;
    if (typeof v !== 'number' || !isFinite(v)) return null;
    return SCORE_TIERS.find(t => v >= scoreFloor(t));
  }
  /** A yes/no song field as AMQ or AnisongDB may send it: true/false, 1/0 or "true"/"false"; else undefined. */
  function asFlag(v) {
    if (typeof v === 'boolean') return v;
    if (v === 1 || v === 0) return v === 1;
    if (typeof v === 'string' && /^(true|false|1|0)$/i.test(v.trim())) return /^(true|1)$/i.test(v.trim());
    return undefined;
  }
  const flagOf = (s, keys) => keys.map(k => asFlag(s[k])).find(v => v !== undefined);
  // the dub and rebroadcast fields' names aren't settled (community scripts read songInfo.dub/rebroadcast, AnisongDB
  // has isDub/isRebroadcast), so any of dub, isDub, is_dub, ... in any letter case is read
  const DUB_KEY = /^(is_?)?dub$/i, REBROADCAST_KEY = /^(is_?)?rebroadcast$/i;
  /** The first readable yes/no field whose name matches `re`, looking through `objs` in order; else undefined. */
  function flagIn(objs, re) {
    for (const o of objs) {
      if (!o || typeof o !== 'object') continue;
      for (const k of Object.keys(o)) { const v = re.test(k) ? asFlag(o[k]) : undefined; if (v !== undefined) return v; }
    }
    return undefined;
  }
  function extractSong(p) {
    const s = (p && p.songInfo) || {};
    const type = TYPES[s.type] || canon(Object.values(TYPES), s.type);
    // the answer results first, then AMQ's song library (a dub or rebroadcast is a property of the anime's song)
    const lib = libraryEntryOf(s), sources = [s, lib, lib && lib.songEntry];
    return {
      type,
      decade: decadeOf(s.vintage),
      year: yearOf(s.vintage),
      season: seasonOf(s.vintage),
      genres: genresOf(s.animeGenre),
      format: formatOf(s.animeType),
      tier: tierOf(s.animeDifficulty),
      category: categoryOf(s, type),
      scoreTier: scoreTierOf(s),
      dub: flagIn(sources, DUB_KEY),
      rebroadcast: flagIn(sources, REBROADCAST_KEY),
    };
  }
  function ownGamePlayerId() {
    if (typeof quiz === 'undefined' || !quiz) return null;
    if (quiz.ownGamePlayerId !== undefined && quiz.ownGamePlayerId !== null) return quiz.ownGamePlayerId;
    const players = Object.values(quiz.players || {});
    const name = typeof selfName !== 'undefined' ? selfName : null;
    const me = players.find(x => x && x.isSelf === true) || (name && players.find(x => x && x._name === name));
    return me ? me.gamePlayerId : null;
  }
  function extractOwn(p) {
    const players = Object.values((p && p.players) || {});
    if (!players.length) return null;
    const nexus = typeof quiz !== 'undefined' && quiz && quiz.gameMode === 'Nexus';
    const id = nexus ? players[0].gamePlayerId : ownGamePlayerId();
    if (id === null || id === undefined) return null; // spectating
    const me = players.find(x => x.gamePlayerId === id);
    if (!me) return null;
    const score = x => (typeof x.score === 'number' ? x.score : 0);
    return {
      correct: me.correct === true,
      // listStatus is set (watching, completed, ...) when the song's anime is on this player's linked list
      onList: !!me.listStatus,
      rank: 1 + players.filter(x => score(x) > score(me)).length, // ties share the better rank
      count: nexus ? 1 : players.length,
      nexus,
    };
  }
  function amqVolume(mute) { // returns false if AMQ's volume controller is unavailable
    if (typeof volumeController === 'undefined' || !volumeController) return false;
    volumeController.muted = mute;
    if (typeof volumeController.adjustVolume === 'function') volumeController.adjustVolume();
    return true;
  }
  const roomSetting = name => (typeof lobby !== 'undefined' && lobby && lobby.settings ? lobby.settings[name] : null);
  /** A guess time setting in seconds: the top of the range when it is random. */
  const guessTimeTop = g => (g.randomOn && Array.isArray(g.randomValue) ? g.randomValue[1] : g.standardValue);
  /** A sample point setting as Start, Middle, End or Random, or null. */
  const samplePointOf = sp => (sp.randomOn ? 'Random' : SAMPLE_VALUES[sp.standardValue] || null);
  /** The room's guess time in seconds, or null if unreadable. */
  function roomGuessTime() {
    const g = roomSetting('guessTime');
    if (!g) return null;
    const t = guessTimeTop(g);
    return typeof t === 'number' && isFinite(t) ? t : null;
  }
  // AMQ's answeringMode, numbered in the room settings' on-screen order (Mix: each player picks for themselves)
  const ANSWERING_MODES = { 1: 'Typing', 2: 'Mix', 3: 'Multiple Choice' };
  const ANSWERING_IDS = { Typing: 1, Mix: 2, 'Multiple Choice': 3 };
  /** The room's answering setting (Typing, Mix or Multiple Choice), or null if unreadable. */
  const roomAnswering = () => ANSWERING_MODES[roomSetting('answeringMode')] || null;
  /** The room's sample point, or null if unreadable. */
  function roomSamplePoint() {
    const sp = roomSetting('samplePoint');
    return sp ? samplePointOf(sp) : null;
  }
  const ANSWER_INPUT = '#qpAnswerInput';
  const ANSWER_INPUT_ID = 'qpAnswerInput';
  const QUIZ_VIDEO = '#qpVideosInner video, #qpVideoContainer video'; // the clip shown once a song is revealed
  const CHAT_INPUT_ID = 'gcInput';
  const AP_COMMAND = /^\/ap(?:\s+([\s\S]*))?$/i;
  const CHOICE_TEXT = '#qpMultipleChoiceContainer .qpMultipleChoiceEntryText'; // the names on the multiple choice options
  const CHOICE = '#qpMultipleChoiceContainer [class*="qpMultipleChoiceEntry"]'; // any part of an option
  /** Calls `onSubmit` when an answer is locked in: Enter in the answer box (also picking a suggestion with Enter) or a
   *  click on a multiple choice option. */
  function hookAnswerInput(onSubmit) {
    if (!document.addEventListener) return;
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' && ev.target && ev.target.id === ANSWER_INPUT_ID) onSubmit();
    }, true);
    document.addEventListener('click', ev => {
      if (ev.target && typeof ev.target.closest === 'function' && ev.target.closest(CHOICE)) onSubmit();
    }, true);
  }
  /** Whether "play next song" gives this player multiple choice options (AMQ sends their names, or null for the
   *  answer box). null when the payload doesn't say. */
  function songHasChoices(p) {
    if (!p || typeof p !== 'object' || !('multipleChoiceNames' in p)) return null;
    const names = p.multipleChoiceNames;
    return Array.isArray(names) ? names.length > 0 : !!names;
  }
  /** Whether AMQ shows the multiple choice options right now (also when taken as a hint mid-song), or null. */
  function choicesShown() {
    const mc = typeof quiz !== 'undefined' && quiz && quiz.answerInput && quiz.answerInput.multipleChoice;
    return mc && typeof mc.displayed === 'boolean' ? mc.displayed : null;
  }
  /** Posts a system message to AMQ's chat, which renders it as HTML. Returns false if the chat is unavailable. */
  function amqChat(html) {
    if (typeof gameChat === 'undefined' || !gameChat || typeof gameChat.systemMessage !== 'function') return false;
    try { gameChat.systemMessage(html); return true; } catch (e) { return false; }
  }
  /** Intercepts "/ap ..." typed into AMQ's chat before AMQ sends it to the room. */
  function hookChatInput(onCommand) {
    if (!document.addEventListener) return;
    let swallow = false;
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' || !ev.target || ev.target.id !== CHAT_INPUT_ID) return;
      const m = AP_COMMAND.exec(ev.target.value || '');
      if (!m) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      ev.target.value = ''; swallow = true;
      onCommand((m[1] || '').trim());
    }, true);
    document.addEventListener('keypress', ev => { if (swallow && ev.key === 'Enter') { ev.preventDefault(); ev.stopImmediatePropagation(); } }, true);
    document.addEventListener('keyup', ev => { if (ev.key === 'Enter') swallow = false; }, true);
  }
  /** Own chat messages that reached the room anyway (the interception above missed), from either chat event. */
  function ownChatCommands(p) {
    const msgs = p && Array.isArray(p.messages) ? p.messages : p ? [p] : [];
    const me = typeof selfName !== 'undefined' ? selfName : null;
    return msgs.filter(x => x && x.sender === me && typeof x.message === 'string')
      .map(x => AP_COMMAND.exec(x.message)).filter(Boolean).map(m => (m[1] || '').trim());
  }

  const FORMAT_KEYS = { TV: 'tv', Movie: 'movie', OVA: 'ova', ONA: 'ona', Special: 'special' };
  /** The settings object holding the on/off setting `key`: AMQ's `modifiers` (where it keeps them), else the top
   *  level, or null. */
  const flagOwner = (s, key) => [s.modifiers, s].find(o => o && typeof o === 'object' && typeof o[key] === 'boolean') || null;
  /** Rewrites a copy of AMQ's room settings to match `want`. Categories left out of `want` are not touched. */
  function lobbySettingsFor(s, want) {
    const done = [], manual = [];
    const songs = s.numberOfSongs || 20;
    if (want.types) {
      const st = s.songType;
      if (st && st.standardValue && typeof st.standardValue.openings === 'boolean') {
        Object.assign(st.standardValue, { openings: want.types.includes('Opening'), endings: want.types.includes('Ending'),
          inserts: want.types.includes('Insert Song') });
        if (st.advancedValue) Object.assign(st.advancedValue, { openings: 0, endings: 0, inserts: 0, random: songs });
        done.push('song types');
      } else manual.push('song types');
    }
    if (want.years) {
      const v = s.vintage;
      if (want.years.length !== 1) manual.push('vintage (your decades are not one range)');
      else if (v && v.standardValue && Array.isArray(v.standardValue.years)) {
        const dflt = typeof hostModal !== 'undefined' && hostModal && hostModal.DEFUALT_SETTINGS; // sic, AMQ's spelling
        const bounds = (dflt && dflt.vintage && dflt.vintage.standardValue && dflt.vintage.standardValue.years) ||
          [1944, new Date().getFullYear()];
        const [from, to] = want.years[0];
        v.standardValue = { years: [from === null ? bounds[0] : from, to === null ? bounds[1] : to], seasons: [0, 3] };
        v.advancedValueList = [];
        done.push('vintage');
      } else manual.push('vintage');
    }
    if (want.formats) {
      const key = Object.keys(s).find(k => s[k] && typeof s[k] === 'object' &&
        Object.values(FORMAT_KEYS).every(f => typeof s[k][f] === 'boolean'));
      if (key) { for (const f of FORMATS) s[key][FORMAT_KEYS[f]] = want.formats.includes(f); done.push('anime type'); }
      else manual.push('anime type');
    }
    if (want.difficulty) {
      const d = s.songDifficulity || s.songDifficulty; // sic, AMQ's spelling
      if (d && Array.isArray(d.advancedValue)) { d.advancedOn = true; d.advancedValue = want.difficulty.slice(); done.push('difficulty'); }
      else manual.push('difficulty');
    }
    if (want.genres) {
      const names = typeof idTranslator !== 'undefined' && idTranslator && idTranslator.genreNames;
      if (names && Array.isArray(s.genre)) {
        const ids = Object.entries(names).map(([id, n]) => [String(id), canon(GENRES, n)]).filter(([, g]) => g && want.genres.includes(g));
        s.genre = ids.map(([id]) => ({ id, state: 3 })); // 3 = optional: a song needs at least one of them
        done.push('genres');
        if (ids.length < want.genres.length) manual.push('some genres AMQ does not list');
      } else manual.push('genres');
    }
    if (want.guessTime) {
      const g = s.guessTime;
      if (g && typeof g.standardValue === 'number') {
        g.randomOn = false; g.standardValue = want.guessTime; // the full allowed time, so new Progressive Guess Times show up
        done.push('guess time');
      } else manual.push('guess time');
    }
    if (want.samples) {
      const sp = s.samplePoint;
      if (sp && typeof sp.standardValue === 'number') {
        const now = samplePointOf(sp);
        if (want.samples.length === 1 && want.samples[0] === 'Random') sp.randomOn = true;
        else if (want.samples.length === 1) { sp.randomOn = false; sp.standardValue = SAMPLE_POINTS.indexOf(want.samples[0]) + 1; }
        else if (!want.samples.includes(now)) { sp.randomOn = false; sp.standardValue = 1; } // Start is always open
        done.push('sample point');
      } else manual.push('sample point');
    }
    if (want.categories) {
      // one set per song type: { standard, instrumental, chanting, character } in each of these
      const sets = ['openingCategories', 'endingCategories', 'insertCategories'].map(k => s[k])
        .filter(set => set && typeof set === 'object' && CATEGORIES.every(c => typeof set[c.toLowerCase()] === 'boolean'));
      if (sets.length === 3) {
        for (const set of sets) for (const c of CATEGORIES) set[c.toLowerCase()] = want.categories.includes(c);
        done.push('song categories');
      } else manual.push('song categories');
    }
    if (want.score) {
      const a = s.animeScore;
      if (a && Array.isArray(a.standardValue) && a.standardValue.length === 2) {
        a.standardValue = [Math.max(2, want.score[0]), want.score[1]]; // the lobby slider runs from 2 to 10
        a.advancedOn = false;
        done.push('anime score');
      } else manual.push('anime score');
    }
    for (const [k, key, label] of [['dub', 'dubSongs', 'dub songs'], ['rebroadcast', 'rebroadcastSongs', 'rebroadcast songs']]) {
      if (want[k] === undefined) continue;
      const owner = flagOwner(s, key);
      if (owner) { owner[key] = want[k]; done.push(label); } else manual.push(label);
    }
    if (want.answering) {
      if (typeof s.answeringMode === 'number') { s.answeringMode = ANSWERING_IDS[want.answering]; done.push('answering'); }
      else manual.push(`answering (${want.answering})`);
    }
    if (want.watchedOnly) {
      const sel = s.songSelection;
      if (sel && sel.advancedValue) {
        sel.standardValue = 3; sel.advancedValue = { random: 0, unwatched: 0, watched: songs };
        done.push('song selection');
      } else manual.push('song selection');
    }
    return { done, manual };
  }
  /** Sends the changed room settings. Returns { error } or { done, manual, changed }. */
  function amqApplyLobby(want) {
    if (typeof lobby === 'undefined' || !lobby || !lobby.inLobby) return { error: 'Join a lobby first.' };
    if (!lobby.isHost) return { error: 'Only the room host can change the settings.' };
    if (typeof hostModal === 'undefined' || !hostModal || typeof hostModal.getSettings !== 'function' ||
        typeof hostModal.changeSettings !== 'function' || typeof lobby.changeGameSettings !== 'function') {
      return { error: "Can't reach AMQ's room settings. Set them by hand." };
    }
    const s = JSON.parse(JSON.stringify(hostModal.getSettings(true)));
    const result = lobbySettingsFor(s, want);
    const current = lobby.settings || {};
    const diff = Object.fromEntries(Object.entries(s).filter(([k, v]) => JSON.stringify(current[k]) !== JSON.stringify(v)));
    if (Object.keys(diff).length) {
      hostModal.changeSettings(diff);
      setTimeout(() => lobby.changeGameSettings(), 1);
    }
    return { ...result, changed: Object.keys(diff).length > 0 };
  }

  // ---------- unlocks / eligibility ----------
  const gated = c => !!(S.data && S.data.gated.includes(c));
  function rebuildUnlocks() {
    const u = { types: new Set(), decades: new Set(), genres: new Set(), formats: new Set(), lens: 0, clocks: 0,
      samples: new Set(['Start']), categories: new Set(['Standard']), scoreLens: 0, dub: false, rebroadcast: false,
      seasons: new Set(), counts: {} };
    let fragments = 0, r;
    for (const name of S.received) {
      u.counts[name] = (u.counts[name] || 0) + 1;
      if ((r = /^(Opening|Ending|Insert Song) Pass$/.exec(name))) u.types.add(r[1]);
      else if ((r = /^Decade Pass: (.+)$/.exec(name))) u.decades.add(r[1]);
      else if ((r = /^Genre Key: (.+)$/.exec(name))) u.genres.add(r[1]);
      else if ((r = /^Format Pass: (.+)$/.exec(name))) u.formats.add(r[1]);
      else if (name === 'Progressive Rarity Lens') u.lens++;
      else if (name === 'Progressive Guess Time') u.clocks++;
      else if ((r = /^Sample Pass: (.+)$/.exec(name))) u.samples.add(r[1]);
      else if ((r = /^Song Category: (.+)$/.exec(name))) u.categories.add(r[1]);
      else if ((r = /^Season Pass: (.+)$/.exec(name))) u.seasons.add(r[1]);
      else if (name === 'Progressive Score Lens') u.scoreLens++;
      else if (name === 'Dub Pass') u.dub = true;
      else if (name === 'Rebroadcast Pass') u.rebroadcast = true;
      else if (name === 'Mixtape Fragment') fragments++;
    }
    S.unlocks = u; S.fragments = fragments;
  }
  /** Index of the hardest open tier: the free tiers plus one per lens, or every tier when the category is open. */
  const topTier = (cat, tiers, free, lenses) => (gated(cat) ? Math.min(tiers.length - 1, free - 1 + lenses) : tiers.length - 1);
  const maxTier = () => topTier('Rarity', TIERS, freeTiers(), S.unlocks.lens);
  const maxScoreTier = () => topTier('Anime Score', SCORE_TIERS, freeScoreTiers(), S.unlocks.scoreLens);
  const genreCounts = g => !gated('Genres') || S.unlocks.genres.has(g);
  /** Longest room guess time that counts, in seconds. */
  function allowedGuessTime() {
    const gt = (S.data && S.data.guess_time) || { start: 10, step: 5 };
    return Math.min(GUESS_TIME_MAX, gt.start + gt.step * S.unlocks.clocks);
  }
  const songSource = () => (S.data && S.data.song_source) || 'any';
  const answerMode = () => (S.data && S.data.answer_mode) || 'any';
  /** Returns null when the song counts, otherwise a short reason. */
  function ineligibleReason(song, own, room = {}) {
    const U = S.unlocks;
    if (gated('Guess Time') && room.guessTime !== null && room.guessTime !== undefined && room.guessTime > allowedGuessTime()) {
      return `guess time ${room.guessTime}s, ${allowedGuessTime()}s allowed`;
    }
    if (gated('Sample Point') && room.samplePoint && !U.samples.has(room.samplePoint)) {
      return `${room.samplePoint} sample point locked`;
    }
    if (songSource() === 'own_list' && !own.onList) return 'not on your list';
    // unknown (null) never blocks a song, like the unreadable song fields below
    if (answerMode() === 'typing' && own.multipleChoice === true) return 'multiple choice not counted';
    if (answerMode() === 'multiple_choice' && own.multipleChoice === false) return 'typed answers not counted';
    if (gated('Song Types') && !U.types.has(song.type)) return song.type ? `${song.type} locked` : 'unknown song type';
    if (gated('Decades') && !U.decades.has(song.decade)) return song.decade ? `${song.decade} locked` : 'unknown year';
    if (gated('Seasons') && !U.seasons.has(song.season)) return song.season ? `${song.season} locked` : 'unknown season';
    if (gated('Formats') && !U.formats.has(song.format)) return song.format ? `${song.format} locked` : 'unknown format';
    if (gated('Rarity') && !(song.tier && TIERS.indexOf(song.tier) <= maxTier())) return song.tier ? `${song.tier} songs locked` : 'unrated difficulty';
    if (gated('Genres') && !song.genres.some(g => U.genres.has(g))) return song.genres.length ? 'no unlocked genre' : 'no genre data';
    // unreadable (undefined) values never block a song; see extractSong
    if (gated('Song Category') && song.category && !U.categories.has(song.category)) return `${song.category} songs locked`;
    if (gated('Anime Score') && song.scoreTier !== undefined && !(song.scoreTier && SCORE_TIERS.indexOf(song.scoreTier) <= maxScoreTier())) {
      return song.scoreTier ? `${song.scoreTier} anime locked` : 'unscored anime';
    }
    if (gated('Dub & Rebroadcast') && song.dub && !U.dub) return 'dub songs locked';
    if (gated('Dub & Rebroadcast') && song.rebroadcast && !U.rebroadcast) return 'rebroadcasts locked';
    return null;
  }

  // ---------- Archipelago connection ----------
  const send = msgs => { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msgs)); };
  // Archipelago's text colors (players, items by class, locations, ...), readable on AMQ's dark chat
  const AP_COLORS = { red: '#ff6b6b', green: '#00ff7f', yellow: '#fafad2', blue: '#6495ed', magenta: '#ee00ee',
    cyan: '#00eeee', slateblue: '#8fa6f0', plum: '#af99ef', salmon: '#fa8072', orange: '#ffa64d', white: '#ffffff' };
  // what the client's own messages are about
  const TONES = { trap: 'salmon', boost: 'slateblue', good: 'green', warn: 'orange', death: 'red' };
  /** Escaped text, in an Archipelago color when one is named. */
  const paint = (text, color) => (AP_COLORS[color] ? `<span style="color:${AP_COLORS[color]}">${esc(text)}</span>` : esc(text));
  /** Logs a line for the panel, as text and (colored) HTML. */
  function say(text, html = esc(text)) {
    S.log.push(text); S.logHtml.push(html);
    if (S.log.length > 80) { S.log.shift(); S.logHtml.shift(); }
    render();
  }
  const AP_TAG = `<span style="color:${AP_COLORS.plum};font-weight:bold">[AP]</span> `;
  /** Posts escaped HTML to AMQ's chat behind a colored [AP] tag. */
  const chatPost = html => amqChat(AP_TAG + html);
  /** Logs and, unless the AMQ chat bridge is off, also posts to AMQ's chat, colored by `tone` (see TONES). */
  function notify(text, tone) {
    const html = paint(text, TONES[tone]);
    say(text, html);
    if (S.chatMode !== 'off') chatPost(html);
  }
  const NOT_CONNECTED = 'Connect to Archipelago first.';
  const storeKey = k => `${k}_${S.seed}_${S.team}_${S.slot}`;
  const dsKey = () => `AMQ_${S.team}_${S.slot}`;

  function connect(url, slotName, password) {
    disconnect();
    S.manualClose = false; S.retries = 0;
    S.conn = { url: url.trim(), slot: slotName.trim() }; S.password = password || '';
    save('conn', S.conn);
    const u = S.conn.url;
    open(/^wss?:\/\//.test(u) ? [u] : ['wss://' + u, 'ws://' + u]);
  }
  /** Tries each address in turn until one opens; reconnects go straight to the one that worked. */
  function open(targets, i = 0) {
    const target = targets[i];
    let opened = false, ws;
    try { ws = S.ws = new WebSocket(target); } catch (e) { return cantOpen(targets, i, e); }
    ws.onopen = () => { opened = true; S.retries = 0; S.connError = ''; say(`Connected to ${target}.`); };
    ws.onmessage = ev => { let msgs; try { msgs = JSON.parse(ev.data); } catch (e) { return; } msgs.forEach(handle); };
    ws.onclose = () => {
      if (S.ws !== ws) return;
      const was = S.connected;
      S.connected = false;
      if (!opened && i + 1 < targets.length) return open(targets, i + 1);
      if (S.manualClose) { S.ready = false; S.offline = false; render(); return; }
      // keep counting while the connection is down; checks wait in the pending queue until the next login
      S.offline = S.ready && !!S.data;
      if (!S.offline) S.ready = false;
      if (was || opened) say(S.offline ? 'Connection lost. Still counting; checks are sent once you are back.' : 'Connection lost.');
      scheduleRetry(opened ? [target] : targets);
    };
    render(); // shows "Connecting…"
  }
  /** The browser would not even create the socket, so retrying can't help. */
  function cantOpen(targets, i, e) {
    const target = targets[i];
    S.ws = null; S.connected = false; S.ready = false; S.offline = false;
    if (e && e.name === 'SecurityError') {
      // an https page like AMQ may open ws:// only to this computer; anything else needs wss:// or a browser setting
      const firefox = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
      const allow = firefox ? 'open about:config and set network.websocket.allowInsecureFromHTTPS to true'
        : 'click the icon left of the address bar, then Site settings, and set Insecure content to Allow';
      S.connError = (i ? `${targets[0]} did not connect, and your` : 'Your') + ` browser blocked ${target}: AMQ is an ` +
        'https page, which may only use unencrypted ws:// with a server on this computer. ' +
        (i ? 'If the server is up but has no wss://, allow' : 'Connect with wss:// if the server has it, or allow') +
        ` ws:// for AMQ: ${allow}, then reload AMQ.`;
    } else {
      S.connError = `Can't connect to ${target}: ${(e && e.message) || e}`;
    }
    say(S.connError);
  }
  function scheduleRetry(targets) {
    if (S.retries >= 8) { say('Giving up reconnecting. Press Connect to try again.'); return; }
    const delay = Math.min(30, 2 ** ++S.retries);
    say(`Reconnecting in ${delay}s...`);
    S.retryTimer = setTimeout(() => open(targets), delay * 1000);
  }
  function disconnect() {
    S.manualClose = true;
    clearTimeout(S.retryTimer);
    if (S.ws) { try { S.ws.close(); } catch (e) { /* already closed */ } }
    S.ws = null; S.connected = false; S.ready = false; S.offline = false; S.connError = '';
  }

  const flip = o => Object.fromEntries(Object.entries(o || {}).map(([n, i]) => [i, n]));
  function handle(m) {
    switch (m.cmd) {
      case 'RoomInfo':
        S.seed = m.seed_name || '';
        send([{ cmd: 'GetDataPackage', games: [...new Set([GAME, ...(m.games || [])])] }]);
        break;
      case 'DataPackage':
        for (const [game, pkg] of Object.entries(m.data.games || {})) {
          S.games[game] = { items: flip(pkg.item_name_to_id), locations: flip(pkg.location_name_to_id) };
        }
        if (!S.connected) {
          send([{ cmd: 'Connect', password: S.password, game: GAME, name: S.conn.slot, uuid: uuid(),
            version: { major: 0, minor: 6, build: 0, class: 'Version' }, items_handling: 7, tags: [], slot_data: true }]);
        }
        break;
      case 'ConnectionRefused':
        S.manualClose = true;
        say('Connection refused: ' + (m.errors || ['unknown']).join(', '));
        break;
      case 'Connected': {
        // after a reconnect to the same slot (dropped or not), the game in progress carries on
        const resume = S.team === m.team && S.slot === m.slot && S.lastSeed === S.seed;
        S.connected = true; S.ready = false; S.offline = false; S.goalSent = false; S.lastSeed = S.seed;
        S.team = m.team; S.slot = m.slot; S.slotName = S.conn.slot; S.data = m.slot_data || {};
        S.data.gated = S.data.gated || [];
        S.data.checks = S.data.checks || [];
        S.players = {};
        (m.players || []).forEach(p => { if (p.team === m.team) S.players[p.slot] = p.alias || p.name; });
        S.slotInfo = m.slot_info || {};
        S.checked = new Set(m.checked_locations || []);
        S.received = []; S.queued = []; S.scouts = {};
        rebuildUnlocks();
        // after a page reload, so does the saved one, unless AMQ has started a new game since
        if (!resume) S.game = S.quizSeen ? freshGame() : restoreGame(load(storeKey('game'), null));
        if ((S.data.client_version || 0) > CLIENT_VERSION) say('This seed expects a newer userscript. Please update.');
        const tags = [S.data.death_link && 'DeathLink', S.data.trap_link && 'TrapLink', S.data.ring_link && 'RingLink']
          .filter(Boolean);
        if (tags.length) send([{ cmd: 'ConnectUpdate', tags }]);
        send([{ cmd: 'Get', keys: [dsKey()] }]);
        // what each open check holds; create_as_hint 0 so nothing is announced or spent
        const unchecked = S.data.checks.map(c => c.id).filter(id => !S.checked.has(id));
        if (unchecked.length) send([{ cmd: 'LocationScouts', locations: unchecked, create_as_hint: 0 }]);
        say(`Logged in as ${S.slotName}.`);
        break;
      }
      case 'Retrieved': {
        if (!m.keys || !(dsKey() in m.keys) || S.ready) break;
        const remote = m.keys[dsKey()];
        const local = load(storeKey('prog'), null);
        // the save with more songs played wins (local after playing offline); on a tie the server's copy
        const pick = [remote, local].filter(x => x && typeof x === 'object' && x.v === 1)
          .sort((a, b) => (b.answered || 0) - (a.answered || 0))[0];
        restoreProg(pick || {});
        S.ready = true;
        S.queued.splice(0).forEach(onItems);
        if (needsLibrary()) loadLibrary();
        applyTraps();
        flushPending();
        evaluate();
        break;
      }
      case 'ReceivedItems':
        if (S.ready) onItems(m); else S.queued.push(m);
        break;
      case 'LocationInfo':
        (m.locations || []).forEach(it => { S.scouts[it.location] = it; });
        useLinerNotes(); // notes received before the scouts arrived
        break;
      case 'RoomUpdate':
        (m.checked_locations || []).forEach(l => S.checked.add(l));
        if ((m.checked_locations || []).length) evaluate(); // a collect can finish a check-based goal
        break;
      case 'PrintJSON': {
        const parts = printParts(m.data || []);
        const html = parts.map(([t, color]) => paint(t, color)).join('');
        say(parts.map(([t]) => t).join(''), html);
        if (chatWants(m)) chatPost(html);
        break;
      }
      case 'Bounced':
        if ((m.tags || []).includes('DeathLink')) onDeath(m.data || {});
        if ((m.tags || []).includes('TrapLink')) onTrapLink(m.data || {});
        if ((m.tags || []).includes('RingLink')) onRingLink(m.data || {});
        break;
    }
    render();
  }

  // ---------- offline queue ----------
  /** Progress from a save (server, browser or export), with fields added since it was written at their defaults. */
  function restoreProg(saved) {
    S.prog = Object.assign(freshProgress(), saved);
    S.prog.traps = Object.assign(freshProgress().traps, saved.traps || {});
  }
  const allPending = () => [...new Set([...load(storeKey('pending'), []), ...S.pending])];
  /** Sends the checks found while the connection was down. */
  function flushPending() {
    const ids = new Set(S.data.checks.map(c => c.id));
    const pending = allPending().filter(id => ids.has(id) && !S.checked.has(id));
    S.pending = []; save(storeKey('pending'), []);
    if (!pending.length) return;
    pending.forEach(id => S.checked.add(id));
    send([{ cmd: 'LocationChecks', locations: pending }]);
    say(`Sent ${pending.length} check${pending.length > 1 ? 's' : ''} found while offline.`);
  }
  /** Progress and unsent checks as text, to carry to another browser when the server can't be reached. */
  function exportState() {
    return JSON.stringify({ amqap: 1, seed: S.seed, team: S.team, slot: S.slot, prog: S.prog, pending: allPending() });
  }
  function importState(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { d = null; }
    if (!d || d.amqap !== 1 || !d.prog || typeof d.prog !== 'object') return 'That is not an export from this client.';
    if (!S.data) return 'Connect to the slot first.';
    if (d.seed !== S.seed || d.team !== S.team || d.slot !== S.slot) return 'That export is for a different seed or slot.';
    const newer = (d.prog.answered || 0) > (S.prog.answered || 0);
    if (newer) restoreProg(d.prog);
    S.pending = [...new Set([...allPending(), ...(Array.isArray(d.pending) ? d.pending : [])])];
    save(storeKey('pending'), S.pending);
    if (S.connected && S.ready) { flushPending(); saveProg(); evaluate(); } else save(storeKey('prog'), S.prog);
    applyTraps();
    return newer ? 'Imported progress and unsent checks.' : 'Imported unsent checks; this browser has already played more songs.';
  }

  const playerName = slot => S.players[slot] || `Player ${slot}`;
  const gameOf = slot => (S.slotInfo[slot] && S.slotInfo[slot].game) || GAME;
  const itemColor = flags => (flags & 1 ? 'plum' : flags & 2 ? 'slateblue' : flags & 4 ? 'salmon' : 'cyan');
  const HINT_COLORS = { 10: 'slateblue', 20: 'salmon', 30: 'plum', 40: 'green' }; // no priority, avoid, priority, found
  /** A PrintJSON message as [text, color] pieces: you in magenta, other players yellow, items by class, places green. */
  function printParts(parts) {
    const lookup = (kind, id, slot) => ((S.games[gameOf(slot)] || {})[kind] || {})[id] || `#${id}`;
    return parts.map(p => {
      switch (p.type) {
        case 'player_id': return [playerName(+p.text), +p.text === S.slot ? 'magenta' : 'yellow'];
        case 'player_name': return [p.text || '', 'yellow'];
        case 'item_id': return [lookup('items', p.text, p.player), itemColor(p.flags)];
        case 'item_name': return [p.text || '', itemColor(p.flags)];
        case 'location_id': return [lookup('locations', p.text, p.player), 'green'];
        case 'location_name': return [p.text || '', 'green'];
        case 'entrance_name': return [p.text || '', 'blue'];
        case 'hint_status': return [p.text || '', HINT_COLORS[p.hint_status]];
        case 'color': return [p.text || '', p.color];
        default: return [p.text || '', null];
      }
    });
  }

  // ---------- AMQ chat bridge ----------
  const CHAT_ALWAYS = ['Chat', 'ServerChat', 'CommandResult', 'AdminCommandResult', 'Countdown'];
  const CHAT_MINE = ['ItemSend', 'ItemCheat', 'Hint', 'Goal', 'Release', 'Collect'];
  /** off: nothing; mine: chat, command replies and items or hints involving this slot; all: everything. */
  function chatWants(m) {
    if (S.chatMode === 'off') return false;
    if (S.chatMode === 'all' || !m.type || CHAT_ALWAYS.includes(m.type)) return true;
    const mine = m.receiving === S.slot || (m.item && m.item.player === S.slot) || m.slot === S.slot;
    return mine && CHAT_MINE.includes(m.type);
  }
  function reply(text) { say(text); chatPost(esc(text)); }
  /** "/ap ..." from AMQ's chat: local commands, everything else goes to the Archipelago room (so !hint etc. work). */
  function apCommand(text) {
    if (!text || /^help$/i.test(text)) {
      reply('/ap <message> talks to the multiworld. Server commands work too: /ap !hint <item>, /ap !remaining. ' +
        '/ap lobby applies your unlocks to the room settings, /ap next suggests what to play, /ap lobby next ' +
        'focuses the room on that, /ap missing lists the unlocks you have not found.');
    } else if (/^lobby$/i.test(text)) {
      applyLobby(reply);
    } else if (/^lobby\s+next$/i.test(text)) {
      applyFocus(reply);
    } else if (/^next$/i.test(text)) {
      if (!S.ready) return reply(NOT_CONNECTED);
      const next = nextUp(3);
      reply(next.length ? 'Closest checks: ' + next.map(c => { const [a, b] = progressOf(c, false); return `${c.name} (${a}/${b})`; }).join('; ') +
        '. /ap lobby next focuses the room on the first.' : 'No open check can be focused with the room settings right now.');
    } else if (/^missing$/i.test(text)) {
      if (!S.ready) return reply(NOT_CONNECTED);
      const missing = missingUnlocks();
      reply(missing.length ? `Not found yet: ${missing.join(', ')}. Hint one with /ap !hint <item> or the panel.` : 'You have every unlock.');
    } else if (!S.connected) {
      reply('Not connected. Open the AP panel to connect.');
    } else {
      send([{ cmd: 'Say', text }]);
    }
  }

  function onItems(m) {
    if (m.index === 0) S.received = [];
    else if (m.index !== S.received.length) { send([{ cmd: 'Sync' }]); return; }
    const names = S.games[GAME] ? S.games[GAME].items : {};
    m.items.forEach(it => S.received.push(names[it.item] || `#${it.item}`));
    rebuildUnlocks();
    for (let i = S.prog.processed; i < S.received.length; i++) applyOneShot(S.received[i]);
    S.prog.processed = Math.max(S.prog.processed, S.received.length);
    useLinerNotes();
    saveProg();
    evaluate();
  }

  /** Applies one of this world's traps and returns what happened, or null if `name` is not a trap here. */
  function trapEffect(name) {
    const d = (S.data && S.data.trap_duration) || 3;
    if (name in TIMED_TRAPS) { S.prog.traps[TIMED_TRAPS[name]] += d; return `${name}! Lasts ${d} songs.`; }
    if (name === 'Streak Wipe Trap') { S.game.streak = 0; return 'Streak Wipe Trap! Your streak is gone.'; }
    if (name === 'Tax Collector Trap') { S.prog.total = Math.max(0, S.prog.total - 5); return 'Tax Collector Trap! -5 milestone progress.'; }
    return null;
  }
  /** Sends a Death Link, Trap Link or Ring Link message to every game with that tag. */
  const bounce = (tag, data) => send([{ cmd: 'Bounce', tags: [tag], data: { time: Date.now() / 1000, ...data } }]);
  function applyOneShot(name) {
    const trap = trapEffect(name);
    if (trap) {
      notify(trap, 'trap');
      if (S.data.trap_link) bounce('TrapLink', { source: S.slotName, trap_name: name });
    }
    else if (name === 'Encore Ticket') { S.prog.encore++; notify('Encore Ticket: your next counted answer is worth 2.', 'boost'); }
    else if (name === 'Streak Shield') { S.prog.shield++; notify('Streak Shield ready.', 'boost'); }
    else if (name === 'Mulligan') { S.prog.mulligan++; notify('Mulligan: your next eligible miss is forgiven as if the song never played.', 'boost'); }
    else if (name === 'Spotlight') { S.prog.spotlight++; notify('Spotlight: your next counted answer counts twice toward its category checks.', 'boost'); }
    else if (name === 'Liner Notes') { S.prog.linerNotes++; notify('Liner Notes: a free hint for one of your open checks.', 'boost'); }
    else if (name === 'Hype Cheer') {
      S.prog.total += 2;
      shortenTraps();
      notify('Hype Cheer! +2 milestone progress, and active traps end a song sooner.', 'boost');
    }
    applyTraps();
  }

  // ---------- Liner Notes ----------
  // which scouted open checks a Liner Notes hints, best first: another player's progression item, your own, then
  // another player's useful item
  const NOTE_PICKS = [it => it.player !== S.slot && it.flags & 1, it => it.flags & 1, it => it.player !== S.slot && it.flags & 2];
  /** Spends banked Liner Notes on free hints for open checks. A note with nothing worth hinting yet stays banked. */
  function useLinerNotes() {
    const P = S.prog;
    if (!P.linerNotes || !S.connected || !S.ready) return;
    const open = S.data.checks.map(c => S.scouts[c.id]).filter(it => it && !S.checked.has(it.location) && !P.noted.includes(it.location));
    const picked = [];
    while (P.linerNotes > 0) {
      const pool = NOTE_PICKS.map(fits => open.filter(it => fits(it) && !picked.includes(it))).find(l => l.length);
      if (!pool) break;
      picked.push(pool[Math.floor(Math.random() * pool.length)]);
      P.linerNotes--;
    }
    if (!picked.length) return;
    P.noted.push(...picked.map(it => it.location));
    send([{ cmd: 'CreateHints', locations: picked.map(it => it.location) }]);
    const names = ((S.games[GAME] || {}).locations) || {};
    picked.forEach(it => say(`Liner Notes: hinted ${names[it.location] || `#${it.location}`} for ${it.player === S.slot ? 'you' : playerName(it.player)}.`));
    saveProg();
  }

  // ---------- TrapLink ----------
  // Other games' trap names, matched by keyword to the closest trap here. Unknown kinds are ignored.
  const LINKED_TRAPS = [
    [/mute|silen|deaf|quiet|sound|audio|music/i, 'Mute Trap'],
    [/revers|confus|invert|mirror|backward|flip|scramble/i, 'Reverse Typing Trap'],
    [/blind|dark|blur|pixel|fog|black|night/i, 'Blind Trap'],
    [/tiny|small|shrink|zoom|fuzz|text|font/i, 'Tiny Text Trap'],
    [/tax|money|coin|rupee|cash|gold|bank|debt/i, 'Tax Collector Trap'],
    [/reset|wipe|amnesia|forget|stun|freeze|slow|paraly/i, 'Streak Wipe Trap'],
  ];
  function linkedTrap(name) {
    if (typeof name !== 'string') return null;
    if (TRAPS.includes(name)) return name;
    const hit = LINKED_TRAPS.find(([re]) => re.test(name));
    return hit ? hit[1] : null;
  }
  function onTrapLink(d) {
    if (!S.data || !S.data.trap_link || !S.ready || d.source === S.slotName) return;
    const mine = linkedTrap(d.trap_name);
    if (!mine) { say(`TrapLink: ${d.trap_name} from ${d.source || 'someone'} has no match here.`); return; }
    const text = trapEffect(mine);
    applyTraps(); saveProg();
    notify(`TrapLink from ${d.source || 'someone'} (${d.trap_name}): ${text}`, 'trap');
  }

  // ---------- RingLink ----------
  /** Rings in (other games) become milestone progress at ring_link_rate rings per point; lost rings take it away. */
  function onRingLink(d) {
    if (!S.data || !S.data.ring_link || !S.ready || d.source === S.ringSource) return;
    const amount = Math.trunc(Number(d.amount) || 0);
    if (!amount) return;
    const rate = S.data.ring_link_rate || 10;
    S.prog.ringBank += amount;
    const whole = Math.trunc(S.prog.ringBank / rate);
    if (whole) {
      S.prog.ringBank -= whole * rate;
      S.prog.total = Math.max(0, S.prog.total + whole);
      say(`Ring Link: ${whole > 0 ? '+' : ''}${whole} milestone progress.`);
    }
    saveProg();
    evaluate();
  }
  function sendRings(amount) {
    if (!S.data.ring_link || !S.connected) return;
    bounce('RingLink', { source: S.ringSource, amount });
  }

  /** The game in progress as JSON (its sets as lists). */
  const gameSnapshot = () => Object.fromEntries(Object.entries(S.game).map(([k, v]) => [k, v instanceof Set ? [...v] : v]));
  /** A saved game in progress, or a fresh game if there is none. */
  function restoreGame(saved) {
    const g = freshGame();
    if (!saved || typeof saved !== 'object') return g;
    for (const [k, v] of Object.entries(saved)) {
      if (k in g) g[k] = g[k] instanceof Set ? new Set(Array.isArray(v) ? v : []) : v;
    }
    return g;
  }
  /** Saves progress (in the browser and on the server) and the game in progress (in the browser, for a reload). */
  function saveProg() {
    if (!S.ready) return;
    save(storeKey('prog'), S.prog);
    save(storeKey('game'), gameSnapshot());
    send([{ cmd: 'Set', key: dsKey(), default: {}, want_reply: false, operations: [{ operation: 'replace', value: S.prog }] }]);
  }

  // ---------- DeathLink ----------
  const deathTrigger = () => (S.data && S.data.death_link_trigger) || 'miss_streak';
  /** A death is due; amnesty forgives the first death_link_amnesty of them, then one is sent and it starts over. */
  function dueDeath(cause) {
    const amnesty = S.data.death_link_amnesty || 0;
    if (S.prog.deathCharges < amnesty) {
      S.prog.deathCharges++;
      notify(`Death Link amnesty: ${cause} Forgiven (${amnesty - S.prog.deathCharges} left before one is sent).`, 'warn');
      return;
    }
    S.prog.deathCharges = 0;
    sendDeath(cause);
  }
  function sendDeath(cause) {
    bounce('DeathLink', { source: S.slotName, cause });
    say('Death Link sent: ' + cause);
  }
  function onDeath(d) {
    if (!S.data || !S.data.death_link || d.source === S.slotName) return;
    S.game.streak = 0;
    S.prog.traps.mute += 1;
    applyTraps(); saveProg();
    notify(`Death Link from ${d.source || 'someone'}${d.cause ? `: ${d.cause}` : ''} Streak wiped, next song muted.`, 'death');
  }

  // ---------- traps (cosmetic only: CSS and the volume toggle) ----------
  let trapMuted = false;
  function applyTraps() {
    const T = S.prog.traps;
    let st = document.getElementById('amq-ap-trap-css');
    if (!st) { st = document.createElement('style'); st.id = 'amq-ap-trap-css'; (document.head || document.body).appendChild(st); }
    st.textContent = [
      T.reverse > 0 ? `${ANSWER_INPUT}{direction:rtl!important;unicode-bidi:bidi-override!important}` +
        `${CHOICE_TEXT}{direction:rtl!important;unicode-bidi:bidi-override!important}` : '',
      T.tiny > 0 ? `${ANSWER_INPUT}{font-size:5px!important}${CHOICE_TEXT}{font-size:5px!important}` : '',
      T.blind > 0 ? `${QUIZ_VIDEO}{visibility:hidden!important}` : '',
    ].join('\n');
    if (T.mute > 0 || trapMuted) {
      trapMuted = T.mute > 0;
      if (!amqVolume(trapMuted)) document.querySelectorAll('video,audio').forEach(el => { el.muted = trapMuted; });
    }
  }
  /** Every active timed trap lasts one song less. */
  function shortenTraps() {
    for (const k of Object.keys(S.prog.traps)) if (S.prog.traps[k] > 0) S.prog.traps[k]--;
  }

  // ---------- quiz events ----------
  const bump = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };
  const quickLimits = () => [...new Set(S.data.checks.filter(c => c.kind === 'quick').map(c => c.secs))];
  /** Seconds from the song starting to the last answer locked in with Enter, or null. */
  function answerSeconds() {
    const t = S.songStart && S.lastSubmit >= S.songStart ? (S.lastSubmit - S.songStart) / 1000 : null;
    S.lastSubmit = 0;
    return t;
  }
  const warnOnce = (key, text) => { if (!S.warned.has(key)) { S.warned.add(key); say(text); } };
  /** Says once when a locked category's room setting or song field can't be read (songs then count anyway). */
  function warnUnreadable(song, own, room) {
    if (answerMode() !== 'any' && own.multipleChoice === null) {
      warnOnce('answer', "Can't tell whether you had multiple choice, so songs count either way.");
    }
    if (gated('Guess Time') && room.guessTime === null) {
      warnOnce('guess', "Can't read the room's guess time, so songs count regardless. Keep it within your allowed time.");
    }
    if (gated('Sample Point') && room.samplePoint === null) {
      warnOnce('sample', "Can't read the room's sample point, so songs count regardless and sample point checks can't progress.");
    }
    if (gated('Song Category') && song.category === undefined && libraryState() === 'missing') {
      warnOnce('category', "Can't read song categories: AMQ's song library didn't load. Songs count regardless, and song " +
        'category checks only progress in a room that allows one category per song type.');
    }
    if (gated('Anime Score') && song.scoreTier === undefined) {
      warnOnce('score', "Can't read the anime score, so songs count regardless and anime score checks can't progress.");
    }
    if (gated('Dub & Rebroadcast') && (song.dub === undefined || song.rebroadcast === undefined)) {
      warnOnce('dub', "Can't tell dubs and rebroadcasts apart, so songs count regardless and their checks can't progress.");
    }
  }
  /** Counts an eligible correct answer toward every check it feeds. Returns the result line's status. */
  function countCorrect(song, own, room, secs) {
    const g = S.game, P = S.prog;
    g.eligibleCorrect++; g.streak++; g.best = Math.max(g.best, g.streak); g.missRun = 0; g.dry = 0;
    if (g.afterMiss) { P.bounce++; g.afterMiss = false; }
    if (g.armed) g.comebackBest = Math.max(g.comebackBest, g.streak);
    const weight = P.encore > 0 ? 2 : 1;
    if (weight === 2) P.encore--;
    P.total += weight;
    // Spotlight doubles the per-category counts, Encore the milestones
    const spot = P.spotlight > 0 ? 2 : 1;
    if (spot === 2) P.spotlight--;
    const tally = (bucket, key) => { if (key !== undefined && key !== null) bump(bucket, key, spot); };
    tally(P.type, song.type); tally(P.decade, song.decade); tally(P.format, song.format); tally(P.rarity, song.tier);
    tally(P.sample, room.samplePoint); tally(P.season, song.season); tally(P.category, song.category);
    tally(P.score, song.scoreTier);
    if (song.dub) tally(P.dub, 'Dub');
    if (song.rebroadcast) tally(P.dub, 'Rebroadcast');
    song.genres.filter(genreCounts).forEach(x => { bump(P.genre, x, spot); g.genres.add(x); });
    g.types.add(song.type); g.decades.add(song.decade);
    if (song.season) g.seasons.add(song.season);
    if (song.year) bump(P.years, song.year);
    if (secs !== null) quickLimits().forEach(limit => { if (secs <= limit) bump(P.quick, limit); });
    if (own.nexus) P.nexus++;
    if (own.onList) { P.listOn++; g.listOn++; } else { P.listOff++; g.listOff++; }
    sendRings(1);
    let status = weight === 2 ? 'counted x2 (Encore)' : 'counted';
    if (spot === 2) status += ', Spotlight';
    if (secs !== null) status += ` in ${secs.toFixed(1)}s`;
    return status;
  }
  /** An eligible miss: a Mulligan forgives it, a Streak Shield keeps the streak, else it may send a death. */
  function countMiss() {
    const g = S.game, P = S.prog;
    if (P.mulligan > 0) {
      P.mulligan--; g.eligible--; // forgiven as if the song had not played
      return 'missed, Mulligan used';
    }
    if (P.shield > 0) {
      P.shield--; g.afterMiss = true;
      return 'missed, Streak Shield held';
    }
    g.streak = 0; g.missRun++; g.afterMiss = true;
    if (++g.dry >= 3) g.armed = true;
    if (S.data.death_link && deathTrigger() !== 'poor_game' && g.missRun >= S.data.death_link_misses) {
      g.missRun = 0;
      dueDeath(`${S.slotName} missed ${S.data.death_link_misses} songs in a row.`);
    }
    return 'missed';
  }
  /** The panel's "Last song" line: what the song was and what happened to it. */
  function songLine(song, own, room, status) {
    const origin = songSource() === 'any' ? null : own.onList ? 'on list' : 'off list';
    const sample = gated('Sample Point') && room.samplePoint ? `${room.samplePoint} sample` : null;
    const extra = [gated('Seasons') && song.season, gated('Song Category') && (song.category || 'unknown category'), gated('Anime Score') && song.scoreTier && `${song.scoreTier} anime`,
      song.dub && 'dub', song.rebroadcast && 'rebroadcast', own.multipleChoice === true && 'multiple choice'];
    return [song.type, song.decade, song.format, song.tier, ...extra, sample, origin].filter(Boolean).join(' · ') +
      ' → ' + status;
  }
  /** Once per game, when at least 3 in 5 songs didn't count, points at the lobby settings. */
  function warnIfMostIgnored() {
    const g = S.game;
    if (g.lobbyWarned || g.songs < 5 || g.ignored * 5 < g.songs * 3) return;
    g.lobbyWarned = true;
    const top = Object.entries(g.reasons).sort((a, b) => b[1] - a[1])[0][0];
    notify(`${g.ignored} of ${g.songs} songs this game didn't count (most often: ${top}). ` +
      'Use Apply to room in the panel or /ap lobby to match your unlocks.', 'warn');
  }
  /** Whether the song just answered had multiple choice: true, false, or null when AMQ didn't say. A Typing room can
   *  still show the choices as a hint, and in a Mix room only the song itself tells. */
  function answeredWithChoices() {
    const had = S.songChoices, shown = choicesShown(), room = roomAnswering();
    S.songChoices = null;
    if (had || shown || room === 'Multiple Choice') return true;
    return had === false || shown === false || room === 'Typing' ? false : null;
  }
  function onAnswerResults(p) {
    S.lastPayload = p;
    const secs = answerSeconds();
    const choices = answeredWithChoices();
    if (!(S.connected || S.offline) || !S.ready) return;
    const own = extractOwn(p);
    if (!own) return;
    own.multipleChoice = choices;
    const song = extractSong(p);
    const g = S.game;
    g.songs++; S.prog.answered++;
    g.standing = { rank: own.rank, count: own.count };
    const room = { guessTime: roomGuessTime(), samplePoint: roomSamplePoint() };
    warnUnreadable(song, own, room);
    const reason = ineligibleReason(song, own, room);
    let status;
    if (reason) {
      status = `ignored (${reason})`;
      g.ignored++; bump(g.reasons, reason);
    } else {
      g.eligible++;
      status = own.correct ? countCorrect(song, own, room, secs) : countMiss();
    }
    S.lastSong = songLine(song, own, room, status);
    warnIfMostIgnored();
    shortenTraps();
    applyTraps();
    evaluate();
    saveProg();
  }
  function onQuizOver() {
    const g = S.game;
    if (!(S.connected || S.offline) || !S.ready || g.finalized || !g.songs) return;
    g.finalized = true;
    evaluate(true);
    const pct = g.eligible ? Math.round(100 * g.eligibleCorrect / g.eligible) : 0;
    if (S.data.death_link && deathTrigger() !== 'miss_streak' && g.eligible >= DEATH_GAME_SONGS &&
        g.eligibleCorrect * 100 < (S.data.death_link_accuracy || 40) * g.eligible) {
      dueDeath(`${S.slotName} finished a game at ${pct}%.`);
    }
    const next = nextUp(1)[0];
    const [a, b] = next ? progressOf(next, false) : [0, 0];
    notify(`Game over: ${g.eligible} of ${g.songs} songs counted, ${g.eligibleCorrect} correct (${pct}%), ` +
      `${g.checksSent} check${g.checksSent === 1 ? '' : 's'} sent.` + (next ? ` Closest: ${next.name} (${a}/${b}).` : ''));
    S.game = freshGame();
    saveProg();
  }
  function onQuizReady() {
    S.game = freshGame(); S.quizSeen = true;
    if (S.ready && needsLibrary()) loadLibrary();
    if (S.ready) save(storeKey('game'), gameSnapshot());
    applyTraps(); render();
  }
  function onSongStart(p) { S.songStart = Date.now(); S.lastSubmit = 0; S.songChoices = songHasChoices(p); applyTraps(); }
  /** Multiple choice taken as a hint shows up only during the song, so look once more when guessing ends. */
  function onGuessOver() { if (choicesShown()) S.songChoices = true; }

  // ---------- checks ----------
  // checks whose progress is a counter in S.prog[kind][key]
  const COUNTER_KINDS = ['type', 'decade', 'genre', 'format', 'rarity', 'season', 'sample', 'category', 'score', 'dub'];
  /** [progress, needed] for a check. `final` is set once the game has ended. */
  function progressOf(c, final) {
    const g = S.game, P = S.prog;
    if (COUNTER_KINDS.includes(c.kind)) return [P[c.kind][c.key] || 0, c.n];
    switch (c.kind) {
      case 'total': return [P.total, c.n];
      case 'years': return [Object.keys(P.years).length, c.n];
      case 'quick': return [P.quick[c.secs] || 0, c.n];
      case 'nexus': return [P.nexus, c.n];
      case 'bounce': return [P.bounce, c.n];
      case 'comeback': return [g.comebackBest, c.n];
      case 'finish': return [final ? g.streak : Math.min(g.streak, c.n - 1), c.n]; // only judged when the game ends
      case 'streak': return [g.best, c.n];
      case 'flawless': return [g.eligible === g.eligibleCorrect ? g.eligible : 0, c.n];
      case 'accuracy': return [g.eligibleCorrect * 100 >= c.pct * g.eligible ? g.eligible : 0, c.n];
      case 'marathon': return [g.songs, c.n];
      case 'game_types': return [g.types.size, c.n];
      case 'game_decades': return [g.decades.size, c.n];
      case 'game_genres': return [g.genres.size, c.n];
      case 'game_seasons': return [g.seasons.size, c.n];
      case 'list_on': return [P.listOn, c.n];
      case 'list_off': return [P.listOff, c.n];
      case 'game_list_mix': return [Math.min(g.listOn, g.listOff), c.n];
      case 'mp_podium': return [final && g.standing && g.standing.count >= c.n && g.standing.rank <= 3 ? 1 : 0, 1];
      case 'mp_win': return [final && g.standing && g.standing.count >= c.n && g.standing.rank === 1 ? 1 : 0, 1];
    }
    return [0, 1];
  }
  /** [done, total] of the checks a check-based goal (scholar, specialist, completionist) needs; [0, 0] otherwise. */
  function goalChecks() {
    // completionist: any sent check counts toward goal_count
    if (S.data && S.data.goal === 'completionist') return [S.data.checks.filter(c => S.checked.has(c.id)).length, S.data.goal_count || 0];
    const kinds = (S.data && S.data.goal_kinds) || [];
    const targets = kinds.length ? S.data.checks.filter(c => kinds.includes(c.kind)) : [];
    return [targets.filter(c => S.checked.has(c.id)).length, targets.length];
  }
  /** Fragments still missing before this check's stage opens, or 0. Progress keeps counting while locked. */
  function stageLock(c) {
    const need = ((S.data && S.data.stage_fragments) || [])[c.stage || 0] || 0;
    return Math.max(0, need - S.fragments);
  }
  function evaluate(final = false) {
    if (!S.ready || !S.data) return;
    const hits = S.data.checks.filter(c => !S.checked.has(c.id) && !stageLock(c) &&
      (([a, b]) => a >= b)(progressOf(c, final))).map(c => c.id);
    if (hits.length) {
      hits.forEach(id => S.checked.add(id));
      S.game.checksSent += hits.length;
      if (S.connected) send([{ cmd: 'LocationChecks', locations: hits }]);
      else { S.pending.push(...hits); save(storeKey('pending'), S.pending); }
    }

    const g = S.game, D = S.data;
    if (D.goal === 'finale' && !S.prog.finaleDone && S.fragments >= D.fragments_required &&
        g.eligible >= D.finale_songs && g.eligibleCorrect * 100 >= D.finale_accuracy * g.eligible) {
      S.prog.finaleDone = true;
      notify('Grand Finale cleared!', 'good');
      saveProg();
    }
    const [goalDone, goalTotal] = goalChecks();
    const goalMet = D.goal === 'fragments' || (D.goal === 'finale' && S.prog.finaleDone) ||
      (goalTotal > 0 && goalDone >= goalTotal);
    if (!S.goalSent && S.fragments >= D.fragments_required && goalMet) {
      S.goalSent = true;
      send([{ cmd: 'StatusUpdate', status: 30 }]);
      notify('Goal complete!', 'good');
    }
    render();
  }

  // ---------- lobby guide ----------
  /** Unlocked decades merged into [from, to] year ranges; null means open-ended. */
  function yearRanges() {
    const idx = DECADES.map((d, i) => (S.unlocks.decades.has(d) ? i : -1)).filter(i => i >= 0);
    const runs = [];
    for (const i of idx) { const last = runs[runs.length - 1]; if (last && last[1] === i - 1) last[1] = i; else runs.push([i, i]); }
    return runs.map(([a, b]) => [DECADE_YEARS[DECADES[a]][0], DECADE_YEARS[DECADES[b]][1]]);
  }
  function vintageRanges() {
    if (!gated('Decades')) return 'any';
    return yearRanges().map(([from, to]) => (from === null ? `up to ${to}` : to === null ? `${from} onward` : `${from}–${to}`))
      .join(', ') || 'none';
  }
  /** What the room settings should be for the current unlocks. Ungated categories are left as they are. */
  function lobbyWish() {
    const U = S.unlocks, want = {};
    if (gated('Song Types')) want.types = Object.values(TYPES).filter(t => U.types.has(t));
    if (gated('Decades')) want.years = yearRanges();
    if (gated('Formats')) want.formats = FORMATS.filter(f => U.formats.has(f));
    if (gated('Rarity')) want.difficulty = [tierFloor(TIERS[maxTier()]), 100];
    if (gated('Genres')) want.genres = GENRES.filter(g => U.genres.has(g));
    if (gated('Guess Time')) want.guessTime = allowedGuessTime();
    if (gated('Sample Point')) want.samples = SAMPLE_POINTS.filter(p => U.samples.has(p));
    if (gated('Song Category')) want.categories = CATEGORIES.filter(c => U.categories.has(c));
    if (gated('Anime Score')) want.score = [scoreFloor(SCORE_TIERS[maxScoreTier()]), 10];
    if (gated('Dub & Rebroadcast')) { want.dub = U.dub; want.rebroadcast = U.rebroadcast; }
    if (songSource() === 'own_list') want.watchedOnly = true;
    if (answerMode() !== 'any') want.answering = answerMode() === 'typing' ? 'Typing' : 'Multiple Choice';
    return want;
  }

  // ---------- what to play next ----------
  /** The room settings narrowed to one check's category, or null when the room can't be focused on it. */
  function focusWish(c) {
    const U = S.unlocks, want = lobbyWish();
    const open = (cat, ok) => !gated(cat) || ok;
    switch (c.kind) {
      case 'type': if (!open('Song Types', U.types.has(c.key))) return null; want.types = [c.key]; break;
      case 'decade': if (!open('Decades', U.decades.has(c.key))) return null; want.years = [DECADE_YEARS[c.key]]; break;
      case 'genre': if (!genreCounts(c.key)) return null; want.genres = [c.key]; break;
      case 'format': if (!open('Formats', U.formats.has(c.key))) return null; want.formats = [c.key]; break;
      case 'sample': if (!open('Sample Point', U.samples.has(c.key))) return null; want.samples = [c.key]; break;
      case 'category': if (!open('Song Category', U.categories.has(c.key))) return null; want.categories = [c.key]; break;
      case 'rarity': {
        const i = TIERS.indexOf(c.key);
        if (i < 0 || i > maxTier()) return null;
        want.difficulty = [tierFloor(c.key), i ? tierFloor(TIERS[i - 1]) : 100];
        break;
      }
      case 'score': {
        const i = SCORE_TIERS.indexOf(c.key);
        if (i < 0 || i > maxScoreTier()) return null;
        want.score = [scoreFloor(c.key), i ? scoreFloor(SCORE_TIERS[i - 1]) : 10];
        break;
      }
      default: return null;
    }
    return want;
  }
  /** Open checks the room can be focused on, closest to done first. */
  function nextUp(limit) {
    if (!S.data || !S.unlocks) return [];
    const out = ruledOut();
    return S.data.checks.filter(c => !S.checked.has(c.id) && !out.has(c.id) && !stageLock(c) && focusWish(c))
      .map(c => { const [a, b] = progressOf(c, false); return { c, left: b - Math.min(a, b), ratio: Math.min(a, b) / b }; })
      .sort((x, y) => x.left - y.left || y.ratio - x.ratio).slice(0, limit).map(x => x.c);
  }
  const setByHand = r => (r.manual.length ? ` Set by hand: ${r.manual.join(', ')}.` : '');
  function applyFocus(out = say) {
    if (!S.connected || !S.unlocks) return out(NOT_CONNECTED);
    const c = nextUp(1)[0];
    if (!c) return out('No open check can be focused with the room settings right now.');
    const r = amqApplyLobby(focusWish(c));
    if (r.error) return out(r.error);
    out(`Room focused on ${c.name}${r.changed ? '' : ' (already set)'}.` + setByHand(r));
  }

  // ---------- hints ----------
  /** Unlock items this slot has not received yet, for the categories it locks. */
  function missingUnlocks() {
    if (!S.data || !S.unlocks) return [];
    const U = S.unlocks, out = [];
    const add = (cat, all, has, name) => { if (gated(cat)) all.filter(x => !has(x)).forEach(x => out.push(name(x))); };
    add('Song Types', Object.values(TYPES), t => U.types.has(t), t => `${t} Pass`);
    add('Decades', DECADES, d => U.decades.has(d), d => `Decade Pass: ${d}`);
    add('Genres', GENRES, g => U.genres.has(g), g => `Genre Key: ${g}`);
    add('Formats', FORMATS.slice(1), f => U.formats.has(f), f => `Format Pass: ${f}`);
    add('Sample Point', SAMPLE_POINTS.slice(1), x => U.samples.has(x), x => `Sample Pass: ${x}`);
    add('Song Category', CATEGORIES.slice(1), x => U.categories.has(x), x => `Song Category: ${x}`);
    add('Seasons', SEASONS, x => U.seasons.has(x), x => `Season Pass: ${x}`);
    if (gated('Rarity') && maxTier() < TIERS.length - 1) out.push('Progressive Rarity Lens');
    if (gated('Guess Time') && U.clocks < (S.data.guess_time_items || 0)) out.push('Progressive Guess Time');
    if (gated('Anime Score') && maxScoreTier() < SCORE_TIERS.length - 1) out.push('Progressive Score Lens');
    if (gated('Dub & Rebroadcast') && !U.dub) out.push('Dub Pass');
    if (gated('Dub & Rebroadcast') && !U.rebroadcast) out.push('Rebroadcast Pass');
    if (S.fragments < S.data.fragments_required) out.push('Mixtape Fragment');
    return out;
  }
  function hintItem(name) {
    if (!S.connected) return say('Not connected.');
    send([{ cmd: 'Say', text: `!hint ${name}` }]);
    say(`Asked for a hint: ${name}.`);
  }
  function applyLobby(out = say) {
    if (!S.connected || !S.unlocks) return out(NOT_CONNECTED);
    const r = amqApplyLobby(lobbyWish());
    if (r.error) return out(r.error);
    out((r.changed ? `Lobby updated: ${r.done.join(', ')}.` : 'The lobby already matches your unlocks.') + setByHand(r));
  }
  function lobbyGuide() {
    const U = S.unlocks;
    const list = (cat, set, all) => (!gated(cat) ? 'any' : all.filter(x => set.has(x)).join(', ') || 'none');
    return [
      ['Song types', list('Song Types', U.types, Object.values(TYPES))],
      ['Vintage', vintageRanges()],
      ['Anime type', list('Formats', U.formats, FORMATS)],
      ['Difficulty', `${tierFloor(TIERS[maxTier()])}–100%`],
      ['Genres (optional)', list('Genres', U.genres, GENRES)],
      ['Guess time', gated('Guess Time') ? `${allowedGuessTime()}s or less` : 'any'],
      ['Sample point', list('Sample Point', U.samples, SAMPLE_POINTS)],
      ...(gated('Seasons') ? [['Seasons (not a room filter)', list('Seasons', U.seasons, SEASONS)]] : []),
      ...(gated('Song Category') ? [['Song categories', list('Song Category', U.categories, CATEGORIES)]] : []),
      ...(gated('Anime Score') ? [['Anime score', `${Math.max(2, scoreFloor(SCORE_TIERS[maxScoreTier()]))}–10`]] : []),
      ...(gated('Dub & Rebroadcast') ? [['Dubs / rebroadcasts', `${U.dub ? 'on' : 'off'} / ${U.rebroadcast ? 'on' : 'off'}`]] : []),
      ['Song selection', { any: 'any', own_list: 'watched only (your list)', mixed: 'mix of watched and random' }[songSource()] || 'any'],
      ['Answering', { typing: 'Typing', multiple_choice: 'Multiple Choice' }[answerMode()] || 'any'],
    ];
  }

  // ---------- scouting ----------
  const importance = it => (it.flags & 1 ? 'progression' : it.flags & 2 ? 'useful' : it.flags & 4 ? 'trap' : 'filler');
  /** What a check holds, per the panel's scouting setting, or '' when unknown or hidden. */
  function scoutLabel(id) {
    const it = S.scouts[id];
    if (!it || S.scoutMode === 'off') return '';
    const kind = importance(it);
    if (S.scoutMode === 'importance') return kind;
    const name = ((S.games[gameOf(it.player)] || {}).items || {})[it.item] || `#${it.item}`;
    const owner = it.player === S.slot ? 'your' : `${playerName(it.player)}'s`;
    return `${owner} ${name} (${kind})`;
  }

  // ---------- anime list check ----------
  // With song_source own_list only songs from your list count, so a check that needs a kind of song your list doesn't
  // have (no Horror anime, no 1990s anime, ...) can never be done. This reads a list (every status but Planning), gets
  // its songs from AnisongDB and genres and scores from AniList, and says which checks it rules out: before generating
  // as names for exclude_locations, while playing on the open checks.
  const LIST_SOURCES = { anilist: 'AniList', kitsu: 'Kitsu', mal: 'MyAnimeList export' };
  const ANILIST = 'https://graphql.anilist.co';
  const KITSU = 'https://kitsu.app/api/edge';
  const ANISONGDB = 'https://anisongdb.com/api/mal_ids_request';
  const ANILIST_STATUSES = ['CURRENT', 'REPEATING', 'COMPLETED', 'PAUSED', 'DROPPED'];
  const KITSU_STATUSES = 'current,completed,on_hold,dropped';
  const MAL_STATUSES = ['watching', 'completed', 'on-hold', 'dropped', '1', '2', '3', '4']; // text or number in exports
  // checks whose progress depends on what songs exist, so a list can rule them out
  const LIST_KINDS = ['type', 'decade', 'genre', 'format', 'rarity', 'season', 'category', 'score', 'dub', 'years',
    'game_types', 'game_decades', 'game_genres', 'game_seasons'];
  const LC = { source: load('list_source', 'anilist'), user: load('list_user', ''), file: null, busy: false, note: '',
    error: '', result: load('list_result', null) };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function listNote(text) { LC.note = text; render(); }

  /** Every check any YAML can have that a list can rule out, named as the world names them (a world test compares). */
  function everyListCheck() {
    const out = [], add = (name, kind, key, n) => out.push({ name, kind, key, n });
    for (const t of Object.values(TYPES)) for (const n of [1, 10, 25]) add(n === 1 ? `First Correct ${t}` : `${t} Specialist: ${n} Correct`, 'type', t, n);
    for (const d of DECADES) for (const n of [1, 10]) add(`Decade Dive: ${d} x${n}`, 'decade', d, n);
    for (const g of GENRES) add(`Genre Scholar: ${g}`, 'genre', g, 3);
    for (const f of FORMATS.slice(1)) add(`Format Hunter: ${f}`, 'format', f, 1);
    for (const [t, n] of [['Easy', 10], ['Medium', 10], ['Hard', 1], ['Hard', 5], ['Brutal', 1], ['Brutal', 3]]) add(`${t} Guess-Rate Songs x${n}`, 'rarity', t, n);
    add('Triple Threat: Opening, Ending and Insert in One Game', 'game_types', '', 3);
    for (const n of [3, 5]) add(`Time Capsule: ${n} Decades in One Game`, 'game_decades', '', n);
    for (const n of [5, 10]) add(`Genre Sampler: ${n} Genres in One Game`, 'game_genres', '', n);
    for (const n of [10, 25]) add(`Year Collector: ${n} Different Years`, 'years', '', n);
    for (const s of SEASONS) add(`${s} Listener: 10 Correct`, 'season', s, 10);
    add('Four Seasons: Winter, Spring, Summer and Fall in One Game', 'game_seasons', '', SEASONS.length);
    add('Standard Songs: 10 Correct', 'category', 'Standard', 10);
    for (const c of CATEGORIES.slice(1)) for (const n of [1, 3]) add(`${c} Songs: ${n} Correct`, 'category', c, n);
    for (const [t, n] of [['Acclaimed', 10], ['Well Liked', 10], ['Mixed', 5], ['Mixed', 10], ['Overlooked', 3]]) add(`${t} Anime Songs x${n}`, 'score', t, n);
    for (const k of ['Dub', 'Rebroadcast']) for (const n of [1, 3]) add(n === 1 ? `First Correct ${k}` : `${k} Regular: ${n} Correct`, 'dub', k, n);
    return out;
  }

  /** fetch() for JSON, waiting out a few rate limits (429). Errors carry the service's own message. */
  async function getJson(url, init, what) {
    for (let tries = 0; ; tries++) {
      let res;
      try { res = await fetch(url, init); } catch (e) { throw new Error(`Can't reach ${what}.`); }
      if (res.status === 429 && tries < 3) {
        const secs = Math.min(90, Math.max(1, +(res.headers && res.headers.get('Retry-After')) || 60));
        listNote(`${what} asks to slow down, waiting ${secs}s...`);
        await sleep(secs * 1000);
        continue;
      }
      let json = null;
      try { json = await res.json(); } catch (e) { /* not JSON */ }
      const err = json && Array.isArray(json.errors) && json.errors[0];
      if (!res.ok || err) throw new Error(`${what}: ${(err && (err.message || err.detail || err.title)) || `HTTP ${res.status}`}`);
      return json;
    }
  }
  const gql = (query, variables) => getJson(ANILIST, { method: 'POST', body: JSON.stringify({ query, variables }),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' } }, 'AniList');
  const MEDIA = 'idMal genres averageScore';
  const metaOf = m => ({ genres: m.genres || [], score: m.averageScore });
  /** An AniList user's list as { malId: { genres, score } }. */
  async function anilistList(user) {
    const meta = {};
    for (let page = 1; ; page++) {
      listNote(`AniList: reading the list, page ${page}...`);
      const d = await gql(`query ($user: String, $statuses: [MediaListStatus], $page: Int) { Page(page: $page, perPage: 50) {
        pageInfo { hasNextPage } mediaList(userName: $user, type: ANIME, status_in: $statuses) { media { ${MEDIA} } } } }`,
      { user, statuses: ANILIST_STATUSES, page });
      const P = d && d.data && d.data.Page;
      if (!P) throw new Error('AniList sent no list.');
      for (const e of P.mediaList || []) if (e && e.media && e.media.idMal) meta[e.media.idMal] = metaOf(e.media);
      if (!P.pageInfo || !P.pageInfo.hasNextPage) return meta;
    }
  }
  /** Genres and scores from AniList for MAL ids (lists from Kitsu or a MAL export). */
  async function anilistMeta(ids) {
    const meta = {};
    for (let i = 0; i < ids.length; i += 50) {
      listNote(`AniList: genres and scores, ${Math.min(i + 50, ids.length)} of ${ids.length} anime...`);
      const d = await gql(`query ($ids: [Int]) { Page(perPage: 50) { media(idMal_in: $ids, type: ANIME) { ${MEDIA} } } }`,
        { ids: ids.slice(i, i + 50) });
      for (const m of (d && d.data && d.data.Page && d.data.Page.media) || []) if (m && m.idMal) meta[m.idMal] = metaOf(m);
    }
    return meta;
  }
  const KITSU_INIT = { headers: { Accept: 'application/vnd.api+json' } };
  /** MAL ids on a Kitsu user's list, found by profile name (the end of their profile address) or display name. */
  async function kitsuList(user) {
    listNote('Kitsu: finding the user...');
    const q = encodeURIComponent(user);
    let found = await getJson(`${KITSU}/users?filter[slug]=${q}&fields[users]=name`, KITSU_INIT, 'Kitsu');
    if (!found.data || !found.data.length) found = await getJson(`${KITSU}/users?filter[name]=${q}&fields[users]=name`, KITSU_INIT, 'Kitsu');
    const id = found.data && found.data[0] && found.data[0].id;
    if (!id) throw new Error(`Kitsu has no user called ${user}.`);
    const ids = new Set();
    let url = `${KITSU}/library-entries?filter[userId]=${id}&filter[kind]=anime&filter[status]=${KITSU_STATUSES}` +
      '&include=anime.mappings&fields[libraryEntries]=anime&fields[anime]=mappings&fields[mappings]=externalSite,externalId&page[limit]=500';
    for (let page = 1; url; page++) {
      listNote(`Kitsu: reading the list, page ${page}...`);
      const d = await getJson(url, KITSU_INIT, 'Kitsu');
      for (const x of d.included || []) {
        const a = x && x.type === 'mappings' && x.attributes;
        if (a && a.externalSite === 'myanimelist/anime' && +a.externalId) ids.add(+a.externalId);
      }
      url = d.links && d.links.next;
    }
    return [...ids];
  }
  /** MAL ids in a list export (myanimelist.net/panel.php?go=export), without Plan to Watch. */
  function malExportIds(xml) {
    const ids = [];
    for (const m of String(xml).matchAll(/<anime>([\s\S]*?)<\/anime>/g)) {
      const id = /<series_animedb_id>\s*(\d+)/.exec(m[1]);
      const status = /<my_status>\s*(?:<!\[CDATA\[)?\s*([^<\]]*)/.exec(m[1]);
      if (id && status && MAL_STATUSES.includes(status[1].trim().toLowerCase())) ids.push(+id[1]);
    }
    return ids;
  }
  /** A MAL export's text, unpacking the .gz MAL hands out. */
  async function readExport(file) {
    if (!/\.gz$/i.test(file.name)) return file.text();
    if (typeof DecompressionStream === 'undefined') throw new Error('this browser can\'t unpack .gz files, unpack it first');
    return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  /** Every song AnisongDB has for these MAL ids. */
  async function anisongdbSongs(ids) {
    const songs = [];
    for (let i = 0; i < ids.length; i += 500) {
      listNote(`AnisongDB: songs for ${Math.min(i + 500, ids.length)} of ${ids.length} anime...`);
      const d = await getJson(ANISONGDB, { method: 'POST', body: JSON.stringify({ mal_ids: ids.slice(i, i + 500) }),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Client-Id': 'amqArchipelago' } }, 'AnisongDB');
      if (!Array.isArray(d)) throw new Error('AnisongDB sent no song list.');
      songs.push(...d);
    }
    return songs;
  }

  const num = v => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() && isFinite(+v) ? +v : null);
  /** The fields checks care about from one AnisongDB song (songType is "Opening 1", "Ending 2" or "Insert Song"). */
  function adbSong(x) {
    const t = x.songType;
    const type = TYPES[t] || (typeof t === 'string' && { o: 'Opening', e: 'Ending', i: 'Insert Song' }[t.trim().charAt(0).toLowerCase()]) || null;
    const ids = x.linked_ids || {};
    const cat = firstSet(x, ['songCategory', 'category']);
    return {
      malId: num(ids.myanimelist !== undefined ? ids.myanimelist : x.malId), type,
      vintage: x.animeVintage !== undefined ? x.animeVintage : x.vintage, format: formatOf(x.animeType),
      difficulty: num(x.songDifficulty !== undefined ? x.songDifficulty : x.difficulty),
      category: canon(CATEGORIES, cat && typeof cat === 'object' ? cat.name : cat),
      dub: flagOf(x, ['isDub', 'dub']), rebroadcast: flagOf(x, ['isRebroadcast', 'rebroadcast']),
    };
  }
  /** What a list's songs offer, as counts of songs per song type, decade, genre, ...; difficulty and AniList score
   *  (0-100) as histograms so any tier floors apply later. `known` says which fields had any data at all. */
  function listProfile(raw, meta) {
    const P = { anime: 0, songs: 0, types: {}, decades: {}, years: {}, seasons: {}, genres: {}, formats: {}, categories: {},
      dub: 0, rebroadcast: 0, difficulty: {}, score: {}, known: {} };
    const anime = new Set();
    for (const x of raw) {
      if (!x || typeof x !== 'object') continue;
      const s = adbSong(x);
      if (!s.type) continue;
      P.songs++;
      if (s.malId !== null) anime.add(s.malId);
      bump(P.types, s.type);
      const decade = decadeOf(s.vintage), year = yearOf(s.vintage), season = seasonOf(s.vintage);
      if (decade) bump(P.decades, decade);
      if (year) bump(P.years, year);
      if (season) bump(P.seasons, season);
      if (s.format) bump(P.formats, s.format);
      if (s.difficulty !== null) { bump(P.difficulty, Math.floor(s.difficulty)); P.known.difficulty = true; }
      if (s.category) { bump(P.categories, s.category); P.known.category = true; }
      if (s.dub !== undefined || s.rebroadcast !== undefined) P.known.dub = true;
      if (s.dub) P.dub++;
      if (s.rebroadcast) P.rebroadcast++;
      const m = meta[s.malId];
      if (!m) continue;
      P.known.genre = true;
      for (const g of new Set(m.genres.map(name => canon(GENRES, name)).filter(Boolean))) bump(P.genres, g);
      if (typeof m.score === 'number') { bump(P.score, m.score); P.known.score = true; }
    }
    P.anime = anime.size;
    return P;
  }
  /** [what the list has, what the check needs] for a check a list can rule out, or null when it can't tell (the
   *  check doesn't depend on the list, or the data for it was missing). have < need: impossible with this list. */
  function listFit(c, P) {
    const sum = (hist, fits) => Object.entries(hist).reduce((n, [k, v]) => n + (fits(+k) ? v : 0), 0);
    const kinds = o => Object.keys(o).length;
    const scoreTier = avg => SCORE_TIERS.find(t => avg / 10 >= scoreFloor(t));
    switch (c.kind) {
      case 'type': return [P.types[c.key] || 0, 1];
      case 'decade': return [P.decades[c.key] || 0, 1];
      case 'format': return [P.formats[c.key] || 0, 1];
      case 'season': return [P.seasons[c.key] || 0, 1];
      case 'genre': return P.known.genre ? [P.genres[c.key] || 0, 1] : null;
      case 'category': return P.known.category ? [P.categories[c.key] || 0, 1] : null;
      case 'dub': return P.known.dub ? [c.key === 'Rebroadcast' ? P.rebroadcast : P.dub, 1] : null;
      case 'rarity': return P.known.difficulty ? [sum(P.difficulty, d => tierOf(d) === c.key), 1] : null;
      case 'score': return P.known.score ? [sum(P.score, a => scoreTier(a) === c.key), 1] : null;
      case 'years': return [kinds(P.years), c.n];
      case 'game_types': return [kinds(P.types), c.n];
      case 'game_decades': return [kinds(P.decades), c.n];
      case 'game_genres': return P.known.genre ? [kinds(P.genres), c.n] : null;
      case 'game_seasons': return [kinds(P.seasons), c.n];
    }
    return null;
  }
  /** Why a list can't do a check, from what it has. */
  function listGap(c, have) {
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    switch (c.kind) {
      case 'years': return `only ${plural(have, 'year')} on your list`;
      case 'game_types': return `only ${plural(have, 'song type')} on your list`;
      case 'game_decades': return `only ${plural(have, 'decade')} on your list`;
      case 'game_genres': return `only ${plural(have, 'genre')} on your list`;
      case 'game_seasons': return `only ${plural(have, 'season')} on your list`;
      case 'score': return `no ${c.key} anime on your list`;
      case 'dub': return `no ${c.key === 'Dub' ? 'dubs' : 'rebroadcasts'} on your list`;
      case 'rarity': return `no ${c.key} guess-rate songs on your list`;
      default: return `no ${c.key} songs on your list`;
    }
  }
  /** The checks the saved list rules out, as { c, have }: this seed's when connected, else every one a YAML can have. */
  function impossibleChecks() {
    const P = LC.result && LC.result.profile;
    if (!P) return [];
    const checks = S.data ? S.data.checks.filter(c => LIST_KINDS.includes(c.kind)) : everyListCheck();
    return checks.map(c => ({ c, fit: listFit(c, P) })).filter(x => x.fit && x.fit[0] < x.fit[1])
      .map(({ c, fit }) => ({ c, have: fit[0] }));
  }
  /** Ids of this seed's checks the list rules out; empty unless only your own list counts. */
  const ruledOut = () => new Set(songSource() === 'own_list' ? impossibleChecks().map(x => x.c.id) : []);
  /** Reads a list and keeps what it offers. `who` is a username, or { name, ids } for a MAL export. */
  async function runListCheck(source = LC.source, who = source === 'mal' ? LC.file : LC.user) {
    if (LC.busy) return;
    const user = typeof who === 'string' ? who.trim() : '';
    if (source === 'mal' ? !(who && who.ids) : !user) {
      LC.error = source === 'mal' ? 'Choose your list export first.' : 'Enter a username.';
      render();
      return;
    }
    LC.busy = true; LC.error = '';
    if (user) { LC.user = user; save('list_user', user); }
    render();
    try {
      let meta, ids;
      if (source === 'anilist') { meta = await anilistList(user); ids = Object.keys(meta).map(Number); }
      else { ids = source === 'kitsu' ? await kitsuList(user) : who.ids; meta = await anilistMeta(ids); }
      if (!ids.length) throw new Error('No anime on that list (Planning doesn\'t count).');
      const profile = listProfile(await anisongdbSongs(ids), meta);
      LC.result = { source, user: user || who.name, date: new Date().toISOString().slice(0, 10), profile };
      save('list_result', LC.result);
    } catch (e) {
      LC.error = (e && e.message) || String(e);
    }
    LC.busy = false; LC.note = '';
    render();
  }

  // ---------- UI ----------
  let btn = null, panel = null, body = null;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // AMQ's stylesheet (Bootstrap) gives buttons and selects the surrounding text color without their background, which
  // made them light-on-light here. So every control gets its own colors, with !important where readability depends on it.
  const PANEL_CSS = `
#amq-ap-btn{position:fixed;right:8px;bottom:8px;z-index:99999;display:flex;align-items:center;gap:6px;margin:0;padding:6px 12px;border:1px solid rgba(255,255,255,.2);border-radius:999px;background:#6a48f0!important;color:#fff!important;font:700 13px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;letter-spacing:.04em;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.45)}
#amq-ap-btn:hover{background:#7a5cff!important}
#amq-ap-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
#amq-ap-btn::before{content:"";width:8px;height:8px;border-radius:50%;background:#9a9db3}
#amq-ap-btn[data-state="ok"]::before{background:#5fd38d}
#amq-ap-btn[data-state="warn"]::before,#amq-ap-btn[data-state="busy"]::before{background:#ffcf5c}
#amq-ap-panel{--ap-bg:#171822;--ap-raised:#202231;--ap-field:#0e0f17;--ap-line:#34374b;--ap-text:#ececf3;--ap-dim:#a4a7bb;--ap-accent:#6a48f0;--ap-accent-hi:#7a5cff;--ap-bar:#8b6cff;--ap-good:#5fd38d;--ap-warn:#ffcf5c;--ap-bad:#ff8a80;
  position:fixed;right:8px;bottom:46px;z-index:99999;display:none;box-sizing:border-box;width:380px;max-width:calc(100vw - 16px);max-height:min(78vh,calc(100vh - 60px));overflow:auto;overscroll-behavior:contain;padding:0;
  background:var(--ap-bg);color:var(--ap-text);border:1px solid var(--ap-line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.55);
  font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;text-align:left;user-select:text;color-scheme:dark;scrollbar-width:thin;scrollbar-color:#4a4d63 transparent}
#amq-ap-panel *{box-sizing:border-box}
#amq-ap-panel b{font-weight:700}
#amq-ap-panel .ap-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;padding:8px 8px 8px 12px;background:var(--ap-raised);border-bottom:1px solid var(--ap-line)}
#amq-ap-panel .ap-dot{flex:none;width:9px;height:9px;border-radius:50%;background:#9a9db3}
#amq-ap-panel .ap-dot.ap-ok{background:var(--ap-good);box-shadow:0 0 0 3px rgba(95,211,141,.2)}
#amq-ap-panel .ap-dot.ap-warn,#amq-ap-panel .ap-dot.ap-busy{background:var(--ap-warn)}
#amq-ap-panel .ap-title{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}
#amq-ap-panel .ap-title span{color:var(--ap-dim);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#amq-ap-panel .ap-main{padding:10px 12px 12px}
#amq-ap-panel .ap-meters{display:grid;grid-template-columns:1fr 1fr;gap:8px 14px}
#amq-ap-panel .ap-wide{grid-column:1/-1}
#amq-ap-panel .ap-meter-top{display:flex;justify-content:space-between;gap:6px;margin-bottom:3px;font-size:12px;color:var(--ap-dim)}
#amq-ap-panel .ap-meter-top b,#amq-ap-panel .ap-mini,#amq-ap-panel .ap-stat b,#amq-ap-panel .ap-badge{color:var(--ap-text);font-variant-numeric:tabular-nums}
#amq-ap-panel .ap-bar{height:6px;border-radius:3px;background:#2e3145;overflow:hidden}
#amq-ap-panel .ap-bar>i{display:block;height:100%;border-radius:3px;background:var(--ap-bar)}
#amq-ap-panel .ap-bar.ap-done>i{background:var(--ap-good)}
#amq-ap-panel .ap-stats{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
#amq-ap-panel .ap-stat{flex:1 1 64px;padding:4px 6px;border:1px solid var(--ap-line);border-radius:7px;background:var(--ap-raised);text-align:center}
#amq-ap-panel .ap-stat b{display:block;font-size:16px;line-height:1.25}
#amq-ap-panel .ap-stat span{display:block;font-size:11px;color:var(--ap-dim);white-space:nowrap}
#amq-ap-panel .ap-note{margin-top:8px;padding:7px 9px;border:1px solid var(--ap-line);border-radius:7px;background:var(--ap-raised);font-size:12.5px;overflow-wrap:anywhere}
#amq-ap-panel .ap-note.ap-warn{border-color:rgba(255,207,92,.45);background:rgba(255,207,92,.08);color:#ffe3a1}
#amq-ap-panel .ap-note.ap-bad{border-color:rgba(255,138,128,.45);background:rgba(255,138,128,.08);color:#ffc2bc}
#amq-ap-panel .ap-note.ap-good{border-color:rgba(95,211,141,.45);background:rgba(95,211,141,.08);color:#b4f0cb}
#amq-ap-panel .ap-last{margin-top:8px;font-size:12.5px;color:var(--ap-dim);overflow-wrap:anywhere}
#amq-ap-panel .ap-last b{color:var(--ap-text);font-weight:600}
#amq-ap-panel span.ap-good{color:var(--ap-good)}#amq-ap-panel span.ap-bad{color:var(--ap-bad)}#amq-ap-panel span.ap-warn{color:var(--ap-warn)}
#amq-ap-panel details.ap-sec{margin-top:10px;border:1px solid var(--ap-line);border-radius:8px;background:var(--ap-raised)}
#amq-ap-panel summary{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;font-weight:700;list-style:none;cursor:pointer;user-select:none}
#amq-ap-panel summary::-webkit-details-marker{display:none}
#amq-ap-panel summary::before{content:"";flex:none;width:6px;height:6px;margin:0 2px 0 1px;border:solid var(--ap-dim);border-width:0 2px 2px 0;transform:rotate(-45deg);transition:transform .15s}
#amq-ap-panel details[open]>summary::before{transform:rotate(45deg)}
#amq-ap-panel summary:hover{background:rgba(255,255,255,.04)}
#amq-ap-panel summary:focus-visible{outline:2px solid var(--ap-bar);outline-offset:-2px}
#amq-ap-panel .ap-badge{margin-left:auto;min-width:24px;padding:1px 7px;border-radius:999px;background:#2e3145;font-size:11.5px;font-weight:600;text-align:center}
#amq-ap-panel .ap-sec-body{padding:0 10px 10px}
#amq-ap-panel table{width:100%;margin:0;border-collapse:collapse;background:none}
#amq-ap-panel .ap-kv th,#amq-ap-panel .ap-kv td{padding:4px 0;border-top:1px solid rgba(255,255,255,.06);vertical-align:top;text-align:left;font-size:12.5px;overflow-wrap:anywhere}
#amq-ap-panel .ap-kv tr:first-child>*{border-top:0}
#amq-ap-panel .ap-kv th{width:42%;padding-right:10px;color:var(--ap-dim);font-weight:400}
#amq-ap-panel .ap-item{display:flex;align-items:flex-start;gap:10px;padding:6px 0;border-top:1px solid rgba(255,255,255,.06)}
#amq-ap-panel .ap-item:first-child{border-top:0}
#amq-ap-panel .ap-name{flex:1;min-width:0;overflow-wrap:anywhere}
#amq-ap-panel .ap-locked>.ap-name{color:#c9cbd8}
#amq-ap-panel .ap-sub{margin-top:1px;font-size:12px;color:var(--ap-dim)}
#amq-ap-panel .ap-sub.ap-need{color:#f0cf7f}
#amq-ap-panel .ap-sub.ap-nope{color:var(--ap-bad)}
#amq-ap-panel .ap-btn:disabled{opacity:.6;cursor:progress}
#amq-ap-panel input[type="file"]{padding:5px;font-size:12px;cursor:pointer}
#amq-ap-panel .ap-sub.ap-progression{color:#c7b6ff;font-weight:600}
#amq-ap-panel .ap-sub.ap-useful{color:#8fa6f0}
#amq-ap-panel .ap-sub.ap-trap{color:#fa8072}
#amq-ap-panel .ap-mini{flex:none;width:64px;font-size:11.5px;text-align:right}
#amq-ap-panel .ap-mini .ap-bar{margin:5px 0 2px}
#amq-ap-panel .ap-chips{display:flex;flex-wrap:wrap;gap:5px}
#amq-ap-panel .ap-help{margin:8px 0 0;font-size:12px;color:var(--ap-dim)}
#amq-ap-panel code{padding:1px 4px;border-radius:4px;background:#2e3145;color:var(--ap-text);font:11.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#amq-ap-panel .ap-log{max-height:170px;overflow:auto;padding:6px 8px;border:1px solid var(--ap-line);border-radius:7px;background:var(--ap-field);font-size:12px;line-height:1.4;overflow-wrap:anywhere}
#amq-ap-panel .ap-log>div+div{margin-top:3px;padding-top:3px;border-top:1px solid rgba(255,255,255,.05)}
#amq-ap-panel .ap-dim{color:var(--ap-dim)}
#amq-ap-panel button,#amq-ap-panel input,#amq-ap-panel select,#amq-ap-panel textarea{margin:0;font:inherit;font-size:13px;letter-spacing:normal;text-transform:none;text-shadow:none;opacity:1}
#amq-ap-panel .ap-btn{-webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;padding:5px 12px;border:1px solid #474b63!important;border-radius:7px;background:#2a2d40!important;color:var(--ap-text)!important;font-weight:600;line-height:1.2;text-align:center;cursor:pointer;box-shadow:none;transition:background-color .12s,border-color .12s}
#amq-ap-panel .ap-btn:hover{background:#353950!important;border-color:#5d6280!important}
#amq-ap-panel .ap-btn.ap-primary{background:var(--ap-accent)!important;border-color:var(--ap-accent)!important;color:#fff!important}
#amq-ap-panel .ap-btn.ap-primary:hover{background:var(--ap-accent-hi)!important;border-color:var(--ap-accent-hi)!important}
#amq-ap-panel .ap-btn.ap-ghost{min-height:26px;padding:3px 9px;background:transparent!important;font-size:12px}
#amq-ap-panel .ap-btn.ap-ghost:hover{background:rgba(255,255,255,.08)!important}
#amq-ap-panel .ap-btn.ap-chip{min-height:26px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:500}
#amq-ap-panel .ap-block{display:flex;width:100%;margin-top:10px}
#amq-ap-panel .ap-btns{display:flex;gap:6px;margin-top:8px}
#amq-ap-panel .ap-btns>.ap-btn{flex:1}
#amq-ap-panel .ap-x{flex:none;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent!important;color:var(--ap-dim)!important;font-size:20px;line-height:1;cursor:pointer}
#amq-ap-panel .ap-x:hover{background:rgba(255,255,255,.08)!important;color:var(--ap-text)!important}
#amq-ap-panel button:focus-visible{outline:2px solid var(--ap-bar);outline-offset:1px}
#amq-ap-panel input,#amq-ap-panel select,#amq-ap-panel textarea{display:block;width:100%;height:auto;min-height:32px;padding:6px 9px;border:1px solid #474b63!important;border-radius:7px;background:var(--ap-field)!important;color:var(--ap-text)!important;caret-color:var(--ap-text);line-height:1.35;box-shadow:none;outline:none}
#amq-ap-panel input::placeholder,#amq-ap-panel textarea::placeholder{color:#7d8099!important;opacity:1}
#amq-ap-panel input:focus,#amq-ap-panel select:focus,#amq-ap-panel textarea:focus{border-color:var(--ap-bar)!important;box-shadow:0 0 0 3px rgba(139,108,255,.3)}
#amq-ap-panel input:-webkit-autofill{-webkit-box-shadow:0 0 0 40px var(--ap-field) inset;-webkit-text-fill-color:var(--ap-text)}
#amq-ap-panel select{display:inline-block;width:auto;max-width:60%;min-height:28px;padding:3px 8px;cursor:pointer}
#amq-ap-panel option{background:var(--ap-field);color:var(--ap-text)}
#amq-ap-panel textarea{min-height:64px;resize:vertical;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#amq-ap-panel .ap-field{display:block;max-width:none;margin:0 0 9px;font-weight:400}
#amq-ap-panel .ap-field>span{display:block;margin-bottom:3px;font-size:12px;font-weight:600;color:var(--ap-dim)}
#amq-ap-panel .ap-field i{font-style:normal;font-weight:400;opacity:.8}
#amq-ap-panel .ap-inline{display:flex;align-items:center;justify-content:space-between;gap:8px;max-width:none;margin:8px 0 0;font-size:12px;font-weight:400;color:var(--ap-dim)}
#amq-ap-panel .ap-inline:first-child{margin:0 0 6px}
@media (max-width:420px){#amq-ap-panel{left:8px;width:auto}}
@media (prefers-reduced-motion:reduce){#amq-ap-panel *{transition:none!important}}`;
  function buildUi() {
    const css = document.createElement('style');
    css.id = 'amq-ap-css';
    css.textContent = PANEL_CSS;
    document.head.appendChild(css);
    btn = document.createElement('button');
    btn.id = 'amq-ap-btn'; btn.type = 'button'; btn.textContent = 'AP';
    panel = document.createElement('div'); panel.id = 'amq-ap-panel';
    body = document.createElement('div'); panel.appendChild(body);
    // AMQ's page-wide key handlers (e.g. one that blocks Backspace outside its own inputs) must not see typing here
    for (const type of ['keydown', 'keypress', 'keyup']) panel.addEventListener(type, ev => ev.stopPropagation());
    btn.onclick = () => { panel.style.display = panel.style.display === 'block' ? 'none' : 'block'; render(); };
    document.body.appendChild(btn); document.body.appendChild(panel);
    render();
  }
  const openState = load('open', {}); // which sections are expanded, kept across page loads
  /** [state, label] for the status dot: ok, warn (offline but counting), busy (connecting) or off. */
  function connState() {
    if (S.connected) return ['ok', `${S.slotName || S.conn.slot} · connected`];
    if (S.offline) return ['warn', `${S.slotName} · offline, still counting`];
    if (S.ws && !S.manualClose && S.ws.readyState <= 1) return ['busy', 'Connecting…']; // a refused login sets manualClose
    return ['off', 'Not connected'];
  }
  function section(id, title, html, count) {
    const badge = count === undefined ? '' : `<span class="ap-badge">${count}</span>`;
    return `<details class="ap-sec" data-id="${id}"${openState[id] ? ' open' : ''}><summary>${title}${badge}</summary>` +
      `<div class="ap-sec-body">${html}</div></details>`;
  }
  const option = (current, v, label) => `<option value="${v}"${current === v ? ' selected' : ''}>${label}</option>`;
  const pct = (a, b) => (b > 0 ? Math.round(100 * Math.min(a, b) / b) : 100);
  const bar = (a, b) => `<div class="ap-bar${a >= b ? ' ap-done' : ''}"><i style="width:${pct(a, b)}%"></i></div>`;
  const note = (tone, text) => `<div class="ap-note${tone ? ` ap-${tone}` : ''}">${esc(text)}</div>`;
  /** One row of a check list: the name with notes under it, and a small progress bar. */
  const itemRow = (nameHtml, a, b, locked = false) =>
    `<div class="ap-item${locked ? ' ap-locked' : ''}"><div class="ap-name">${nameHtml}</div>` +
    `<div class="ap-mini">${bar(a, b)}${a}/${b}</div></div>`;
  function headHtml() {
    const [state, label] = connState();
    return `<div class="ap-head"><span class="ap-dot ap-${state}"></span>` +
      `<div class="ap-title"><b>Archipelago</b><span>${esc(label)}</span></div>` +
      (S.connected || S.offline ? '<button id="ap-dc" class="ap-btn ap-ghost" type="button">Disconnect</button>' : '') +
      '<button id="ap-close" class="ap-x" type="button" title="Close">×</button></div>';
  }
  function loginHtml() {
    // new-password keeps the browser from filling in a saved AMQ password here, which would go to the AP server
    return `<label class="ap-field"><span>Server</span><input id="ap-url" placeholder="archipelago.gg:38281" value="${esc(S.conn.url)}" spellcheck="false" autocomplete="off"></label>
        <label class="ap-field"><span>Slot name</span><input id="ap-slot" placeholder="your slot name" value="${esc(S.conn.slot)}" spellcheck="false" autocomplete="off"></label>
        <label class="ap-field"><span>Password <i>(optional)</i></span><input id="ap-pw" type="password" placeholder="room password" autocomplete="new-password" data-lpignore="true" data-1p-ignore></label>
        <button id="ap-go" class="ap-btn ap-primary ap-block" type="button">Connect</button>` +
      (S.connError ? note('warn', S.connError) : '') +
      '<p class="ap-help">Press Enter in any field to connect.</p>';
  }
  const TRAP_LABELS = { mute: 'Mute', reverse: 'Reverse typing', tiny: 'Tiny text', blind: 'Blind' };
  /** The last song's fields, with what happened to it colored: counted, missed or ignored. */
  function lastSongHtml() {
    const i = S.lastSong.lastIndexOf(' → ');
    if (i < 0) return `<div class="ap-last"><b>Last song</b> ${esc(S.lastSong)}</div>`;
    const status = S.lastSong.slice(i + 3);
    const tone = /^counted/.test(status) ? 'good' : /^missed/.test(status) ? 'bad' : 'warn';
    return `<div class="ap-last"><b>Last song</b> ${esc(S.lastSong.slice(0, i))} <span class="ap-${tone}">→ ${esc(status)}</span></div>`;
  }
  /** Checks, fragments, goal, counters, traps, last song and finale at the top of the panel. */
  function statusHtml() {
    const D = S.data, P = S.prog, g = S.game;
    const done = D.checks.filter(c => S.checked.has(c.id)).length;
    const meter = (label, a, b, wide) => `<div class="ap-meter${wide ? ' ap-wide' : ''}"><div class="ap-meter-top"><span>${label}</span>` +
      `<b>${a}/${b}</b></div>${bar(a, b)}</div>`;
    const [goalDone, goalTotal] = goalChecks();
    const goalWhat = { scholar: 'Genre Scholar checks', specialist: 'song type checks', completionist: 'checks' }[D.goal] || 'checks';
    let h = '<div class="ap-meters">' + meter('Checks', done, D.checks.length) + meter('Fragments', S.fragments, D.fragments_required) +
      (goalTotal ? meter(`Goal: ${goalWhat}`, Math.min(goalDone, goalTotal), goalTotal, true) : '') + '</div>';
    const stats = [['Correct', P.total], ['Streak', g.streak, `best ${g.best}`], ['Encore', P.encore], ['Shield', P.shield],
      ...[['Mulligan', P.mulligan], ['Spotlight', P.spotlight], ['Liner Notes', P.linerNotes]].filter(([, n]) => n)];
    h += '<div class="ap-stats">' + stats.map(([k, v, more]) =>
      `<div class="ap-stat"><b>${v}</b><span>${k}${more ? ` · ${more}` : ''}</span></div>`).join('') + '</div>';
    if (S.offline) h += note('warn', 'Offline: still counting, checks are sent when the connection is back.');
    const traps = Object.entries(P.traps).filter(([, v]) => v > 0)
      .map(([k, v]) => `${TRAP_LABELS[k] || k} (${v} song${v === 1 ? '' : 's'})`);
    if (traps.length) h += note('bad', `Traps: ${traps.join(', ')}`);
    if (S.lastSong) h += lastSongHtml();
    if (D.goal === 'finale') {
      if (P.finaleDone) h += note('good', 'Grand Finale cleared');
      else if (S.fragments >= D.fragments_required) {
        h += note('', `Finale open: ${D.finale_songs}+ counted songs at ${D.finale_accuracy}% in one game`);
      }
    }
    return h;
  }
  function guideSection() {
    const rows = lobbyGuide().map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('');
    return section('guide', 'Lobby settings', `<table class="ap-kv">${rows}</table>` +
      '<button id="ap-lobby" class="ap-btn ap-primary ap-block" type="button">Apply to room (host only)</button>');
  }
  function nextSection() {
    const next = nextUp(3);
    if (!next.length) return section('next', 'Play next', '<p class="ap-help">No open check can be focused with the room settings right now.</p>');
    const rows = next.map(c => {
      const [a, b] = progressOf(c, false);
      return itemRow(esc(c.name), Math.min(a, b), b);
    }).join('');
    return section('next', 'Play next', rows + '<button id="ap-focus" class="ap-btn ap-block" type="button">Focus room on the first (host only)</button>');
  }
  function hintsSection() {
    const missing = missingUnlocks();
    return section('hints', 'Hint an unlock', missing.length
      ? '<div class="ap-chips">' + missing.map(n => `<button class="ap-btn ap-chip" type="button" data-hint="${esc(n)}">${esc(n)}</button>`).join('') +
        '</div><p class="ap-help">Asks the server for a hint (costs hint points like !hint).</p>'
      : '<p class="ap-help">You have every unlock.</p>', missing.length);
  }
  /** The unlocks a check still waits for, from the requirements in slot data: "Decade Pass: 1990s",
   *  "1 more Progressive Rarity Lens" or "Genres: 3 more". Empty when it is in logic (or the seed predates them). */
  function missingNeeds(c) {
    if (!c.needs || !S.unlocks) return [];
    const have = name => S.unlocks.counts[name] || 0;
    return c.needs.flatMap(r => {
      const left = r.n - r.items.reduce((sum, i) => sum + have(i), 0);
      if (left <= 0) return [];
      if (r.items.length === 1) return [left > 1 || have(r.items[0]) ? `${left} more ${r.items[0]}` : r.items[0]];
      const missing = r.items.filter(i => !have(i));
      return [missing.length === left ? missing.join(', ') : `${r.category}: ${left} more`];
    });
  }
  /** Open checks, open ones first and closest to done first, with what each holds and what locks it. */
  function checksSection() {
    const D = S.data, out = ruledOut();
    // open first, then waiting for unlocks or fragments, then the ones your list can't do; closest to done first
    const rank = x => (x.out ? 2 : x.lock > 0 || x.needs.length > 0 ? 1 : 0);
    const open = D.checks.filter(c => !S.checked.has(c.id)).map(c => {
      const [a, b] = progressOf(c, false);
      return { c, a: Math.min(a, b), b, needs: missingNeeds(c), lock: stageLock(c), out: out.has(c.id) };
    }).sort((x, y) => rank(x) - rank(y) || y.a / y.b - x.a / x.b);
    const stageName = c => ((D.stages || [])[c.stage || 0]) || 'next stage';
    const rows = open.slice(0, 40).map(({ c, a, b, needs, lock, out: no }) => {
      const scout = scoutLabel(c.id);
      const note = (scout ? `<div class="ap-sub ap-${importance(S.scouts[c.id])}">→ ${esc(scout)}</div>` : '') +
        (no ? '<div class="ap-sub ap-nope">not possible with your list (see List check)</div>' : '') +
        (needs.length ? `<div class="ap-sub ap-need">needs ${esc(needs.join('; '))}</div>` : '') +
        (lock ? `<div class="ap-sub ap-need">${esc(stageName(c))}: ${lock} more fragment${lock > 1 ? 's' : ''}</div>` : '');
      return itemRow(esc(c.name) + note, a, b, no || needs.length > 0 || lock > 0);
    }).join('');
    const scoutSelect = '<label class="ap-inline">Show contents <select id="ap-scout">' + option(S.scoutMode, 'items', 'items') +
      option(S.scoutMode, 'importance', 'importance only') + option(S.scoutMode, 'off', 'nothing') + '</select></label>';
    const more = open.length > 40 ? `<p class="ap-help">and ${open.length - 40} more</p>` : '';
    return section('checks', 'Open checks', scoutSelect + rows + more, open.length);
  }
  /** The host's server console command for each open check the list rules out. */
  function sendCommands(bad) {
    const who = /\s/.test(S.slotName) ? `"${S.slotName}"` : S.slotName;
    return bad.map(({ c }) => `/send_location ${who} ${c.name}`).join('\n');
  }
  function listResultHtml() {
    const r = LC.result, P = r.profile, own = songSource() === 'own_list';
    let h = `<div class="ap-last"><b>${esc(r.user)}</b> on ${esc(LIST_SOURCES[r.source] || r.source)}, ${esc(r.date)}: ` +
      `${P.anime} anime, ${P.songs} songs</div>`;
    if (S.data && !own) {
      return h + note('', 'This seed counts every song, not only your list\'s, so your list rules nothing out. It matters with song_source: own_list.');
    }
    const bad = impossibleChecks().filter(x => !S.data || !S.checked.has(x.c.id));
    if (!bad.length) return h + note('good', S.data ? 'Your list has songs for every open check.' : 'Your list has songs for every check.');
    h += '<div class="ap-rows">' + bad.map(({ c, have }) => `<div class="ap-item"><div class="ap-name">${esc(c.name)}` +
      `<div class="ap-sub ap-need">${esc(listGap(c, have))}</div></div></div>`).join('') + '</div>';
    if (S.data) {
      return h + '<p class="ap-help">Only someone at the server console can send these for you:</p>' +
        `<textarea id="ap-list-out" rows="3" readonly spellcheck="false">${esc(sendCommands(bad))}</textarea>`;
    }
    const yaml = `Anime Music Quiz:\n  exclude_locations:\n${bad.map(({ c }) => `    - "${c.name}"`).join('\n')}`;
    return h + '<p class="ap-help">With <code>song_source: own_list</code>, put these in your YAML before generating ' +
      '(merge them with any exclude_locations you have). They then hold only filler; ones your other options don\'t ' +
      'create are skipped.</p>' + `<textarea id="ap-list-out" rows="4" readonly spellcheck="false">${esc(yaml)}</textarea>`;
  }
  function listSection() {
    const src = LC.source;
    let h = '<label class="ap-inline">List on <select id="ap-list-src">' +
      Object.entries(LIST_SOURCES).map(([v, label]) => option(src, v, label)).join('') + '</select></label>';
    h += src === 'mal'
      ? '<label class="ap-field"><span>List export <i>(.xml or .xml.gz)</i></span><input id="ap-list-file" type="file" accept=".xml,.gz"></label>' +
        `<p class="ap-help">${LC.file ? `${esc(LC.file.name)}: ${LC.file.ids.length} anime` : 'Export your list at myanimelist.net/panel.php?go=export.'}</p>`
      : `<label class="ap-field"><span>${LIST_SOURCES[src]} username</span><input id="ap-list-user" value="${esc(LC.user)}" ` +
        'spellcheck="false" autocomplete="off"></label>';
    h += `<button id="ap-list-go" class="ap-btn ap-block" type="button"${LC.busy ? ' disabled' : ''}>${LC.busy ? 'Checking…' : 'Check list'}</button>`;
    if (LC.busy && LC.note) h += `<p class="ap-help">${esc(LC.note)}</p>`;
    if (LC.error) h += note('warn', LC.error);
    if (LC.result) h += listResultHtml();
    h += '<p class="ap-help">Counts Watching, Completed, On Hold and Dropped anime (not Planning). Songs come from ' +
      'AnisongDB, genres and scores from AniList, so a borderline song can sit differently in AMQ.</p>';
    const count = LC.result ? impossibleChecks().filter(x => !S.data || (!S.checked.has(x.c.id) && songSource() === 'own_list')).length : undefined;
    return section('list', 'List check', h, count);
  }
  function logSection() {
    const chatSelect = '<label class="ap-inline">Show in AMQ chat <select id="ap-chat">' +
      option(S.chatMode, 'mine', 'my items, hints, chat') + option(S.chatMode, 'all', 'everything') +
      option(S.chatMode, 'off', 'nothing') + '</select></label>';
    const lines = S.logHtml.map(l => `<div>${l}</div>`).join('') || '<div class="ap-dim">Nothing yet.</div>';
    return section('log', 'Log', `<div id="ap-log" class="ap-log">${lines}</div>` + chatSelect +
      '<p class="ap-help">Type <code>/ap help</code> in AMQ chat for commands.</p>');
  }
  function backupSection() {
    return section('backup', 'Backup', '<textarea id="ap-backup" rows="3" spellcheck="false" ' +
      'placeholder="Export puts your progress here. Paste an export here to import it."></textarea>' +
      '<div class="ap-btns"><button id="ap-export" class="ap-btn" type="button">Export</button>' +
      '<button id="ap-import" class="ap-btn" type="button">Import</button></div>' +
      '<p class="ap-help">Carries progress and unsent checks to another browser when the server is unreachable.</p>');
  }
  /** Wires the panel's buttons and selects after each render. */
  function bindPanel() {
    const $ = sel => body.querySelector(sel);
    const on = (sel, event, fn) => { const el = $(sel); if (el) el[event] = () => fn(el); };
    const go = () => connect($('#ap-url').value, $('#ap-slot').value, $('#ap-pw').value);
    on('#ap-go', 'onclick', go);
    for (const sel of ['#ap-url', '#ap-slot', '#ap-pw']) {
      const el = $(sel);
      if (el) el.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } };
    }
    on('#ap-close', 'onclick', () => { panel.style.display = 'none'; });
    on('#ap-dc', 'onclick', () => { disconnect(); say('Disconnected.'); });
    on('#ap-lobby', 'onclick', () => applyLobby());
    on('#ap-focus', 'onclick', () => applyFocus());
    on('#ap-export', 'onclick', () => { $('#ap-backup').value = exportState(); say('Exported to the Backup box. Copy it from there.'); });
    on('#ap-import', 'onclick', () => { const text = $('#ap-backup').value; $('#ap-backup').value = ''; say(importState(text)); });
    on('#ap-chat', 'onchange', el => { S.chatMode = el.value; save('chat', el.value); });
    on('#ap-scout', 'onchange', el => { S.scoutMode = el.value; save('scout', el.value); render(); });
    body.querySelectorAll('[data-hint]').forEach(b => { b.onclick = () => hintItem(b.dataset.hint); });
    on('#ap-list-src', 'onchange', el => { LC.source = el.value; LC.error = ''; save('list_source', el.value); render(); });
    on('#ap-list-user', 'oninput', el => { LC.user = el.value; });
    const user = $('#ap-list-user');
    if (user) user.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); runListCheck(); } };
    on('#ap-list-go', 'onclick', () => runListCheck());
    on('#ap-list-out', 'onfocus', el => el.select());
    on('#ap-list-file', 'onchange', async el => {
      const f = el.files && el.files[0];
      if (!f) return;
      try {
        const ids = malExportIds(await readExport(f));
        LC.file = { name: f.name, ids };
        LC.error = ids.length ? '' : 'No anime outside Plan to Watch in that file.';
      } catch (e) {
        LC.error = `Can't read that file: ${(e && e.message) || e}`;
      }
      render();
    });
  }
  /** What is typed into the panel's boxes, which one has focus and where the log is scrolled, so that a re-render
   *  (every log line triggers one) keeps a half-typed address, password or pasted backup. Returns the restorer. */
  function keepTyping() {
    // not file inputs (their value can't be set) or read-only boxes (their text is the panel's, not typed)
    const values = [...body.querySelectorAll('input, textarea')].filter(el => el.id && el.type !== 'file' && !el.readOnly)
      .map(el => [el.id, el.value]);
    const act = document.activeElement;
    const focus = act && act.id && body.contains(act) ? [act.id, act.selectionStart, act.selectionEnd] : null;
    const log = body.querySelector('#ap-log');
    // null: follow the newest line; otherwise keep the place someone scrolled back to
    const logTop = log && log.scrollTop + log.clientHeight < log.scrollHeight - 4 ? log.scrollTop : null;
    return () => {
      const $ = id => body.querySelector('#' + id);
      for (const [id, v] of values) { const el = $(id); if (el) el.value = v; }
      const el = focus && $(focus[0]);
      if (el) { el.focus(); try { el.setSelectionRange(focus[1], focus[2]); } catch (e) { /* not a text box */ } }
      const newLog = $('ap-log');
      if (newLog) newLog.scrollTop = logTop === null ? newLog.scrollHeight : logTop;
    };
  }
  function render() {
    if (btn) { const [state, label] = connState(); btn.dataset.state = state; btn.title = `Archipelago: ${label}`; }
    if (!body || panel.style.display !== 'block') return;
    const before = JSON.stringify(openState);
    body.querySelectorAll('details').forEach(d => { openState[d.dataset.id] = d.open; });
    if (JSON.stringify(openState) !== before) save('open', openState);
    const restore = keepTyping();
    const live = S.connected || S.offline;
    body.innerHTML = headHtml() + '<div class="ap-main">' +
      (live ? statusHtml() + guideSection() + nextSection() + hintsSection() + checksSection() : loginHtml()) +
      listSection() + logSection() + (S.data ? backupSection() : '') + '</div>';
    restore();
    bindPanel();
  }

  // ---------- boot ----------
  window.AMQAP = { state: S, connect, disconnect, handle, onAnswerResults, onQuizOver, onQuizReady, extractSong, extractOwn,
    lobbyGuide, lobbyWish, lobbySettingsFor, applyLobby, apCommand, stageLock, scoutLabel, focusWish, nextUp, applyFocus,
    missingUnlocks, missingNeeds, hintItem, exportState, importState, useLinerNotes, listState: LC, everyListCheck,
    runListCheck, listProfile, listFit, impossibleChecks, malExportIds,
    open: () => { panel.style.display = 'block'; render(); } };
  const wait = setInterval(() => {
    if (typeof Listener === 'undefined' || !document.body) return;
    clearInterval(wait);
    buildUi();
    const listen = (name, fn) => {
      try { new Listener(name, fn).bindListener(); } catch (e) { console.error('[AMQ-AP] cannot bind', name, e); }
    };
    listen('answer results', p => { try { onAnswerResults(p); } catch (e) { console.error('[AMQ-AP]', e); } });
    listen('quiz ready', onQuizReady);
    listen('play next song', onSongStart); // AMQ resets volume per song, so this also re-asserts the mute trap
    listen('quiz over', onQuizOver);
    listen('guess phase over', onGuessOver);
    hookChatInput(apCommand);
    hookAnswerInput(() => { S.lastSubmit = Date.now(); });
    let lastEcho = { text: null, at: 0 }; // both chat events can carry the same message; never spend a hint twice
    const fromChat = p => ownChatCommands(p).forEach(text => {
      if (text === lastEcho.text && Date.now() - lastEcho.at < 3000) return;
      lastEcho = { text, at: Date.now() };
      apCommand(text);
    });
    listen('game chat update', fromChat);
    listen('Game Chat Message', fromChat);
  }, 500);
})();
