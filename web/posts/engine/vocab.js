// Pantheon engine: the shared vocabulary (pure data and small functions, no file or network access).
// What it is for: the one place the page looks up a game word of a fixed kind (polarity, Focus school, rarity, mission
// type, faction, syndicate, currency, valence): its code, the name a player reads, its mark and its picture. Every
// other file asks here instead of keeping a list of its own. It sends nothing and reads nothing.
// The source is app/data/vocab.json, which the helper reads too (helper/Pantheon.Vocab.psm1). The engine test page
// opens over file:// and cannot fetch, so the data is copied in below by tools/data/Write-Vocab.ps1; the suite fails
// when the copy and the file differ. Edit vocab.json, then run that script.
// What it refuses: to guess. A spelling that matches no code, name or alias gives null.
'use strict';

(function (global) {
  // VOCAB-DATA-BEGIN (written by tools/data/Write-Vocab.ps1 from app/data/vocab.json; do not edit by hand)
  const DATA = {
    "_what": "Pantheon's shared vocabulary: the one list of each kind of game word (polarity, Focus school, rarity, mission type, faction, syndicate, currency, valence). The page (app/js/engine/vocab.js, a copy written by tools/data/Write-Vocab.ps1) and the helper (helper/Pantheon.Vocab.psm1) read this file; nothing else keeps its own list. Each entry: code (the game's own word, what stores keep), name (what a player reads), mark (a short sign where the page has no picture), pic (a file under app/img, or null), aliases (other spellings sources use; matched with case and accents folded).",
    "_sources": {
      "polarity": "DE's Public Export (ExportUpgrades polarity codes); names and pictures as the game's Arsenal shows them, the pictures from the WARFRAME Wiki (app/img/core/sources.json); Overframe's numbers read off overframe.gg's build page 2026-12-04 (app/js/engine/overframe.js) [V]",
      "focusSchool": "DE's Public Export (ExportFocusUpgrades: each way's polarity and /Lotus/Upgrades/Focus/<Path>/ folder) [V]; names as the game shows them",
      "rarity": "DE's Public Export (ExportUpgrades rarity codes) [V]; the card looks as app/js/pictures.js cuts them",
      "missionType": "WFCD warframe-worldstate-data data/missionTypes.json, read 2026-12-04 [S]; Exterminate as the Star Chart words it; MT_ARENA, MT_ARMAGEDDON, MT_COUNTER_INTEL, MT_ENDLESS_EXTERMINATION, MT_VAULTS from the owner's mission review 2026-12-08 (WFHelper's list checked against the wiki); MT_SALVAGE is Ayatan Treasure Hunt and MT_TAU_WAR The Perita Rebellion (the owner); MT_JUNCTION, MT_ENDLESS_DUVIRI, MT_OFFERING, MT_PVPVE and MT_PAINT_FLOOD as the game's own text names them (warframe-public-export-plus 0.6.15, read 2026-12-27) [V]; dropName: the name drops.warframestat.us gives the mode, where it differs",
      "faction": "WFCD warframe-worldstate-data data/factionsData.json, read 2026-12-04 [S]; FC_MITW is The Murmur (the owner); emblems: DE's picture list, /Lotus/Types/StoreItems/AvatarImages/Factions/GlyphFaction<emblem> [V]",
      "syndicate": "DE's affiliation tags as the account file writes them [V]; names as the game's Syndicates screen shows them (app/data/wiki/standing.json, the WARFRAME Wiki's Syndicates page, read 2026-11-27 [S]); pictures app/img/syndicates (its sources.json); emblem: the game id of the syndicate's own emblem, DE's picture list (the six relay syndicates' first sigil; Cephalon Simaris has none and keeps his glyph; the owner, 2026-11-27)",
      "currency": "the account file's currency fields (RegularCredits, PremiumCredits, FusionPoints) [V]; shop prices as app/data/wiki/shops.json writes them (the WARFRAME Wiki's shop pages) [S]",
      "shardColour": "the Archon shards' colours as the game names them; the account file's codes (ACC_RED ...) as AlecaFrame's file writes them [V]; Tauforged is a flag, not a colour",
      "relicEra": "a relic's era from the T<n> of its game path (T1VoidProjection...): Lith to Omnia, as DE's export names the relics [V]",
      "relicRefinement": "a relic's refinement from the end of its game path (...Bronze ... Platinum) and the names the game shows (Intact ... Radiant) [V]",
      "marketOrder": "warframe.market's order types (its API's order_type), from its public API's documented values, not yet checked against a live answer",
      "marketPlatform": "warframe.market's platforms (its API's platform values and Platform header), as above; mobile is not certain",
      "marketStatus": "warframe.market's player status (its API's user.status), as above",
      "_credits": "Höllars (Höllvania) and Bits (the Fornax Alliance) are Credits by a place's own name: one balance (DE's Update 38 and 45 notes; the owner confirmed it 2026-12-24); Chips are their own currency",
      "_currencyWord": "a currency marked spelledAsCode (standing, credits) is written as its code wherever a shop table, the game's log or a file wrote it (\"Standing\", \"Credits\"); every other currency keeps the name its source wrote (PantheonVocab.currencyWord, ConvertTo-PantheonCurrencyWord, tools/data/update_vendor_table.py)",
      "valence": "DE's InnateDamage mods (the seven elements a Kuva, Tenet or Coda weapon can carry) [V]; the account file's short forms (Rad, Freeze, Elec, Mag) as AlecaFrame's file writes them [V]"
    },
    "damage": {
      "_what": "The damage types (app/js/engine/damage.js builds every list and rule from these; the helper reads them here). slots: DE's damagePerShot order (0-8 and 12 checked against single-element weapons; the rest DE's usual order). combine: two primary elements (names in alphabetical order) make one combined element. tauCombine: a Tau mod with a physical mod (Update 45: Tau notes, warframe.com/en/patch-notes/pc/45-0-0, read 2026-12-11) [V].",
      "slots": ["Impact", "Puncture", "Slash", "Heat", "Cold", "Electricity", "Toxin", "Blast", "Radiation", "Gas", "Magnetic", "Viral", "Corrosive", "Void", "Tau", "Cinematic", "ShieldDrain", "HealthDrain", "EnergyDrain", "True"],
      "physical": ["Impact", "Puncture", "Slash"],
      "primary": ["Heat", "Cold", "Electricity", "Toxin"],
      "combined": ["Blast", "Corrosive", "Gas", "Magnetic", "Radiation", "Viral"],
      "combine": { "Cold+Heat": "Blast", "Electricity+Heat": "Radiation", "Heat+Toxin": "Gas", "Cold+Electricity": "Magnetic", "Cold+Toxin": "Viral", "Electricity+Toxin": "Corrosive" },
      "tauCombine": { "Impact": "Bind", "Puncture": "Marrow", "Slash": "Rend" }
    },
    "polarity": [
      { "code": "AP_ATTACK", "name": "Madurai", "mark": "V", "pic": "core/polarity-madurai.svg", "pickable": true, "overframe": 1, "aliases": ["madurai", "attack"] },
      { "code": "AP_DEFENSE", "name": "Vazarin", "mark": "D", "pic": "core/polarity-vazarin.svg", "pickable": true, "overframe": 2, "aliases": ["vazarin", "defense"] },
      { "code": "AP_TACTIC", "name": "Naramon", "mark": "—", "pic": "core/polarity-naramon.svg", "pickable": true, "overframe": 3, "aliases": ["naramon", "tactic", "bar", "dash"] },
      { "code": "AP_POWER", "name": "Zenurik", "mark": "=", "pic": "core/polarity-zenurik.svg", "pickable": true, "overframe": 4, "aliases": ["zenurik", "power"] },
      { "code": "AP_WARD", "name": "Unairu", "mark": "R", "pic": "core/polarity-unairu.svg", "pickable": true, "overframe": 7, "aliases": ["unairu", "ward"] },
      { "code": "AP_PRECEPT", "name": "Penjaga", "mark": "Y", "pic": "core/polarity-penjaga.svg", "pickable": true, "overframe": 5, "aliases": ["penjaga", "precept"] },
      { "code": "AP_UMBRA", "name": "Umbra", "mark": "U", "pic": "core/polarity-umbra.svg", "pickable": true, "overframe": 8, "aliases": ["umbra"] },
      { "code": "AP_ANY", "name": "Universal", "mark": "✱", "pic": "core/polarity-any.svg", "pickable": true, "overframe": 9, "aliases": ["any", "omni", "aura", "universal aura"] },
      { "code": "AP_UNIVERSAL", "name": "", "mark": "", "pic": null, "pickable": false, "overframe": 0, "aliases": ["none", "no polarity"] }
    ],
    "focusSchool": [
      { "code": "Madurai", "name": "Madurai", "mark": "M", "pic": "core/focus-school-madurai.png", "polarity": "AP_ATTACK", "path": "Attack", "aliases": ["AP_ATTACK", "Attack"] },
      { "code": "Vazarin", "name": "Vazarin", "mark": "V", "pic": "core/focus-school-vazarin.png", "polarity": "AP_DEFENSE", "path": "Defense", "aliases": ["AP_DEFENSE", "Defense"] },
      { "code": "Naramon", "name": "Naramon", "mark": "N", "pic": "core/focus-school-naramon.png", "polarity": "AP_TACTIC", "path": "Tactic", "aliases": ["AP_TACTIC", "Tactic"] },
      { "code": "Zenurik", "name": "Zenurik", "mark": "Z", "pic": "core/focus-school-zenurik.png", "polarity": "AP_POWER", "path": "Power", "aliases": ["AP_POWER", "Power"] },
      { "code": "Unairu", "name": "Unairu", "mark": "U", "pic": "core/focus-school-unairu.png", "polarity": "AP_WARD", "path": "Ward", "aliases": ["AP_WARD", "Ward"] }
    ],
    "rarity": [
      { "code": "COMMON", "name": "Common", "mark": "C", "pic": null, "order": 1, "look": "bronze", "aliases": ["bronze"] },
      { "code": "UNCOMMON", "name": "Uncommon", "mark": "U", "pic": null, "order": 2, "look": "silver", "aliases": ["silver", "PECULIAR"] },
      { "code": "RARE", "name": "Rare", "mark": "R", "pic": null, "order": 3, "look": "gold", "aliases": ["gold", "AMALGAM"] },
      { "code": "LEGENDARY", "name": "Legendary", "mark": "L", "pic": null, "order": 4, "look": "legendary", "aliases": ["primed"] }
    ],
    "missionType": [
      { "code": "MT_ALCHEMY", "name": "Alchemy", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_ARENA", "name": "Arena", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_ARMAGEDDON", "name": "Void Armageddon", "mark": "", "pic": null, "aliases": ["Armageddon"] },
      { "code": "MT_ARTIFACT", "name": "Disruption", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_ASSASSINATION", "name": "Assassination", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_ASSAULT", "name": "Assault", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_CAPTURE", "name": "Capture", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_CONVOY_DEFENSE", "name": "Convoy Defense", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_CORRUPTION", "name": "Void Flood", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_COUNTER_INTEL", "name": "Deception", "mark": "", "pic": null, "aliases": ["Counter Intel"] },
      { "code": "MT_DEFENSE", "name": "Defense", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_DISRUPTION", "name": "Disruption", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_ENDLESS_CAPTURE", "name": "Legacyte Harvest", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_ENDLESS_EXTERMINATION", "name": "Sanctuary Onslaught", "mark": "", "pic": null, "aliases": ["Endless Extermination"] },
      { "code": "MT_EVACUATION", "name": "Defection", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_EXCAVATE", "name": "Excavation", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_EXTERMINATION", "name": "Exterminate", "mark": "", "pic": null, "aliases": ["Extermination"] },
      { "code": "MT_HIVE", "name": "Hive", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_INTEL", "name": "Spy", "mark": "", "pic": null, "aliases": ["Intel"] },
      { "code": "MT_LANDSCAPE", "name": "Free Roam", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_MOBILE_DEFENSE", "name": "Mobile Defense", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_PURIFY", "name": "Infested Salvage", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_PURSUIT", "name": "Pursuit", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_PVP", "name": "Conclave", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_RACE", "name": "Rush", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_RESCUE", "name": "Rescue", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_RETRIEVAL", "name": "Hijack", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_SABOTAGE", "name": "Sabotage", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_SALVAGE", "name": "Ayatan Treasure Hunt", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_SECTOR", "name": "Dark Sector", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_SURVIVAL", "name": "Survival", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_TAU_WAR", "name": "The Perita Rebellion", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_TERRITORY", "name": "Interception", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_VAULTS", "name": "Netracells", "mark": "", "pic": null, "aliases": ["Vaults"] },
      { "code": "MT_VOID_CASCADE", "name": "Void Cascade", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_INTERCEPTION", "name": "Interception", "mark": "", "pic": null, "endless": true, "note": "a guess kept in case; the game's code is MT_TERRITORY", "aliases": [] },
      { "code": "MT_RACKET", "name": "Racket", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_MAYHEM", "name": "Mayhem", "mark": "", "pic": null, "endless": true, "aliases": [] },
      { "code": "MT_HIGHWAY", "name": "Ringway", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_NIGHT_WALK", "name": "Nightwalk", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_DESCENT", "name": "The Descendia", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_ASCENSION", "name": "Ascension", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_RAILJACK", "name": "Railjack", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_JUNCTION", "name": "Junction", "mark": "", "pic": null, "aliases": ["Specter Junction", "Solar Rail Junction"] },
      { "code": "MT_ENDLESS_DUVIRI", "name": "The Circuit", "mark": "", "pic": null, "aliases": ["Endless Duviri"] },
      { "code": "MT_OFFERING", "name": "Shrine Defense", "mark": "", "pic": null, "aliases": ["Offering"] },
      { "code": "MT_PVPVE", "name": "Faceoff", "mark": "", "pic": null, "aliases": ["Pvpve"] },
      { "code": "MT_PAINT_FLOOD", "name": "Follie's Hunt", "mark": "", "pic": null, "aliases": ["Paint Flood"] },
      { "code": "MT_ANY", "name": "", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_GENERIC", "name": "", "mark": "", "pic": null, "aliases": [] },
      { "code": "MT_DEFAULT", "name": "", "mark": "", "pic": null, "aliases": [] }
    ],
    "faction": [
      { "code": "FC_GRINEER", "name": "Grineer", "mark": "G", "pic": null, "emblem": "Grineer", "aliases": ["grineer"] },
      { "code": "FC_CORPUS", "name": "Corpus", "mark": "C", "pic": null, "emblem": "Corpus", "aliases": ["corpus"] },
      { "code": "FC_INFESTATION", "name": "Infested", "mark": "I", "pic": null, "emblem": "Infested", "aliases": ["infestation", "infested", "infest"] },
      { "code": "FC_OROKIN", "name": "Corrupted", "mark": "C", "pic": null, "emblem": "Orokin", "aliases": ["orokin", "corrupted"] },
      { "code": "FC_SENTIENT", "name": "Sentient", "mark": "S", "pic": null, "emblem": null, "aliases": ["sentient"] },
      { "code": "FC_NARMER", "name": "Narmer", "mark": "N", "pic": null, "emblem": null, "aliases": ["narmer"] },
      { "code": "FC_MITW", "name": "The Murmur", "mark": "M", "pic": null, "emblem": "Murmur", "aliases": ["murmur", "the murmur"] },
      { "code": "FC_SCALDRA", "name": "Scaldra", "mark": "Sc", "pic": null, "emblem": "Scaldra", "aliases": ["scaldra"] },
      { "code": "FC_TECHROT", "name": "Techrot", "mark": "T", "pic": null, "emblem": "Techrot", "aliases": ["techrot"] },
      { "code": "FC_TENNO", "name": "Tenno", "mark": "", "pic": null, "emblem": null, "aliases": ["tenno"] },
      { "code": "Kuva", "name": "Kuva Grineer", "mark": "K", "pic": null, "emblem": "Kuva", "game": false, "note": "no world-state code of its own (FC_GRINEER); an emblem the wiki's enemy table names", "aliases": ["kuva", "kuva grineer"] },
      { "code": "Amalgam", "name": "Amalgam", "mark": "A", "pic": null, "emblem": "Amalgam", "game": false, "note": "an emblem the wiki's enemy table names", "aliases": ["amalgam"] },
      { "code": "FC_TAU_SENTIENT", "name": "Tau Sentient", "mark": "TS", "pic": null, "emblem": null, "aliases": [] },
      { "code": "FC_DAZANNAH", "name": "Sump Dazannah", "mark": "SD", "pic": null, "emblem": null, "aliases": [] },
      { "code": "FC_DUVIRI", "name": "Duviri", "mark": "Du", "pic": null, "emblem": null, "aliases": [] },
      { "code": "Deimos", "name": "Deimos Infested", "mark": "Di", "pic": null, "emblem": "Deimos", "game": false, "note": "an emblem the wiki's enemy table names", "aliases": ["deimos"] }
    ],
    "syndicate": [
      { "code": "SteelMeridianSyndicate", "name": "Steel Meridian", "mark": "SM", "pic": "syndicates/SteelMeridianSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilSteelMeridianA", "aliases": ["SteelMeridian"] },
      { "code": "ArbitersSyndicate", "name": "Arbiters of Hexis", "mark": "AH", "pic": "syndicates/ArbitersSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilArbitersOfHexisA", "aliases": ["Arbiters", "ArbitersOfHexis"] },
      { "code": "CephalonSudaSyndicate", "name": "Cephalon Suda", "mark": "CS", "pic": "syndicates/CephalonSudaSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilCephalonSudaA", "aliases": ["CephalonSuda", "Suda"] },
      { "code": "PerrinSyndicate", "name": "The Perrin Sequence", "mark": "PS", "pic": "syndicates/PerrinSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilPerrinSequenceA", "aliases": ["Perrin", "PerrinSequence", "Perrin Sequence"] },
      { "code": "RedVeilSyndicate", "name": "Red Veil", "mark": "RV", "pic": "syndicates/RedVeilSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilRedVeilA", "aliases": ["RedVeil"] },
      { "code": "NewLokaSyndicate", "name": "New Loka", "mark": "NL", "pic": "syndicates/NewLokaSyndicate.png", "relay": true, "emblem": "/Lotus/Upgrades/Skins/Sigils/SyndicateSigilNewLokaA", "aliases": ["NewLoka"] },
      { "code": "CetusSyndicate", "name": "Ostron", "mark": "Os", "pic": "syndicates/CetusSyndicate.png", "aliases": ["Ostrons", "Cetus"] },
      { "code": "QuillsSyndicate", "name": "The Quills", "mark": "Qu", "pic": "syndicates/QuillsSyndicate.png", "aliases": ["Quills"] },
      { "code": "SolarisSyndicate", "name": "Solaris United", "mark": "SU", "pic": "syndicates/SolarisSyndicate.png", "aliases": ["Solaris"] },
      { "code": "VoxSyndicate", "name": "Vox Solaris", "mark": "VS", "pic": "syndicates/VoxSyndicate.png", "aliases": ["Vox"] },
      { "code": "VentKidsSyndicate", "name": "Ventkids", "mark": "VK", "pic": "syndicates/VentKidsSyndicate.png", "aliases": ["VentKids"] },
      { "code": "EntratiSyndicate", "name": "Entrati", "mark": "En", "pic": "syndicates/EntratiSyndicate.png", "aliases": [] },
      { "code": "NecraloidSyndicate", "name": "Necraloid", "mark": "Ne", "pic": "syndicates/NecraloidSyndicate.png", "aliases": [] },
      { "code": "ZarimanSyndicate", "name": "The Holdfasts", "mark": "Ho", "pic": "syndicates/ZarimanSyndicate.png", "aliases": ["Holdfasts", "Zariman"] },
      { "code": "EntratiLabSyndicate", "name": "Cavia", "mark": "Ca", "pic": "syndicates/EntratiLabSyndicate.png", "aliases": [] },
      { "code": "HexSyndicate", "name": "The Hex", "mark": "Hx", "pic": "syndicates/HexSyndicate.png", "aliases": ["Hex"] },
      { "code": "TauFornaxSyndicate", "name": "Fornax Alliance", "mark": "FA", "pic": null, "aliases": [] },
      { "code": "HighMoonSyndicate", "name": "Cleaving Glaive", "mark": "CG", "pic": null, "aliases": [] },
      { "code": "ConclaveSyndicate", "name": "Conclave", "mark": "Co", "pic": "syndicates/ConclaveSyndicate.png", "aliases": [] },
      { "code": "LibrarySyndicate", "name": "Cephalon Simaris", "mark": "Si", "pic": "syndicates/LibrarySyndicate.png", "emblem": "/Lotus/Types/StoreItems/AvatarImages/ImageCephalonSimaris", "aliases": ["Simaris"] },
      { "code": "KahlSyndicate", "name": "Kahl's Garrison", "mark": "KG", "pic": "syndicates/KahlSyndicate.png", "aliases": [] },
      { "code": "NightcapJournalSyndicate", "name": "Nightcap", "mark": "Nc", "pic": "syndicates/NightcapJournalSyndicate.png", "aliases": [] }
    ],
    "currency": [
      { "code": "credits", "name": "Credits", "mark": "cr", "pic": null, "spelledAsCode": true, "held": "RegularCredits", "aliases": ["cur:RegularCredits", "RegularCredits", "Höllars", "Hollars", "Bits"] },
      { "code": "platinum", "name": "Platinum", "mark": "p", "pic": null, "held": "PremiumCredits", "aliases": ["cur:PremiumCredits", "PremiumCredits", "cur:PremiumCreditsFree", "PremiumCreditsFree", "plat"] },
      { "code": "endo", "name": "Endo", "mark": "", "pic": null, "held": "FusionPoints", "aliases": ["cur:FusionPoints", "FusionPoints"] },
      { "code": "standing", "name": "Standing", "mark": "", "pic": null, "spelledAsCode": true, "held": null, "aliases": [] },
      { "code": "ducats", "name": "Orokin Ducats", "mark": "", "pic": null, "held": null, "aliases": ["Ducats", "PrimeTokens"] },
      { "code": "aya", "name": "Aya", "mark": "", "pic": null, "held": null, "aliases": [] },
      { "code": "regalAya", "name": "Regal Aya", "mark": "", "pic": null, "held": null, "aliases": [] },
      { "code": "steelEssence", "name": "Steel Essence", "mark": "", "pic": null, "held": null, "aliases": ["SteelEssence"] },
      { "code": "vosfor", "name": "Vosfor", "mark": "", "pic": null, "held": null, "aliases": ["DistillPoints"] },
      { "code": "nightwaveCreds", "name": "Nightwave Creds", "mark": "", "pic": null, "held": null, "aliases": ["Nightwave Cred"] },
      { "code": "stock", "name": "Stock", "mark": "", "pic": null, "held": null, "aliases": [] }
    ],
    "valence": [
      { "code": "Heat", "name": "Heat", "mark": "", "pic": "core/damage-heat.png", "aliases": [] },
      { "code": "Cold", "name": "Cold", "mark": "", "pic": "core/damage-cold.png", "aliases": ["Freeze"] },
      { "code": "Electricity", "name": "Electricity", "mark": "", "pic": "core/damage-electricity.png", "aliases": ["Elec"] },
      { "code": "Toxin", "name": "Toxin", "mark": "", "pic": "core/damage-toxin.png", "aliases": [] },
      { "code": "Impact", "name": "Impact", "mark": "", "pic": "core/damage-impact.png", "aliases": [] },
      { "code": "Magnetic", "name": "Magnetic", "mark": "", "pic": "core/damage-magnetic.png", "aliases": ["Mag"] },
      { "code": "Radiation", "name": "Radiation", "mark": "", "pic": "core/damage-radiation.png", "aliases": ["Rad"] }
    ],
    "shardColour": [
      { "code": "Crimson", "name": "Crimson", "mark": "", "pic": null, "aliases": ["ACC_RED", "red"] },
      { "code": "Azure", "name": "Azure", "mark": "", "pic": null, "aliases": ["ACC_BLUE", "blue"] },
      { "code": "Amber", "name": "Amber", "mark": "", "pic": null, "aliases": ["ACC_YELLOW", "yellow"] },
      { "code": "Emerald", "name": "Emerald", "mark": "", "pic": null, "aliases": ["ACC_GREEN", "green"] },
      { "code": "Topaz", "name": "Topaz", "mark": "", "pic": null, "aliases": ["ACC_ORANGE", "orange"] },
      { "code": "Violet", "name": "Violet", "mark": "", "pic": null, "aliases": ["ACC_PURPLE", "purple"] }
    ],
    "relicEra": [
      { "code": "T1", "name": "Lith", "mark": "", "pic": null, "tier": 1, "aliases": [] },
      { "code": "T2", "name": "Meso", "mark": "", "pic": null, "tier": 2, "aliases": [] },
      { "code": "T3", "name": "Neo", "mark": "", "pic": null, "tier": 3, "aliases": [] },
      { "code": "T4", "name": "Axi", "mark": "", "pic": null, "tier": 4, "aliases": [] },
      { "code": "T5", "name": "Requiem", "mark": "", "pic": null, "tier": 5, "aliases": [] },
      { "code": "T6", "name": "Omnia", "mark": "", "pic": null, "tier": 6, "aliases": [] }
    ],
    "relicRefinement": [
      { "code": "Bronze", "name": "Intact", "mark": "", "pic": null, "aliases": ["VPQ_BRONZE"] },
      { "code": "Silver", "name": "Exceptional", "mark": "", "pic": null, "aliases": ["VPQ_SILVER"] },
      { "code": "Gold", "name": "Flawless", "mark": "", "pic": null, "aliases": ["VPQ_GOLD"] },
      { "code": "Platinum", "name": "Radiant", "mark": "", "pic": null, "aliases": ["VPQ_PLATINUM"] }
    ],
    "marketOrder": [
      { "code": "sell", "name": "Sell", "mark": "", "pic": null, "aliases": ["wts", "selling"] },
      { "code": "buy", "name": "Buy", "mark": "", "pic": null, "aliases": ["wtb", "buying"] }
    ],
    "marketPlatform": [
      { "code": "pc", "name": "PC", "mark": "", "pic": null, "aliases": ["windows"] },
      { "code": "ps4", "name": "PlayStation", "mark": "", "pic": null, "aliases": ["ps5", "psn", "playstation 4", "playstation 5"] },
      { "code": "xbox", "name": "Xbox", "mark": "", "pic": null, "aliases": ["xb1", "xbox one", "xbox series"] },
      { "code": "switch", "name": "Nintendo Switch", "mark": "", "pic": null, "aliases": ["swi", "nintendo"] },
      { "code": "mobile", "name": "Mobile", "mark": "", "pic": null, "aliases": ["ios", "android"] }
    ],
    "marketStatus": [
      { "code": "ingame", "name": "In game", "mark": "", "pic": null, "aliases": ["in game"] },
      { "code": "online", "name": "Online", "mark": "", "pic": null, "aliases": [] },
      { "code": "offline", "name": "Offline", "mark": "", "pic": null, "aliases": ["invisible"] }
    ]
  };
  // VOCAB-DATA-END

  // A spelling with case, accents, spaces and punctuation folded away ("Kahl's Garrison" -> "kahlsgarrison").
  function fold(s) {
    let t = String(s == null ? '' : s);
    if (typeof t.normalize === 'function') t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return t.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  const KINDS = Object.keys(DATA).filter(k => Array.isArray(DATA[k]));
  const byCode = {}, byFold = {};
  for (const kind of KINDS) {
    const codes = new Map(), folds = new Map();
    for (const e of DATA[kind]) {
      codes.set(e.code, e);
      // The code, the name and every alias; a code wins over another entry's name or alias, a name over an alias.
      for (const w of [e.code]) if (fold(w) && !folds.has(fold(w))) folds.set(fold(w), e);
    }
    for (const e of DATA[kind]) if (fold(e.name) && !folds.has(fold(e.name))) folds.set(fold(e.name), e);
    for (const e of DATA[kind]) for (const a of e.aliases || []) if (fold(a) && !folds.has(fold(a))) folds.set(fold(a), e);
    byCode[kind] = codes; byFold[kind] = folds;
  }

  function list(kind) { return (DATA[kind] || []).slice(); }
  // The entry for a code (exact) or any spelling of its code, name or an alias; null when none.
  function entry(kind, word) {
    if (!byCode[kind] || word == null) return null;
    const w = String(word);
    return byCode[kind].get(w) || (fold(w) ? byFold[kind].get(fold(w)) || null : null);
  }
  const code = (kind, word) => { const e = entry(kind, word); return e ? e.code : null; };
  const name = (kind, word) => { const e = entry(kind, word); return e ? e.name : null; };
  const mark = (kind, word) => { const e = entry(kind, word); return e ? e.mark : null; };
  // The picture's address as the helper serves it, or null.
  const pic = (kind, word) => { const e = entry(kind, word); return e && e.pic ? (typeof pictureStamp === 'function' ? pictureStamp('/img/' + e.pic) : '/img/' + e.pic) : null; };
  // { code: entry[field] } for every entry of a kind (the old per-file tables, built from here). filter: entry -> bool.
  function map(kind, field, filter) {
    const out = {};
    for (const e of DATA[kind] || []) if (!filter || filter(e)) out[e.code] = e[field];
    return out;
  }
  // The codes of a kind, in the file's order (filter: entry -> bool).
  const codes = (kind, filter) => (DATA[kind] || []).filter(e => !filter || filter(e)).map(e => e.code);
  // Overframe's polarity number <-> DE's code.
  // (2026-12-19) Only a polarity a slot can have: Overframe's 6 (the retired Koneksi) and 0 read as none.
  const polarityOfOverframe = n => { const e = (DATA.polarity || []).find(p => p.overframe === Number(n)); return e && e.overframe > 0 && e.pickable ? e.code : ''; };
  const overframeOfPolarity = c => { const e = entry('polarity', c); return e ? e.overframe : 0; };

  // (2026-12-19) A currency as a shop table or a log wrote it, in its one spelling: one the vocabulary marks spelledAsCode
  // (standing, credits) as its code, whatever its case; every other currency as written (trimmed).
  const currencyWord = c => { const s = String(c == null ? '' : c).trim(); const e = s ? entry('currency', s) : null; return e && e.spelledAsCode ? e.code : s; };
  const api = { DATA, KINDS, fold, list, entry, code, name, mark, pic, map, codes, polarityOfOverframe, overframeOfPolarity, currencyWord };
  global.PantheonVocab = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
