/**
 * Canonical Module Registry for Bomb 2.0
 * Central metadata for all 34 game modules + documentation tabs:
 * navigation, fuzzy search aliases, categories, OCR capabilities, and lazy initializers.
 */
(function () {
  'use strict';

  const CATEGORIES = [
    { id: 'all',     label: 'All',             icon: '◈' },
    { id: 'wires',   label: 'Wires & Circuits', icon: '⚡' },
    { id: 'words',   label: 'Words & Text',     icon: 'Aa' },
    { id: 'signals', label: 'Signals & Audio',  icon: '◎' },
    { id: 'puzzles', label: 'Visual & Grids',   icon: '▦' },
    { id: 'guides',  label: 'Manual & Info',    icon: '▤' }
  ];

  const MODULES = [
    {
      id: 'maze', sectionId: 'solverSection', name: 'Maze Solver', shortName: 'Maze (8×8)',
      icon: '🔲', category: 'puzzles', initFn: null, ocr: 'Dots & Walls Image',
      aliases: ['maze', 'labyrinth', 'wasd', 'dots', 'multi maze', 'grid'],
      desc: 'Single & Multi-Maze shortest path solver from Dots + Walls screenshots.'
    },
    {
      id: 'venn', sectionId: 'vennSection', name: 'Venn Diagram', shortName: 'Diagram',
      icon: '⭕', category: 'words', initFn: 'initVennModule', ocr: 'Venn Image',
      aliases: ['venn', 'diagram', 'set', 'sets', 'union', 'intersection', 'shaded'],
      desc: '2-circle & 3-circle shaded/unshaded set notation reader and interactive builder.'
    },
    {
      id: 'logic', sectionId: 'logicSection', name: 'Logic Solver', shortName: 'Logic',
      icon: '⚖️', category: 'words', initFn: 'initLogicModule', ocr: 'Stage Screenshot',
      aliases: ['logic', 'boolean', 'propositional', 'alpha', 'beta', 'gamma', 'delta', 'truth'],
      desc: 'Evaluates 4+1 boolean logic stages with per-stage screenshot OCR and scratchpad.'
    },
    {
      id: 'morse', sectionId: 'morseSection', name: 'Morse Code', shortName: 'Morse (GIF)',
      icon: '📻', category: 'signals', initFn: 'initMorseModule', ocr: 'GIF / Video Blinker',
      aliases: ['morse', 'gif', 'video', 'blink', 'frequency', 'mhz', 'radio'],
      desc: 'Tracks blinking lights in GIFs/videos and decodes Forward, Backward & Swapped words.'
    },
    {
      id: 'switches', sectionId: 'switchesSection', name: 'Switches', shortName: 'Switches',
      icon: '🎚️', category: 'wires', initFn: 'initSwitchesModule', ocr: 'Switches Image',
      aliases: ['switches', 'toggle', 'forbidden', 'flip', 'led'],
      desc: 'Safe BFS pathfinder across 5 switches avoiding forbidden configurations.'
    },
    {
      id: 'search', sectionId: 'searchSection', name: 'Word Search', shortName: 'Search (5×5)',
      icon: '🔍', category: 'words', initFn: 'initSearchModule', ocr: 'Grid OCR + Tesseract',
      aliases: ['search', 'word search', '5x5', 'grid', 'words'],
      desc: 'Reads 5×5 letter grids across 8 directions against the bomb word bank.'
    },
    {
      id: 'knobs', sectionId: 'knobsSection', name: 'Knobs', shortName: 'Knobs',
      icon: '🎛️', category: 'signals', initFn: 'initKnobsModule', ocr: 'Manual + LEDs Image',
      aliases: ['knobs', 'needy', 'leds', '12 leds', 'up down left right', 'rotary'],
      desc: 'Reads dynamic per-game Knobs manual & LEDs for Odd/Even disarmed directions.'
    },
    {
      id: 'memory', sectionId: 'memorySection', name: 'Memory', shortName: 'Memory',
      icon: '🧠', category: 'words', initFn: 'initMemoryModule', ocr: 'Module Screenshot',
      aliases: ['memory', 'stages', 'position', 'label', 'recall'],
      desc: '5-stage Memory tracker with screenshot OCR, editable rules, and history recall.'
    },
    {
      id: 'password', sectionId: 'passwordSection', name: 'Password', shortName: 'Password',
      icon: '🔑', category: 'words', initFn: 'initPasswordModule', ocr: 'Dials Image',
      aliases: ['password', 'dials', '5 letters', 'wheels'],
      desc: '5-dial Password word filter with screenshot row reading.'
    },
    {
      id: 'piano', sectionId: 'pianoSection', name: 'Piano Keys', shortName: 'Piano',
      icon: '🎹', category: 'signals', initFn: 'initPianoModule', ocr: 'Staff Image',
      aliases: ['piano', 'music', 'notes', 'staff', 'clef', 'interval', 'chord'],
      desc: 'Reads musical staff clef, notes & key signature to output interval & frequency.'
    },
    {
      id: 'button', sectionId: 'buttonSection', name: 'The Button', shortName: 'The Button',
      icon: '🔘', category: 'signals', initFn: 'initButtonModule', ocr: 'Button Image',
      aliases: ['button', 'hold', 'press', 'detonate', 'abort', 'countdown', 'checklist'],
      desc: 'Dynamic checklist evaluator with button screenshot vision & conditional branches.'
    },
    {
      id: 'whos', sectionId: 'whosSection', name: "Who's on First", shortName: "Who's on First",
      icon: '❓', category: 'words', initFn: 'initWhosModule', ocr: 'Module Image',
      aliases: ['whos', 'who', 'wof', 'first', 'display', 'buttons'],
      desc: 'Two-step display & button priority solver with dynamic rules & screenshot OCR.'
    },
    {
      id: 'wires', sectionId: 'wiresSection', name: 'Wire Sequences', shortName: 'Wire Seq',
      icon: '🧵', category: 'wires', initFn: 'initWiresModule', ocr: 'Manual Image',
      aliases: ['wire seq', 'wire sequences', '1ra', 'red blue black', 'panels', 'stages'],
      desc: '5-panel cumulative wire occurrence solver with fast shorthand input & manual reader.'
    },
    {
      id: 'circuit', sectionId: 'circuitSection', name: 'Circuit', shortName: 'Circuit',
      icon: '🔌', category: 'wires', initFn: 'initCircuitModule', ocr: 'Legend + Circuit Image',
      aliases: ['circuit', 'resistor', 'ohms', 'resistance', 'terminals', 'legend'],
      desc: 'Exact nodal circuit resistance solver with colour legend & resistor vision.'
    },
    {
      id: 'nqueen', sectionId: 'nqueenSection', name: 'N-Queen & Star Battle', shortName: 'Queens (8×8)',
      icon: '👑', category: 'puzzles', initFn: 'initNQueenModule', ocr: 'Board Crop + OCR',
      aliases: ['nqueen', 'n-queen', 'queens', 'star battle', '8x8', '10x10', 'crown'],
      desc: 'Color-region Queens & Star Battle solver with auto-crop OCR, hints, and test mode.'
    },
    {
      id: 'complexwires', sectionId: 'complexWiresSection', name: 'Complex Wires', shortName: 'Complex Wires',
      icon: '🕸️', category: 'wires', initFn: 'initComplexWiresModule', ocr: 'Diagram + Wires Image',
      aliases: ['complex', 'cw', 'complicated wires', 'star', 'led', 'venn wires'],
      desc: '4-ellipse Complex Wires engine with diagram OCR, wire vision, and edgework rules.'
    },
    {
      id: 'chess', sectionId: 'chessSection', name: 'Chess (8×8)', shortName: 'Chess (8×8)',
      icon: '♟️', category: 'puzzles', initFn: 'initChessModule', ocr: 'White & Black Boards',
      aliases: ['chess', 'stockfish', 'fen', 'checkmate', 'blunder', 'board'],
      desc: 'Dual-board White/Black chess vision merged into Stockfish best-move analysis.'
    },
    {
      id: 'mines', sectionId: 'minesweeperSection', name: 'Minesweeper', shortName: 'Mines (8×10)',
      icon: '💣', category: 'puzzles', initFn: 'initMinesweeperModule', ocr: '8×10 Grid Image',
      aliases: ['mines', 'minesweeper', '8x10', 'safe', 'flag'],
      desc: 'Iterative 8×10 CSP & probability solver tracking newly safe squares each round.'
    },
    {
      id: 'symbols', sectionId: 'symbolsSection', name: 'Symbols', shortName: 'Symbols',
      icon: 'Ψ', category: 'puzzles', initFn: 'initSymbolsModule', ocr: 'Ref Grids + Keypad',
      aliases: ['symbols', 'keypad', 'omega', 'psi', 'glyphs', '5x5'],
      desc: 'Counts symbols across 1–3 reference grids/strips and sorts the 4-button keypad.'
    },
    {
      id: 'limbo', sectionId: 'limboSection', name: 'Limbo', shortName: 'Limbo (GIF)',
      icon: '🗝️', category: 'puzzles', initFn: 'initLimboModule', ocr: 'Swap GIF',
      aliases: ['limbo', 'keys', 'gif', 'shuffle', 'swap', 'glow'],
      desc: 'Follows the glowing key through every swap in a Limbo GIF to its final color.'
    },
    {
      id: 'pipes', sectionId: 'pipesSection', name: 'Pipes', shortName: 'Pipes',
      icon: '🟩', category: 'puzzles', initFn: 'initPipesModule', ocr: 'Coloured Pipes Image',
      aliases: ['pipes', 'rotate', 'clockwise', 'anticlockwise', 'network'],
      desc: 'Solves colour-grouped pipe rotations for both clockwise & anticlockwise bombs.'
    },
    {
      id: 'astrology', sectionId: 'astrologySection', name: 'Astrology', shortName: 'Astrology',
      icon: '✨', category: 'puzzles', initFn: 'initAstrologyModule', ocr: 'Sky Map + Defuser',
      aliases: ['astrology', 'stars', 'constellations', 'sky map', 'quadrant'],
      desc: 'Sky map & star-list constellation matcher with star counting & glyph vision.'
    },
    {
      id: 'hangman', sectionId: 'hangmanSection', name: 'Hangman', shortName: 'Hangman',
      icon: '🪢', category: 'words', initFn: 'initHangmanModule', ocr: 'Blanks Screenshot',
      aliases: ['hangman', 'word', 'guess', 'blanks', 'letters'],
      desc: 'Minimax Hangman letter picker with screenshot reading & self-learning glyphs.'
    },
    {
      id: 'simons', sectionId: 'simonsSection', name: 'Simon Says', shortName: 'Simon Says',
      icon: '🔴', category: 'signals', initFn: 'initSimonsModule', ocr: 'Flash GIF + Manual',
      aliases: ['simon', 'simons', 'simon says', 'flash', 'gif', 'vowel'],
      desc: 'Multi-stage GIF flash decoder & dynamic manual table for Odd/Even sequences.'
    },
    {
      id: 'rubiks', sectionId: 'rubiksSection', name: "Rubik's Cube", shortName: "Rubik's Cube",
      icon: '🧊', category: 'puzzles', initFn: 'initRubiksModule', ocr: 'Cube Image',
      aliases: ['rubik', 'rubiks', 'cube', 'stickers', '3x3'],
      desc: 'Reads 27 visible cube stickers and finds the shortest move sequence.'
    },
    {
      id: 'blackjack', sectionId: 'blackjackSection', name: 'Blackjack', shortName: 'Blackjack',
      icon: '🃏', category: 'puzzles', initFn: 'initBlackjackModule', ocr: 'Cards Screenshot',
      aliases: ['blackjack', '21', 'cards', 'hit', 'stand', 'dealer'],
      desc: 'Reads your cards & dealer up-card with rank learning for Hit/Stand advice.'
    },
    {
      id: 'batteries', sectionId: 'batteriesSection', name: 'Batteries', shortName: 'Batteries',
      icon: '🔋', category: 'wires', initFn: 'initBatteriesModule', ocr: 'Table + Batteries',
      aliases: ['batteries', 'battery', 'volts', 'timer', 'disarm order', '9v'],
      desc: 'Reads battery table & bomb batteries with live synced 8:00 timer windows.'
    },
    {
      id: 'wireplace', sectionId: 'wireplaceSection', name: 'Wire Placement', shortName: 'Wire Placement',
      icon: '〰️', category: 'wires', initFn: 'initWireplaceModule', ocr: 'Table + Board',
      aliases: ['wire placement', 'wireplace', 'c3', '4x4', 'a1'],
      desc: 'Reads 4×4 wire board & dynamic C3 lookup table to highlight wires to cut.'
    },
    {
      id: 'laundry', sectionId: 'laundrySection', name: 'Laundry', shortName: 'Laundry',
      icon: '🧺', category: 'words', initFn: 'initLaundryModule', ocr: 'Manual + Load Image',
      aliases: ['laundry', 'wash', 'dry', 'iron', 'bleach', 'care', 'clothes'],
      desc: 'Reads game formulas & load screenshot/message for exact Wash/Dry/Iron/Care presses.'
    },
    {
      id: 'battleship', sectionId: 'battleshipSection', name: 'Battleship', shortName: 'Battleship',
      icon: '🚢', category: 'puzzles', initFn: 'initBattleshipModule', ocr: null,
      aliases: ['battleship', 'ships', 'fleet', 'hit', 'miss', '6x6'],
      desc: 'Exact probability analyzer for 6×6 Battleship fleets with hit/miss tracking.'
    },
    {
      id: 'bluescreen', sectionId: 'bluescreenSection', name: 'Bluescreen', shortName: 'Bluescreen',
      icon: '🟦', category: 'signals', initFn: 'initBluescreenModule', ocr: 'Crash Image',
      aliases: ['bluescreen', 'blue screen', 'bsod', 'crash', 'error', 'power cycle', 'needy'],
      desc: 'Needy Bluescreen crash solver: reads 4-digit error & crash counts to find the module to power cycle.'
    },
    {
      id: 'balance', sectionId: 'balanceSection', name: 'Balance', shortName: 'Balance',
      icon: '⚖️', category: 'words', initFn: 'initBalanceModule', ocr: 'Equation Image',
      aliases: ['balance', 'chemistry', 'chemical', 'equation', 'stoichiometry', 'formula', 'coefficients'],
      desc: 'Exact chemical equation balancer with subscript OCR cleanup and atom-tally check.'
    },
    {
      id: 'echo', sectionId: 'echoSection', name: 'Echo', shortName: 'Echo',
      icon: '🔁', category: 'words', initFn: 'initEchoModule', ocr: 'Word Image',
      aliases: ['echo', 'pairs', '10 stages', 'word pair'],
      desc: '10-stage Echo lookup matching shown words against helper word pairs with OCR.'
    },
    {
      id: 'simplewires', sectionId: 'simpleWiresSection', name: 'Simple Wires', shortName: 'Wires (3–6)',
      icon: '〰️', category: 'wires', initFn: 'initSimpleWiresModule', ocr: 'Wires Image',
      aliases: ['wires', 'simple wires', 'cut wire', 'red blue yellow white black', '3 wires', '6 wires'],
      desc: '3–6 colored wires solver with pixel color detection, serial checks, and rule manual.'
    },
    {
      id: 'help', sectionId: 'helpSection', name: 'Defusal Manual & Help', shortName: 'Manual / Help',
      icon: '📘', category: 'guides', initFn: null, ocr: null,
      aliases: ['help', 'guide', 'manual', 'docs', 'shortcuts', 'tips'],
      desc: 'Searchable reference guide covering all 34 modules, shortcuts, and workflows.'
    },
    {
      id: 'about', sectionId: 'aboutSection', name: 'About & Setup', shortName: 'About',
      icon: 'ℹ️', category: 'guides', initFn: null, ocr: null,
      aliases: ['about', 'info', 'architecture', 'multiplayer'],
      desc: 'System overview, multiplayer room guide, and keyboard reference.'
    }
  ];

  const BY_SECTION = {};
  const BY_ID = {};
  MODULES.forEach((m) => {
    BY_SECTION[m.sectionId] = m;
    BY_ID[m.id] = m;
  });

  function scoreToken(mod, tok) {
    const cleanTok = tok.replace(/[^a-z0-9]/g, '');
    const name = mod.name.toLowerCase();
    const short = mod.shortName.toLowerCase();
    const id = mod.id.toLowerCase();
    const nameCompact = name.replace(/[^a-z0-9]/g, '');
    const shortCompact = short.replace(/[^a-z0-9]/g, '');

    if (name === tok || short === tok || id === tok || (cleanTok && (nameCompact === cleanTok || shortCompact === cleanTok))) return 1000;
    if (name.startsWith(tok) || short.startsWith(tok) || (cleanTok && nameCompact.startsWith(cleanTok))) return 800;
    if (name.includes(tok) || short.includes(tok) || (cleanTok && nameCompact.includes(cleanTok))) return 600;

    let bestAlias = 0;
    for (const rawAlias of mod.aliases) {
      const alias = rawAlias.toLowerCase();
      const aliasCompact = alias.replace(/[^a-z0-9]/g, '');
      if (alias === tok || (cleanTok && aliasCompact === cleanTok)) bestAlias = Math.max(bestAlias, 750);
      else if (alias.startsWith(tok) || (cleanTok && aliasCompact.startsWith(cleanTok))) bestAlias = Math.max(bestAlias, 550);
      else if (alias.includes(tok) || (cleanTok && aliasCompact.includes(cleanTok))) bestAlias = Math.max(bestAlias, 400);
    }
    if (bestAlias > 0) return bestAlias;

    if (mod.category.toLowerCase().includes(tok) || mod.desc.toLowerCase().includes(tok)) return 250;

    // Word-initials acronym match (e.g. "wof" -> "Who's on First", "cw" -> "Complex Wires")
    const initials = name.split(/[\s-]+/).map((w) => w[0] || '').join('');
    if (cleanTok.length >= 2 && initials.startsWith(cleanTok)) return 350;

    // Ordered subsequence match on name
    let qi = 0;
    for (let i = 0; i < name.length && qi < tok.length; i++) {
      if (name[i] === tok[qi]) qi++;
    }
    return qi === tok.length ? 150 : 0;
  }

  function fuzzyScore(mod, query) {
    if (!query) return 1;
    const q = query.toLowerCase().trim();
    if (!q) return 1;
    const direct = scoreToken(mod, q);
    const tokens = q.split(/\s+/).filter(Boolean);
    if (tokens.length <= 1) return direct;

    let total = direct;
    for (const tok of tokens) {
      const s = scoreToken(mod, tok);
      if (s <= 0) return 0;
      total += s;
    }
    return Math.round(total / tokens.length) + (direct ? 200 : 0);
  }

  window.BombRegistry = {
    CATEGORIES,
    MODULES,
    BY_SECTION,
    BY_ID,
    fuzzyScore
  };
})();
