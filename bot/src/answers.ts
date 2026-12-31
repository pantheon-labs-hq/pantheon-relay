// The answers /ask gives: written by hand from the public guide of the version players have, never from the private
// repository. When a release changes what one of them says, change it here (bot/README.md, "Answers").
// The website's help page is made from these too (site/tools/make-help.mjs); `npm run test:site` says when its words need a change.
// "covers" is one line for the model that picks an answer (ask.ts). "also" holds other words people use for the same
// question, for the bot's own search (search.ts). Neither is shown.
const REPO = 'https://github.com/pantheon-labs-hq/pantheon', SITE = 'https://www.pantheon-labs-hq.com';   // no import: the website's tool reads this file as it is
const DOC = `${REPO}/blob/master/`;
const guide = (part: string) => ({ name: 'User guide', url: `${DOC}docs/user-guide.md#${part}` });
const TROUBLE = { name: 'Troubleshooting', url: `${DOC}docs/troubleshooting.md` };
const SECURITY = { name: 'Security and privacy', url: `${DOC}docs/security.md` };
const INSTALL = { name: 'Installing Pantheon', url: `${DOC}INSTALL.md` };
const README = { name: 'About Pantheon', url: `${REPO}#readme` };
const NEWEST = { name: 'Newest release', url: `${REPO}/releases/latest` };
const NOTICE = { name: 'Privacy notice', url: 'https://relay.pantheon-labs-hq.com/privacy' };
const START = guide('starting-and-stopping'), HEPHAESTUS = guide('hephaestus-weapon-builds'), HEIMDALL = guide('heimdall-the-mission-you-are-playing');
const MITRA = guide('mitra-friends'), EBISU = guide('ebisu-standing-and-trade'), KAIROS = guide('kairos-timing'), MUNINN = guide('muninn-your-account');
const SETTINGS = guide('settings'), LACHESIS = guide('lachesis-your-missions'), GANESHA = guide('ganesha-goals-and-what-they-cost');

export interface Answer { id: string; covers: string; title: string; also: string; text: string; source: { name: string, url: string } }
const a = (id: string, covers: string, title: string, also: string, text: string, source: Answer['source']): Answer => ({ id, covers, title, also, text, source });

export const ANSWERS: Answer[] = [
  // Getting it and starting it
  a('what', 'What the Pantheon app is and does, in short; how it differs from other planners',
    'What is Pantheon?', 'what does pantheon do, explain the app, features, purpose, overview, tell me about this program, what can it do, why use it, what is this, what even is this',
    `Pantheon is a free companion planner for Warframe on Windows. It:
- reads what you own and shows how strong your builds are against each faction
- works out what a build or goal costs and where to get the parts
- tracks your missions, and your daily and weekly to-dos
- follows your mission live, with small alerts over the game
It never clicks, types or reads the game's memory.`, README),
  a('install', 'How to download and install it; the zip, unzipping, which file to start (there is no .exe)',
    'How do I install Pantheon?', 'download, get it, set up, setup, where is the zip, unzip, extract, first time, getting started, install steps, how to get the app, how do i download it, download it, set this up on my computer, where to download',
    `For Windows 10 or 11:
1. Download **Pantheon-<version>.zip** from the [download page](${SITE}/download).
2. Right-click the zip, choose **Properties**, tick **Unblock** if it is there, then **OK**.
3. Right-click the zip, **Extract All...**, and pick a folder you will keep.
4. In it, double-click **Start-Pantheon.cmd**. If Windows SmartScreen asks, choose **More info**, then **Run anyway**.`, INSTALL),
  a('smartscreen', 'Windows, a browser or an antivirus warns about it or blocks it; is it safe or a virus',
    'Windows warns me about Pantheon. Is it a virus?', 'smartscreen, windows protected your pc, unknown publisher, malware, antivirus, defender, trojan, is it safe to run, blocked, unsafe, security warning, unsigned, false positive, flagged',
    `Windows warns on the first start because Pantheon is plain scripts, not a signed program. In SmartScreen choose **More info**, then **Run anyway**.
No **Run anyway**? Windows 11's Smart App Control blocks downloaded scripts. Delete the extracted folder, tick **Unblock** in the zip's **Properties**, and extract it again.
To check that your zip is the real one, compare its SHA-256 code with the checksum file beside it on the release page. The install page shows the command. If the codes differ, don't use the zip.
Later, **Settings > About Pantheon > Check Pantheon's files** lists anything missing or changed.`, INSTALL),
  a('systems', 'Which computers, phones and operating systems it runs on: Windows, Linux, Steam Deck, Mac, Android, iPhone, Chromebook',
    'Which systems does Pantheon run on?', 'linux, steam deck, proton, wine, mac, macos, windows 7, windows 10, windows 11, requirements, system requirements, supported, compatible, operating system, administrator rights, admin, os',
    `Windows 10 or 11. It needs no installer and no administrator rights.
There is no version for Linux, Steam Deck, Mac or phones.`, README),
  a('console', 'Playing Warframe on PlayStation, Xbox, Switch or mobile (not cloud gaming, not controllers)',
    'Does it work if I play on console or mobile?', 'playstation, ps4, ps5, xbox, switch, nintendo, ios, android, mobile, crossplay, console account, cross save',
    `Pantheon itself needs a Windows PC. On that PC you can:
- plan builds and look things up without any account loaded
- link an account in **Muninn** to read DE's public profile, for the other platforms too. That shows Mastery Rank, lifetime stats and what's equipped, not your full arsenal
Live mission tracking reads the game's log on the PC, so it needs Warframe running there.`, SECURITY),
  a('cost', 'Is Pantheon free; paying, premium, ads, tipping or donating',
    'Is Pantheon free?', 'cost, price of pantheon, pay, paid, subscription, donate, donation, tip, ko-fi, kofi, support pantheon, premium, money, license, commercial, ads, how much does it cost, how much does pantheon cost',
    `Yes. Pantheon is free and non-commercial. One person makes it. It is not affiliated with or endorsed by Digital Extremes.
If you want to help keep it going, the [Support page](https://www.pantheon-labs-hq.com/support) shows how. Tips are optional and unlock nothing.`, README),
  a('ban', 'Is Pantheon allowed by Digital Extremes and its rules; can my Warframe account get banned for using it',
    'Can I get banned for using Pantheon?', 'bannable, allowed, against the rules, terms of service, tos, eula, cheat, cheating, is it legal, does DE allow it, account safe, risk, third party software, anti cheat, get in trouble',
    `Pantheon never clicks, types or reads the game's memory. It reads files on your PC (AlecaFrame's inventory file and the game's log, read only) and can look at a picture of the game's window.
Nobody here can promise what Digital Extremes decides: Pantheon is not affiliated with or endorsed by them. If you want to use less of it, the log reading, the screen reading and the alerts over the game each have a switch.`, SECURITY),
  a('update', 'How to update Pantheon; automatic updates; keeping builds and settings when updating',
    'How do I update Pantheon?', 'new version, upgrade, auto update, automatic updates, look for updates, latest version install, update fails, keep my settings when updating, patch pantheon, update to the new version, update it',
    `From 0.1.97 on, Pantheon does it by itself: it looks every hour and installs a new version once Warframe is closed or you are between missions. To do it at once, open **Settings > Update** and press **Update to ...**. On an older version, start the update there once.
By hand: close Pantheon and unpack the [newest version](${SITE}/download) in place of the old folder.
Your settings, builds and account data are kept either way.`, SETTINGS),
  a('version', 'Which Pantheon version is newest, which one I have, and what changed in it',
    'What is the newest version, and what is new?', 'latest version, current version, changelog, patch notes of pantheon, release notes, version number, which version am i on, what changed, recent changes, last update',
    `**/status** shows the newest version. What changed is in the news channel and in the release's notes.
Which version you have is on Pantheon's **Home** page, under **How Pantheon is doing**.
**/notify** gets you a mention when a new one is out.`, NEWEST),
  a('uninstall', 'How to remove Pantheon from the PC completely',
    'How do I remove Pantheon?', 'uninstall, delete pantheon, get rid of, remove all data, clean uninstall, leftover files, uninstall it',
    `Close Pantheon and delete its folder. To remove your data too, delete these two folders:
- \`%APPDATA%\\Pantheon\`
- \`%LOCALAPPDATA%\\Pantheon\`
If you use Mitra's relay, you can first ask it to forget you: **Mitra > You**.`, INSTALL),
  a('stop', 'Closing or quitting it, still running after closing, keeping it running in the background',
    'How do I close or quit Pantheon?', 'exit, stop, shut down, turn off, still running, tray icon, background, keep running, minimise to tray, run in background, closes when i close the window',
    `Closing Pantheon's window quits it. Nothing keeps running.
To keep it running, for example for phone alerts, switch on **Settings > Window > Keep Pantheon running in the background when the window is closed**. Then right-click its icon near the clock and choose **Quit Pantheon** to stop it.`, START),
  a('autostart', "Pantheon's desktop shortcut, Start menu, taskbar pin and icon",
    'Can I pin Pantheon or make a shortcut?', 'desktop shortcut, start menu, taskbar pin, icon, change the icon, shortcut missing',
    `On its first start Pantheon puts a shortcut on the desktop and in the Start menu. If yours is gone, press **Make the shortcuts again** in **Settings**, under Icon and shortcuts. You can also pick another icon there.
To pin it: open Start, find Pantheon, right-click it, then **More > Pin to taskbar**.`, SETTINGS),
  a('offline', 'Working without internet',
    'Does Pantheon work offline?', 'without internet, no connection, no wifi, need internet, internet connection required',
    `Partly. What you own, your builds and your missions are kept on your PC. The first start needs the internet to download the game data, and what is on in the game now (Kairos) needs it too. If a download fails, Pantheon keeps using the data it already has.`, SECURITY),

  // Something is wrong
  a('helper', '"Helper not connected"; Pantheon was quit or stopped',
    'The page says "Helper not connected"', 'helper disconnected, helper not running, lost connection to helper, console window closed, black window closed',
    'Pantheon was quit or stopped. Start Pantheon again with **Start-Pantheon.cmd**.', TROUBLE),
  a('nostart', "Pantheon won't start or open, a window flashes and disappears, \"port in use\"",
    "Pantheon won't start", 'does not open, nothing happens, crash on start, not launching, port in use, 47811, cannot start, stuck, wont open, doesnt load, blank, failed to start, start error, wont open, open it',
    `Try these in order:
1. Extract the whole zip first. Don't start Pantheon from inside the zip.
2. Tick **Unblock** in the zip's **Properties** before you extract it. If Windows blocked the start with no **Run anyway**, do this and extract it again.
3. Double-click **Start-Pantheon.cmd** in the extracted folder.
4. If Pantheon says that its **port is in use**, another program uses port 47811. Restarting the PC usually helps. Or close that program, or set \`PANTHEON_PORT\` to another number before starting.
Still stuck? Use **/report** and say what you see.`, TROUBLE),
  a('browser', 'It opens in the web browser instead of its own window',
    'Pantheon opens in my browser, not in its own window', 'opens in chrome, opens in edge, webview2, webview, own window, web page instead of app, separate window missing',
    `**Settings > Window** says why. Usually Microsoft's WebView2 is missing: it comes with Microsoft Edge, so install or update Edge. If the two files in Pantheon's \`helper\\webview2\` folder are gone, download Pantheon again.`, TROUBLE),
  a('crash', 'Pantheon crashed, froze or shows an error',
    'Pantheon crashed or shows an error', 'bug, freezes, frozen, not responding, broken, error message, glitch, crashes, something is wrong, does not work, problem, issue, closed by itself',
    `Start it again first: Pantheon keeps a copy of your settings and goes back to it if the file was cut short.
If it happens again, use **/report**. Say what you did, what you saw and which version you have (on **Home**). **/status** lists the problems we already know.`, TROUBLE),
  a('slow', 'Pantheon is slow, laggy, uses much memory, or makes the game stutter',
    'Pantheon is slow or uses a lot of memory', 'ram, memory usage, high cpu, lag, fps drop, performance, laggy, heavy, stutter, resource usage, slows down my game, gpu, uses so much ram',
    `Things you can switch off:
- **Heimdall**: **Read the game's screen**, **Alerts over the game** and **Movement trail on the map**, if you don't use them
- **Settings > Window**: running in the background
- **Settings**: set **Background motion** to **Reduced**, or pick the **Quiet** theme
- **Settings > Cephalon Metis**: **Free the memory** takes its model off your graphics card
If it stays slow, send a **/report** with your PC's memory and what you were doing.`, SETTINGS),
  a('settingslost', 'Settings were reset, or could not be read or saved',
    '"Your settings file could not be read" or "could not be saved"', 'settings reset, lost my settings, settings gone, settings file corrupted, settings not saving, default settings, site browser settings file',
    `**Could not be read:** the file was cut short, or edited by hand. Pantheon went back to the copy from before your last change. Make that change again.
**Could not be saved just now:** another program, such as an editor, backup or sync tool, has the file open. Close it and try again.`, TROUBLE),
  a('gamedata', 'Game data or files did not download; a new weapon, Warframe or item is not in Pantheon yet',
    'Game data or drop tables did not download', 'some files failed, drop tables couldnt be read, update game data now, data out of date, item missing after update, new weapon missing, new warframe not in pantheon, outdated data, download failed, mimir error, game build unknown, new warframe is missing',
    `In **Mímir**, press **Update game data now**. Until it works, Pantheon keeps using the data it had.
Pantheon also fetches new game data by itself when it starts after a game update. **Game build "unknown"** means it could not reach the game's live info: check your connection, and it tries again by itself.`, TROUBLE),

  // The account
  a('account', 'Loading or connecting my Warframe account and what I own; the arsenal is empty',
    'How do I load my account?', 'inventory, import, read my items, connect my account, link account, sync, my warframes dont show, arsenal empty, show what i own, get my inventory in, log in, login, sign in',
    `Open **Inventory** (Muninn) in the sidebar, or press **Load your account** on **Home**. There are three ways:
- **With AlecaFrame:** shows everything you own. Start AlecaFrame and Warframe once; Pantheon then finds the file by itself and reads it again when it changes.
- **With your Warframe sign-in:** shows your Mastery Rank, lifetime stats and what you have equipped, not everything you own. Press **Sign in to Warframe**, sign in on warframe.com, then come back and press the button in Pantheon. Pantheon never sees your password.
- **With an inventory file:** a JSON file of your inventory from another tool.`, MUNINN),
  a('alecaframe', 'Is AlecaFrame or Overwolf needed; Pantheon compared with AlecaFrame',
    'Do I need AlecaFrame?', 'aleca, overwolf, without alecaframe, instead of alecaframe, alternative to alecaframe, is alecaframe required, need alecaframe',
    `No. Building, planning and looking things up work without it. But it is the easiest way to show Pantheon everything you own: with AlecaFrame on the PC, Pantheon reads its inventory file by itself (read only).
Without it, sign in to Warframe or choose an inventory file in **Inventory** (Muninn).`, MUNINN),
  a('notfound', "Pantheon can't find AlecaFrame's file or the game's log (EE.log)",
    "Pantheon can't find AlecaFrame's file or the game's log", 'isnt on this pc yet, ee.log not found, file not found, alecaframe not detected, alecaframe not working, lastdata.dat, choose file, let pantheon find it, wrong path, log missing',
    `**Settings > Data and sites > Game files** shows where Pantheon looks.
1. Start AlecaFrame once and let it sync with the game. Start Warframe once, so it writes its log.
2. Run Pantheon as the same Windows user as the game and AlecaFrame.
3. If your files are somewhere else, use **Choose file**.`, TROUBLE),
  a('stale', 'What Pantheon says I own is old or wrong; a new item or resource does not show',
    'My inventory is old or something is missing', 'not updating, outdated inventory, wrong count, new items not showing, inventory not refreshing, resources missing, doesnt show new weapon, refresh account',
    `Pantheon knows what AlecaFrame last wrote. Go through a loading screen in the game, so AlecaFrame writes its file again, then press **Read AlecaFrame now** in **Muninn**.
If a read looks wrong, Pantheon refuses it and keeps the last good one. The reason shows under the buttons.`, MUNINN),
  a('importfail', 'An inventory import failed',
    'An import failed', 'not imported, account list is open in another program, another import was being saved, import error, json import fails',
    `**"Your account list is open in another program":** close that program (an editor, backup or sync tool) and import again.
**"Another import was being saved":** choose the file again once the other import is done. Nothing was written, so you lose nothing.`, TROUBLE),
  a('accounts', 'Several Warframe accounts',
    'Can I use several accounts?', 'multiple accounts, second account, alt account, switch account, two accounts, rename account, use two accounts',
    'Yes. Accounts on one PC are kept apart. In **Muninn**, pick one in the **Account** list. **Rename** gives it a name.', MUNINN),
  a('password', 'Is my Warframe password or login needed; someone asks for my password',
    'Does Pantheon need my Warframe password?', 'credentials, steal my account, hacked, email and password, login details, two factor',
    `No. Pantheon never sees your password.
There is an optional way to link your account by login, in Muninn. It opens warframe.com's own sign-in page in your browser. You type your password there, and Pantheon takes only your account id from it.
Nobody from Pantheon will ever ask for your password.`, SECURITY),

  // Privacy
  a('privacy', 'What data the Pantheon app collects, stores or sends about me',
    'What does Pantheon send about me?', 'data collection, telemetry, tracking, spyware, what leaves my pc, personal data, gdpr, collect, does it send my data, is my data sold, where is my data stored, what is stored, does it phone home',
    `Your account, builds and missions stay on your PC. Nothing about your account leaves it unless you switch on a feature that says so, such as sharing with friends.
**Error reports:** when something fails inside Pantheon, it can report which part and the error's text, with names and folders taken out. It asks you first, shows what would go, and **Settings > Data and sites** turns it off.
Pantheon asks Digital Extremes for public game data, and a few community sites for public tables. The security page lists every request, where it goes and when.`, SECURITY),
  a('relayprivacy', "Whether Pantheon's team or relay can read what I send to friends; encryption",
    "What can Pantheon's relay see?", 'relay read my messages, encrypted, end to end, sealed, server see, relay data, friends privacy, dont list my name, relay store',
    `Only if you press **Connect** in Mitra:
- **It can't read** what you share with friends. That is sealed on your PC.
- **It can read** your friend card: your public keys, the in-game name you claim and your device names. Tick **Don't list my name** to stay out of the name search.
- **It sees** who sends to whom, when, and about how much.`, SECURITY),
  a('forget', "Deleting my data from the PC or from Pantheon's servers",
    'How do I delete my data?', 'erase, delete account, forget me, remove my data, export my data, download my data, right to be forgotten, delete my data',
    `- **On your PC:** delete \`%APPDATA%\\Pantheon\` and \`%LOCALAPPDATA%\\Pantheon\`.
- **On Pantheon's relay:** **Mitra > You** can save what it holds about you, or ask it to forget you. That can't be undone, and what moderators decided stays.
- **What this bot holds:** the privacy notice says what it is and where to write.`, NOTICE),
  a('files', 'Where builds, settings and files are kept; backing them up or moving them to another PC or disk',
    'Where does Pantheon keep my files?', 'folder location, save location, appdata, localappdata, where are builds saved, backup my builds, move to a new pc, transfer settings, builds.json, logs folder',
    `In two folders outside the Pantheon folder, so updates don't touch them:
- \`%APPDATA%\\Pantheon\`: settings and builds (\`builds.json\`)
- \`%LOCALAPPDATA%\\Pantheon\`: game data, account snapshots and logs`, INSTALL),

  a('security', 'Reporting a security hole or exploit; known vulnerabilities',
    'I found a security problem', 'security holes, vulnerability, vulnerabilities, exploit, security bug, security flaw, hole, leak, responsible disclosure, is it secure',
    `Please don't post it here. Write to contact@pantheon-labs-hq.com, with what you did and what happened.
I don't discuss faults that aren't fixed yet. How Pantheon protects your data is on the security page.`, SECURITY),

  // Finding your way
  a('pages', "What the pages are, what a page's mythic name means (who is Hephaestus, Mímir, Omoikane, Muninn), finding a page",
    'What are all the pages, and why the odd names?', 'page names, mythology, gods, names meaning, list of pages, what is each page, navigation, which page, menu, find a page, who is hephaestus, who is mimir',
    `Each page is named after a mythic figure and does one job:
- **Play:** World (Kairos), Live (Heimdall), Missions (Lachesis), Your stats (Janus)
- **Build:** Build (Hephaestus), Enemies (Athena), Build check (Thoth)
- **Collect:** Goals (Ganesha), Next steps (Omoikane), Inventory (Muninn), Mastery (Lugh), Shops (Ebisu), Ledger (Seshat)
- **Community:** Friends (Mitra), News (Huginn), Videos (Bragi), Websites (Iris)
- **Reference:** Look up (Mímir), Tiles (Daedalus), Sources (Hermes), Settings
The sidebar shows the plain names; the mythic one stands beside each page's title.
**Ctrl+K** finds a page by what you want to do.`, README),
  a('tour', 'Tour, tutorial, guide, where a new user begins',
    'Is there a tour or a guide?', 'tutorial, how to use, beginner, help me learn, documentation, manual, walkthrough, new user, confused, where do i start',
    `Yes. In Pantheon, press **Ctrl+K** and choose **Take the tour** at the bottom. The user guide goes through each page.
Good first steps: follow **Start here** on **Home**, then set a goal in **Goals** (Ganesha).`, guide('the-tour')),
  a('theme', 'Look, dark mode, colours, text size, turning off background motion',
    'Can I change the look or the text size?', 'dark mode, light mode, theme, colours, color scheme, font size, bigger text, zoom, animation, motion, watercolour, appearance',
    `**Settings > Theme** has seven looks, among them **Watercolour** (light) and **Quiet** (plain, no motion).
Text size: the **A-** and **A+** buttons at the bottom of the window, or Ctrl and the mouse wheel.`, SETTINGS),

  // Builds
  a('build', 'How to make, test or save a build with mods, and see its damage and time to kill against an enemy',
    'How do I make or save a build?', 'create a build, hephaestus, mod a weapon, build planner, dps calculator, damage calculator, test a build, warframe build, save build, modding',
    `Open **Hephaestus**. Pick a weapon on the **Weapon** tab, or a Warframe on its own tab, and drag mods onto the slots. Set an enemy and level to see the time to kill.
Give it a name and press **Save build**. Weapons you own also have a tab for each config you have in the game.`, HEPHAESTUS),
  a('best', 'Which build, mods, weapon or Warframe is best, strongest or meta, for any weapon or Warframe by name',
    'What is the best build for...?', 'best build, strongest weapon, optimise, optimize, recommend a build, suggest, meta build, which mods should i use, good build for, omoikane, weapon planner, best loadout, tier list',
    `I don't know builds, but Pantheon does. Open **Omoikane** and its **Weapon planner** or **Warframe planner**. Say what you want and against which enemy, and it searches from what you own or from everything in the game.
The first Warframe search takes a couple of minutes.`, guide('omoikane-counsel')),
  a('factions', 'How strong my own gear is against each enemy faction, the Steel Path, the Sortie or the Archon Hunt; am I ready',
    'How do my builds do against each faction?', 'athena, grineer, corpus, infested, enemy, steel path, gap, time to kill, weakness, which weapon against, sortie, archon hunt',
    `**Athena** measures every build you have against one enemy of each faction, at the level you set, with or without Steel Path. Where nothing of yours is fast enough, it marks a gap and offers to plan a build for it.
**This week's missions** does the same for the Sortie and the Archon Hunt.`, guide('athena-your-builds-against-each-enemy')),
  a('audit', 'Whether my own builds are any good; checking them for mistakes and wasted mods',
    'Can Pantheon check what is wrong with my builds?', 'thoth, audit, improve my build, mistakes, check my builds, wasted mod, build problems, fix build',
    '**Thoth** checks every build you have at once: a mod that adds nothing, the same mod twice, an empty slot, damage the enemy resists. **Open in Hephaestus** takes you there to fix it.', guide('thoth-your-builds-checked')),
  a('share', 'Sending a build or loadout to someone; the PAN1 code and how to use one',
    'How do I share a build?', 'send build to a friend, build code, PAN1, export build, import build code, share loadout, build link',
    `In **Hephaestus > Saved builds**, press **Share a build**. You get a line of text that starts with PAN1. Your friend pastes it into the box below in their own Pantheon and presses **Add this build**.
The code holds only the build, nothing about your account.`, guide('omoikane-counsel')),
  a('overframe', 'Bringing in a build from Overframe',
    'Can I import a build from Overframe?', 'overframe.gg, import overframe, overframe link, paste a build, build from website, text build',
    `Yes, in **Hephaestus > Saved builds**: paste an Overframe build link, or the build's text, read it, then press **Add this build**. A mod goes on at its top rank unless the text names one.`, HEPHAESTUS),
  a('forma', 'How many Forma, polarities for several builds',
    'How many Forma do I need?', 'forma planner, polarity, polarities, capacity, several builds one weapon, forma count, polarize',
    'Save two or more builds for the same weapon or Warframe. **Forma for several builds**, on the **Saved builds** tab in Hephaestus, then finds the slot polarities that fit them all with the fewest Forma.', HEPHAESTUS),
  a('numbers', "Pantheon's damage numbers differ from the game; how accurate they are",
    "The numbers don't match the game", 'wrong damage, incorrect, inaccurate, different from arsenal, calculation wrong, how accurate, estimate, stats differ, kata, simulacrum, trust the numbers',
    `First set the same mods, ranks and conditions, then use **Check against the game** under the results: type what the Arsenal shows, and it says how far off each number is.
Not every mod's effect is counted. Hephaestus lists what it left out, and pages say where a number is an estimate. If one is still wrong, please send a **/report** with the build.`, HEPHAESTUS),
  a('riven', 'Rivens: using mine, how good its rolls are, what it is worth',
    'Can I use my Rivens?', 'riven mod, riven stats, riven roll, grade riven, riven price, add riven to build',
    `Yes. In a mod slot in **Hephaestus** choose **Riven mod (your stats)**, then pick one of yours or type the numbers from its card. **Muninn > Mods and Rivens** shows how good each roll is within its range.
Pantheon does not price Rivens.`, HEPHAESTUS),
  a('companion', 'Whether it covers Companions (Kavats, Kubrows, Sentinels), Archwing, Necramech, Railjack, Operator, Amps, Kitguns, Zaws; modding those',
    'Does it do companions, Archwing, Necramechs or Railjack?', 'sentinel, kubrow, kavat, moa, hound, pet, necramech, voidrig, bonewidow, archwing, railjack, plexus, operator, amp, kitgun, zaw, focus school',
    `Yes. **Hephaestus** has a tab for each: Companion, Archwing and Necramech, Operator and Amp, and Railjack. Your Kitguns and Zaws are on the Weapon tab under the names of their parts.`, HEPHAESTUS),
  a('look', 'Saving pictures of my fashion, drip or looks',
    'Can I save pictures of my fashion?', 'fashion frame, look panel, take a picture, screenshot, appearance, colours of warframe, cosmetics, look code',
    `Yes. In **Hephaestus > Look**, press **Take a picture** and set up the Arsenal in the 3 seconds that follow. Pantheon can cut out the background, and keeps the picture on your PC. **Copy look code** shares the colours and parts, nothing about your account.`, SECURITY),

  // Goals, items, money
  a('goal', 'Setting a goal and tracking what I farm for it; everything needed to craft something',
    'How do I set a goal?', 'ganesha, track item, wishlist, what do i need to build, crafting, foundry materials, resources needed, plan, checklist for a warframe, farm list',
    `Open **Ganesha**, type a name and press **Set as a goal**. It shows everything the goal still takes, what you hold, where the missing things drop or are sold, and the steps in order.
Goals are served from the top. **Up** and **Down** change the order.`, GANESHA),
  a('where', 'Where any item, Warframe, mod, blueprint, part, relic or resource drops, how to get or farm it, which relics hold it',
    'Where do I get an item?', 'farm, drop, drop location, drop chance, where does it drop, relic, how to get, mimir, look up item, search item, vaulted, prime part, where to find',
    `I don't know the drops, but Pantheon does. Open **Look up** (Mímir) in the sidebar and type the item's name: it lists the missions, relics, enemies and vendors that give it, with the chances.
If you want it, set it as a goal in **Ganesha**, which works out every part.`, guide('mímir-game-data')),
  a('sell', 'What to sell for platinum, and what Prime parts or sets are worth',
    'What can I sell, and for how much?', 'platinum, plat, trade price, warframe market, selling, prime parts, ducats, seshat, worth, price check, get prices, sell spare parts',
    `**Seshat > Selling** lists the Prime parts you own that no goal needs. Press **Get prices** for what players paid on warframe.market.
Only Prime parts and blueprints are priced for now, not mods, arcanes or whole sets. Pantheon can't sell for you.`, guide('seshat-the-ledger')),
  a('standing', 'Syndicate standing left today, syndicate ranks, what a shop or vendor sells',
    'Where do I see syndicate standing and shops?', 'ebisu, syndicate, vendor, daily standing, shop, baro inventory, varzia, teshin, acrithis, medallions, shopping list, nightwave shop, what can i buy, standing left today',
    `**Ebisu** shows today's standing limit, each syndicate's rank and what is left to max. The **Shops** tab searches every vendor. **+ List** on a ware puts it on your shopping list.
It needs your account in **Muninn**.`, EBISU),
  a('mastery', 'Mastery Rank progress, what is not levelled or mastered yet, quests and star chart left',
    'How do I see my mastery progress?', 'lugh, mastery rank, mr, what have i not levelled, unmastered, completion, star chart progress, quests left, collection, percent complete, weapons not mastered yet',
    `**Lugh** shows how far along you are: gear mastered out of all there is, quests, star chart, syndicates and more. **Show what is left** lists what you still need, and **Set as a goal** sends one to Ganesha.`, guide('lugh-account-progress')),
  a('stats', 'My playtime, most used gear, year in review',
    'Where are my stats and year in review?', 'janus, statistics, playtime, hours played, most used, wrapped, yearly review, week month year, history of account, norns, what changed',
    `**Your stats** (Janus) in the sidebar shows your week, month, year and all time, a year in review you can save as a picture, and what changed between reads of your account.
Missions and hours need mission tracking, which you switch on in **Muninn**.`, guide('janus-your-stats')),
  a('keep', 'Stop Pantheon from telling me to sell something',
    'How do I stop Pantheon from telling me to sell something?', 'keep list, things to keep, protect item, dont sell, subsume warning, favourite',
    'Add its name under **Settings > Things to keep**. Seshat then leaves it and its parts out, and subsuming a Warframe on the list comes with a warning.', SETTINGS),

  // The world and the mission
  a('timers', 'What is on in the game now and when: Baro, day and night cycles, Sortie, fissures, resets, my daily and weekly to-dos',
    'Where are the timers, resets and the weekly list?', 'kairos, baro ki teer, when does baro come, cetus night, plains, cambion, fissures, daily reset, weekly reset, world state, sortie today, checklist, to-do, todo, archimedea, circuit, nightwave, arbitration, invasions',
    `**Kairos** shows what is on now, what ends soon, and your daily and weekly checklist. Many tasks tick themselves from your account. **Coming up** looks six weeks ahead, Baro's visits included.
The game's nine tabs at the top right of every page list fissures, the Sortie, invasions and the rest.`, KAIROS),
  a('phone', 'Alerts or push notifications on my phone',
    'Can I get alerts on my phone?', 'phone alerts, notifications, ntfy, push, mobile notification, notify me when baro, alert me',
    `Yes. In **Kairos > Phone alerts**:
1. Install the ntfy app and subscribe to a topic name that is hard to guess.
2. Type the same name in Pantheon and press **Switch on**, then **Send a test**.
Pantheon must be running. The alerts hold item names and times, nothing about your account. Anyone who knows the topic name can read them.`, KAIROS),
  a('calendar', 'The 1999 calendar',
    'Does it show the 1999 calendar?', '1999, hex, hex overrides, calendar prizes, pom-2, season, to do 1999',
    '**Kairos > 1999 calendar** shows the season as the game does: To Dos, prizes, Hex Overrides and birthdays. Your progress comes from your account, as AlecaFrame last saw it.', KAIROS),
  a('tracking', 'Recording my missions; turning mission tracking on; Heimdall or Lachesis is empty',
    'How do I turn on mission tracking?', 'ee.log, track missions, record missions, missions not showing, lachesis empty, no missions, mission history, log reading, heimdall empty, turn mission tracking on, enable, not recording, missions arent being recorded, missions not recorded',
    `Open **Inventory** (Muninn) in the sidebar and press **Turn mission tracking on**. It is off at first. Pantheon then reads the game's log (EE.log), read only.
**Heimdall** shows the mission you are playing, and **Lachesis** keeps every mission for good.`, LACHESIS),
  a('overlay', 'The overlay, alerts, popups or rings over the game are missing or do not show, for example in full screen',
    'The alerts over the game do not show', 'overlay, full screen, fullscreen, borderless, windowed, overlay not working, alerts missing, rings, in game overlay, hud, boss ring, black rain ring, overlay isnt working, overlay does not work',
    `Check these:
1. In Warframe's display settings use **borderless** or **windowed**. Exclusive full screen hides them.
2. In **Heimdall**'s settings, **Alerts over the game** is on.
3. Mission tracking is on, in **Muninn**.
Not every mission has something to show. The boss ring appears only where bosses come in.`, HEIMDALL),
  a('overlayoff', 'The overlay does show and is unwanted: hiding it, switching it off; whether it blocks clicks',
    'How do I turn the overlay off or see what it does?', 'disable overlay, hide overlay, remove alerts, turn off rings, second monitor, second screen, overlay in the way, does the overlay click',
    `**Heimdall**'s settings: switch off **Alerts over the game**. The page itself still shows everything, for example on a second screen.
The alerts are windows of Pantheon's own. Clicks go through them.`, HEIMDALL),
  a('screen', 'Does Pantheon watch, record or picture my screen or desktop',
    'Does Pantheon take pictures of my screen?', 'screenshots, screen reading, record my screen, ocr, capture, watches my screen, read the games screen, pictures kept',
    `Only of Warframe's own window, never the rest of your screen. While **Read the game's screen** is on (it is at first), Heimdall reads a boss's health bar, the mission panel's numbers and the like. Those pictures are read on your PC and thrown away at once.
Switch it off in **Heimdall**'s settings.`, SECURITY),
  a('map', 'The map or minimap of my mission and where I went',
    'Where is the map of my mission?', 'movement trail, mission map, show where i went, trail, no map for the last mission, daedalus, map missing, minimap, tiles, level map, rooms',
    `Switch on **Movement trail on the map** in Heimdall's settings before the mission, with **Alerts over the game** and **Read the game's screen** on too. Play with the map shown, in borderless or windowed mode. Then click the map on **Lachesis**'s last mission.
**Daedalus** shows only how many levels it has learned for now.`, LACHESIS),
  a('drops', 'What a mission gave me; rewards or credits per hour, best paying mission',
    'Can I see what I earned and my rewards per hour?', 'lachesis, loot, rewards, credits per hour, best farm, efficiency, mission rewards, what did i get, average time, mission log, export missions',
    `**Lachesis** shows it. **Last mission** lists what you gained, with AlecaFrame running. **Explore your missions** groups them by any measure, with ready-made views such as rewards per hour and the best node for a reward.`, LACHESIS),
  a('squad', 'Mission details missing when someone else hosts',
    'Some mission details are missing when I join a squad', 'not host, client, someone else hosts, missing waves, objective missing, squad member, hosting',
    "Much of it comes from the game's log on missions you host. A squad member's log may not carry all of it, so waves, rounds or bosses can be missing there. That is a limit of the log, not a setting.", HEIMDALL),
  a('lich', 'My Liches, Sisters and Codas; their requiem mods',
    'Does it track Liches, Sisters and Codas?', 'kuva lich, sister of parvos, technocyte coda, adversary, adversaries, requiem, requiem mods, tenet, larvling',
    "**Lachesis > Adversaries** lists yours, with their element, rank, where they were born and whether you vanquished or converted them. Their names and weapon bonuses stay in the game's Codex: Pantheon can't read those.", LACHESIS),
  a('portau', 'Help with the Portau card game: which card to play, winning',
    'Does it help with Portau?', 'card game, casino, fornax, cards, portau advice, which card to play',
    `Yes. While you play, Heimdall shows the score, the board and which card to put where, and why. It needs **Read the game's screen** on, and **Alerts over the game** for the box over the game. It never plays a card for you.`, HEIMDALL),
  a('automation', 'Does it play, click, farm, fish or run macros for me',
    'Can Pantheon play, farm or click for me?', 'macro, bot, auto farm, automation, auto clicker, afk, script, trade for me, claim automatically, control the game',
    'No, and it never will touch the game: no clicks, no keys, no reading of its memory. It shows you things. You play.', README),
  a('gameupdate', 'Letting Pantheon update the Warframe game itself',
    'Can Pantheon update Warframe for me?', 'warframe launcher, download warframe update, wake the pc, see a warframe update through, launcher update, hotfix download',
    `Yes, if you switch on **Settings > Warframe updates > See a Warframe update through**. Pantheon then starts the launcher when an update is out, waits until it is done and closes it. It never starts the game.
It must be running, so also switch on **Keep Pantheon running in the background**.`, SETTINGS),

  // Friends
  a('friend', 'Adding a friend in Mitra; what to do with a friend code or friend link',
    'How do I add a friend?', 'mitra, friend code, friend link, friend request, PNTH, add friends, connect with friends, qr, identity, link does not open',
    `Open **Mitra**.
1. On **You**, press **Make my identity**. You get a friend code and a link to give away.
2. On **Friends**, use **Add a friend** with their link.
3. Ask them to read you their code, and add them only if it matches.
Press **Connect** on the Relay card if you want updates to come by themselves.`, MITRA),
  a('online', "Who sees that I am online or playing; hiding it; a friend can't see me online",
    'Who sees that I am online?', "online status, friend cant see me, buddy doesnt see me, appear offline, show online, invisible, friend list online, where friends are, im online",
    `Nobody, until you choose who sees it: it is off at first. Set it in **Mitra > Sharing**, after you press **Connect** on the Relay card. Your friend sets their own the same way.
You then see whether a friend is in a mission, in a hub, in Warframe or only in Pantheon, with an /invite line to copy.`, MITRA),
  a('relaydown', "Pantheon's servers or relay are down or can't be reached",
    "Mitra says the relay can't be reached", 'relay down, server down, friends offline, relay busy, relay moved, cannot connect to relay, friends not working, connection failed, servers',
    `Your friends' mail waits on the relay, so nothing is lost. Pantheon tries again by itself, and the rest of it works as usual. **Check now** tries at once.
**/status** says whether the relay is up.`, TROUBLE),
  a('identity', 'New or reinstalled PC: getting my friends back; recovery kit, lost recovery kit',
    'I lost my friends identity, or have a new PC', 'recovery kit, restore identity, new computer, reinstall windows, windows cant unlock your friends identity, second pc, link devices, two computers',
    `- **"Windows can't unlock your friends identity":** press **Try again** or restart the PC. Don't make a new identity.
- **New or reinstalled PC:** restore from your recovery kit, which is the file and the code. You keep the same friend code.
- **A second PC:** press **Link to my other PC** on the new one and **Link a new PC** on the old one.
Without the kit, a lost PC means a new identity.`, MITRA),
  a('sharing', 'What friends can see of my account (platinum, arsenal); stop sharing with someone',
    'What can my friends see?', 'choose what to share, share account, sharing settings, hide from friends, who sees my account, stop sharing, remove friend, friends see about me',
    `Only what you choose. **Mitra > Sharing** sets who reads each part (Arsenal, Mods, Quests and so on): **Nobody**, **Chosen friends** or **All friends**.
If you take someone off a part, they keep what they already had but get nothing new. Your account id, clan, trades, gifts and mail are never shared.`, MITRA),
  a('reportplayer', 'Reporting a person: spam, slurs, scams, harassment',
    'How do I report someone?', 'harassment, scam, scammer, rude, abuse, block, mute player, report user, moderators, toxic, spam, someone is harassing me',
    `- **On this Discord server:** right-click the person or their message, then **Apps > Report to moderators**. The person is not told.
- **In Mitra:** you can report a friend, a request or a squad post, and block in the same step.
- **In Warframe itself:** only Digital Extremes can act on that.`, MITRA),

  // Extras
  a('ai', 'The optional assistant inside Pantheon (Cephalon Metis, local AI, Ollama): switching it on, whether it uses ChatGPT',
    'What is the Cephalon, and does Pantheon use AI?', 'cephalon metis, local ai, ollama, artificial intelligence, chatbot, assistant, llm, model download, gpt',
    `**Cephalon Metis** answers questions about your account and the game from Pantheon's own data. Basic questions work at once, without an AI. For questions in any wording you can add an AI that runs on your PC in the free program Ollama, in **Settings > Cephalon Metis**. Nothing you ask it is sent anywhere.
The AI can be wrong: **What Pantheon looked up** shows what it was given.`, guide('cephalon-metis')),
  a('news', "Warframe's own patch notes and news, buffs and nerfs",
    'Where are the patch notes and Warframe news?', 'huginn, warframe news, update notes, hotfix, devstream, announcements, forum, dev workshop, buffs nerfs, number changes',
    `**Huginn** lists Digital Extremes' update notes, workshops and announcements. Open a release to see it by item, with what was buffed or nerfed. **For you** shows what touches your own gear.`, guide('huginn-des-news-and-patch-notes')),
  a('videos', 'YouTube videos and creators in Pantheon; the YouTube key',
    'How do I follow YouTube channels?', 'bragi, youtube, videos, creators, youtube key, api key, watch',
    `**Videos** (Bragi) in the sidebar plays Warframe videos. **Creators > Watch uploads** works at once. To follow channels and see their new videos, save your own free YouTube key on **Follow and add**.`, guide('bragi-videos')),
  a('iris', 'Iris, the website browser in Pantheon: opening the wiki or market in it, its ad blocker, adding a site',
    'How does the website browser work?', 'iris, warframe market in pantheon, wiki, browser, ad block, open sites, download stopped, add a site, bookmarks, sign in to websites',
    `**Iris** opens the Warframe sites on your list inside Pantheon, and blocks ads and trackers. Other links open in your normal browser, and downloads are stopped.
Change the list in **Settings > Data and sites > Site browser**. **Allow ads on this site** is under the Shield button.`, guide('iris-warframe-websites')),
  a('trainer', 'The Trainer, Start-Trainer.cmd',
    'What is the Trainer?', 'start-trainer.cmd, train, recordings, colosseum, ocr audit, trainer folder, delete recordings',
    `A separate tool, **Start-Trainer.cmd**, that records pictures of the Warframe window so Pantheon can learn to read it. You don't need it to use Pantheon. The recordings stay on your PC, 5 GB at most, and **Delete all recordings** removes them.`, guide('trainer-teaching-pantheon-to-read-warframes-screen')),
  a('sources', "Where Pantheon's data and drop chances come from",
    'Where does the data come from?', 'hermes, source, wiki data, public export, data accuracy, how do you get the data, wfcd, credits, get the data from, how do you know the drop chances',
    "From Digital Extremes' public game data and live info, drop tables parsed by the WFCD community, and the WARFRAME Wiki. **Hermes** lists every source and how old it is.", README),
  a('code', 'Open source, programming language, who makes Pantheon, contributing code',
    'Is Pantheon open source, and who makes it?', 'source code, github, repository, contribute, developer, who made, author, creator of pantheon, team, programming language, pull request',
    `One person makes Pantheon. Its code is public on GitHub, and \`AGENTS.md\` there holds the rules for changing it.
It is not affiliated with or endorsed by Digital Extremes.`, README),
  a('coming', 'What comes next in Pantheon and when; planned features',
    'What is coming next, and when?', 'roadmap, future, planned features, release date, next update of pantheon, when will, upcoming, eta, soon',
    `I have no dates to give. New versions are announced in the news channel, and **/notify** gets you a mention. In the ideas channel, a post marked **Planned** is on the list.`, NEWEST),
  a('idea', 'Suggesting a feature for Pantheon',
    'How do I suggest a feature?', 'feature request, suggestion, idea, feedback, wish, add support for, can you add, improvement',
    'Post it in the ideas channel, where others can talk about it. **/idea** opens a private form instead.', README),
  a('reportbug', 'Reporting a bug, contacting the team, getting help',
    'How do I report a bug?', 'bug report, send a bug, tell the developer, contact, support, get help, something broken, submit issue, private report, email',
    `**/report** opens a private form that only the Pantheon team reads. Say what you did, what you saw and which version you have. If others may have the same question, post in the help channel instead.`, TROUBLE),
  a('bot', 'This Discord bot itself: what can you do, who or what are you, do you keep my questions or read the chat',
    'What can this bot do, and what does it store?', 'discord bot, commands, are you a bot, who are you, are you ai, read my messages, bot privacy, does the bot read chat',
    `**/ask** finds an answer, **/status** shows the newest version and known problems, **/notify** gets you a mention for releases, and **/report** and **/idea** open private forms. Every answer was written by hand from Pantheon's own guide.
I don't read the server's messages, and I don't keep your questions.`, NOTICE)
];
