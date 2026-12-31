// The terms of use and the privacy notice (/terms, /privacy). Version 1 was approved on 2026-12-25;
// version 2 says that a map tile's tileset is named with its planet, version 3 adds error reports,
// version 4 names Tally and Google Sheets (the two forms for players; only the privacy notice's words change),
// version 5 adds Pantheon's Discord server and its bot (bot/; again only the privacy notice),
// version 7 names Gmail and reCAPTCHA for the two forms, and the bot's AI model (only the privacy notice; 6 was never published),
// version 8 adds the staff's case posts, ban requests and monthly count on the Discord server (only the privacy notice),
// version 9 the website's box that shows who is online there (only the privacy notice).
// version 11 the private rooms with the staff on the Discord server, and written-down calls in them (only the privacy notice),
// version 12 the voice bot in public voice channels there (only the privacy notice),
// version 13 Discord's own Clips, version 14 corrections and summaries of calls, and staff meetings (only the privacy notice),
// version 15 who sees how much an identity sends, and the message about new players near their limit (only the privacy notice),
// version 16 the posts page, where a player reads posts in a browser, public posts, and the age of 18 (both),
// version 17 map tiles merged once a week on GitHub and fetched by every Pantheon, not only with a new version, and the sound
// Pantheon listens to, which never leaves the PC (only the privacy notice),
// version 18 map tiles the maintainer checks and corrects, one player's tile being enough then (only the privacy notice),
// version 19 map tiles sent without a switch, in Europe after a yes (only the privacy notice),
// version 20 the tags of a map tile: what happens in a room, in which type of mission and how often (only the privacy notice).
// version 21 profile pictures and pictures of items on the posts page, from Digital Extremes' server, and map replays in posts (only the privacy notice).
// version 22 a loadout on a post carries the stats worked out from its items and mods (only the privacy notice).
// version 23 a look on a post: a Warframe's cosmetic parts and colors (only the privacy notice).
// version 24 a loadout on a post carries Archon Shards, Focus ways, Forma, slot polarities and Rivens too (only the privacy notice).
// version 25 the names of supporters on the Discord server and the website, Ko-fi and PayPal, and thanks to players who help,
// the monthly spotlight and votes there (only the privacy notice).
// version 26 a name given in the two forms, to be thanked by in an update post, and GitHub among the places that show it (only the privacy notice).
// version 27 Ko-fi's box on the website's Support page, and how a supporter stays unnamed (only the privacy notice).
// version 28 the weekly copies of the relay's database (only the privacy notice).
// The owner approves each one before it is deployed.
// They are published by TERMS_DATE in wrangler.jsonc; with it empty both answer 404, and the relay takes no map tiles and no error reports.
// {version} {date} {host} {contact} {privacy} are filled in when served.
// A new version: change the text, raise TERMS_VERSION, set the new TERMS_DATE.

export const TERMS_VERSION = 28;

export const TERMS = `# Pantheon relay: terms of use

*Version {version}, published {date}*

## What this is

The Pantheon relay is a small free service that lets players of Warframe who use Pantheon (a fan-made build and
loadout planner) become friends and share what they choose with each other. It passes sealed messages between
Pantheon apps; it cannot read what is inside them.

It is run by Pantheon's maintainer as a hobby, on Cloudflare's servers, at {host}.

**Warframe is a game by Digital Extremes. Pantheon is a fan tool, not made or endorsed by them.** Using Pantheon or the
relay does not change Digital Extremes' own terms, which still apply to everything you do in the game.

One thing isn't sealed: a **public post**, which you choose to show to every player who is signed in (see Public posts).

## Who can use it

You must be **18 or older**. Pantheon asks you to tick "I am 18 or older" when you make your identity. The age was
13 before, so Pantheon asks everyone for the new tick. It never asks your birth date, and the tick stays on your PC. If we learn that someone under 18 is using the relay, we ban their
identity from it and delete everything else the relay holds for it.

## The rules

Before your first friend request, and before your first public post, Pantheon shows these rules and asks you to agree. They apply to everything you send
through the relay: requests and their notes, names, help lines, squad posts and searches, posts (also those Pantheon
makes for you, once you turn automatic posts on), public posts, trade lists, comments and anything else you share.

> **Pantheon friends: the rules**
> 1. Be decent. No harassment, hate, threats or slurs.
> 2. No sexual content, and nothing that puts children at risk.
> 3. No scams, no selling accounts or items for real money, no cheats or exploits.
> 4. Don't share other people's personal information, and don't pretend to be someone else.
> 5. Keep it about Warframe and friends. Spam is removed.

## Your in-game name and name search

Your identity's card carries the in-game name you give it. **By default your name is listed in the relay's name
directory**, so other Pantheon players who type your exact name can find your card and send you a request. Nobody can
browse the list; only the exact name finds you. Turn on **"Don't list my name"** in Pantheon to take your name out.

Anyone can claim any name. A card is only shown as belonging to the player of that name in the game once that player
has proved it with a whisper code in the game's own chat.

## Trading with friends

Pantheon can show a friend what you have spare to trade or give away, and what each of you still needs. It only shows
lists. **Every trade happens in Warframe itself, between the two of you, under Digital Extremes' rules.** The relay and
Pantheon take no part in it: they hold no items or platinum, don't check that a list is true or still up to date, and can't
undo a trade or get anything back. Being on a list is no promise to trade.

Selling items, platinum or accounts for real money is against rule 3, on trade posts as anywhere else.

## Public posts

You can show a single post to **everyone who is signed in** on the posts page. You choose it for that post; every new post
starts with your friends only. Nobody sees it without signing in.

- It shows your in-game name and your friend code. Players you don't know can read and copy it, so leave out anything you
  want to keep to yourself.
- Text only, at most 500 characters, without links. You can write 5 a day and keep 20, from a week after you first
  connected, and not while your identity is limited or banned.
- It is deleted after 90 days. You can delete it before that, in Pantheon.
- When several players report a post, it is hidden until a moderator has looked at it; a report that a child is in danger
  hides it at once. A moderator can remove a post that breaks the rules, and Pantheon then shows you why.
- Nobody checks a post before it shows. What players write there is theirs, not ours.

## Reporting

**Report** is on every friend, every friend request, every friend's squad post and post, and every
comment on a friend's post (its writer may not be your friend), and on every public post. You can report: harassment or hate,
sexual content, threats, spam or a scam, pretending to be someone else, real-money trading or account selling, cheats
or exploits offered, personal information about someone, **child safety**, or something else.

- A report sends the moderator the reason, your note and who you are reporting. For a friend request or a squad post it
  also sends its words, for a post (with what its card says) or a comment its first 200 characters, and for a friend request a fingerprint of the message (a hash, not the content), so the
  moderator can see that the relay carried it from that identity. A comment reaches you through the post's writer, so
  the relay has no record of who wrote it, and the moderator is told so. Nothing else of what friends share with you is sent:
  it is sealed, and the moderator cannot read it. For a public post, the moderator gets its words as the relay has them.
- Child-safety reports are handled first. Apparent child sexual abuse material is reported to NCMEC's CyberTipline, as
  US law requires, and leads to a ban.
- Threats and sharing someone's personal information are handled next, then the rest.

You can also report without Pantheon, by e-mail to **{contact}**.

## What happens when the rules are broken

A public post that breaks the rules is removed. Beyond that, most problems get a step at a time:

1. a **warning**;
2. a **7-day limit**: your friend requests wait in the "Filtered" list of the players you send them to,
   and you can't write public posts;
3. a **30-day ban** from the relay: your identity cannot send, share or be found by name, and its public posts
   are deleted;
4. a **ban for good**.

Child-safety cases, threats and sharing someone's personal information can lead straight to a ban.

Whenever we act on your identity, Pantheon shows you a **short statement of the reasons** on the You tab: what was
done, which rule, until when, and how to ask about it. To ask about a decision, write to {contact}.

Blocking needs nobody: you can block anyone at any time, and the relay then refuses everything they send to you. They
are not told. Your public posts and theirs are then hidden from each other. On the posts page you can also hide a player's
public posts from yourself.

## Limits

To keep the free service working for everyone, the relay limits how much each identity can do in a day (requests,
messages, shares, reports, public posts) and asks less of new identities in their first week. Pantheon tells you when a limit is
reached.

## Your data

What the relay keeps, for how long, and how to download or delete it is in the **privacy notice** ({privacy}). You can
download everything the relay holds for your identity, once a day, or delete it, from Pantheon.

## No guarantees

The relay is free and run as a hobby. It may be slow, go down, lose what it holds, or close; we will try to say so
ahead of time. It is provided "as is", without any warranty. Keep your own copy of anything that matters to you, above
all your identity's recovery kit: without it, nobody can restore your identity.

## Changes

If these terms change, the new version gets a new number and date here. A change to the rules asks every player to
agree again in Pantheon before their next friend request.

## Contact

{contact}: reports, questions about a decision, data requests, anything else.
`;

export const PRIVACY = `# Pantheon relay: privacy notice

*Version {version}, published {date}*

## In short

- **Nothing about you or your friends goes to the relay unless you make an identity and press Connect, and then only what
  you choose.** Two other things are sent, both described below: **map tiles** (shapes of rooms and what happens in them;
  in Europe only after you say yes) and **error reports** (what went wrong inside Pantheon, unless you turn them off).
- What you share with friends is **sealed**: only the friends you picked can open it. The relay passes it along and
  cannot read it. What you put in a squad search or a comment can also reach friends of that friend (see below).
- A **public post** isn't sealed: every player who is signed in can read it, and so can the relay. A post is public only if
  you choose that for it.
- The relay does see **who sends to whom, and when**, and when you are online. It cannot hide that from itself, and
  we would rather say so.
- The relay's database **never stores your IP address**.
- You can **download** or **delete** everything the relay holds for you, from Pantheon.

## What never leaves your PC

Your Digital Extremes account id and anything that points at your account or clan; the trades you made; your inventory as
a whole; your keys and your recovery kit (except inside the encrypted kit you save yourself); your "18 or older" tick;
your friend list as a whole (both except what a browser you let read posts gets, sealed: see Posts in a browser); the game's log (EE.log) itself and the **People you played
with** list; your PC's folders, screen size and Windows user name.

Also the sound your PC plays. Pantheon listens to it only in a Spy mission on Fornax, for the chime of a vault's Joker, and
does not save it.

A few things Pantheon learns from the game's log can go out, each described below: where you are playing (presence), a rare
drop (automatic posts), and a room's name, planet and tags (map tiles).

An error report can hold a few words of what Pantheon was working on when it failed. Pantheon takes out your Windows user
name, folders and account id before it sends one (see Error reports).

## What the relay holds, and who can see it

| What | Who can see it | How long |
|---|---|---|
| **Your card**: your identity's public keys, the public keys of your PCs, the in-game name you give it | any Pantheon player on the relay who looks you up | until you delete your identity |
| **Your name in the name directory** (on unless you turn on "Don't list my name"; exact name only, no browsing) | any Pantheon player who types your exact name | until you take it out |
| **When each of your PCs was added or removed** | the relay | until you delete your identity |
| **Mail**: requests and sealed messages waiting for you (also friends' profile pictures, comments and reactions, and linked friends' trade lists) | only you can open them; the relay sees sender, recipient, time and size | 30 days (a trade list 14), or until every PC of yours has taken it |
| **Who you block**, and whether you take friend requests | the relay (the people you block are not told) | until you unblock them or delete your identity |
| **Linking a second PC**: a few sealed messages between your own PCs | only your PCs can open them | 10 minutes, deleted within a day after |
| **What you share** (arsenal, mastery, presence, help lines, squad posts and searches, posts with their cards, comments and reactions...), each part with the friends the Sharing tab names for it (some parts start as "all my friends"; you can change each) | only the friends you gave it to; the relay sees whose it is, when, its size and which friends may read it | until a newer one replaces it; at most 180 days |
| **Sessions**: that your PC is signed in | the relay | 24 hours each, deleted within a day after |
| **Browsers you let read posts**: a sealed box and a public key for each (see Posts in a browser), its kind (such as "Chrome on Android"), which of your PCs let it in, when, its last visit, and which of the parts friends share with you are posts | only that browser can open the box; the relay sees the rest | until you sign it out, 30 days without a visit, or 90 days in any case; a link nobody opened, 10 minutes; deleted within a day after |
| **Public posts**: the words, what they are about (such as Build), the time, whether it is hidden after reports | every player who is signed in on the posts page, with your in-game name and your identity's public key; the relay; the moderators, when it is reported | until you delete it; at most 90 days, deleted within a day after |
| **Whose public posts you hid** on the posts page | the relay (the players you hide are not told) | until you show them again or delete your identity |
| **The send log**: for each message sent, a fingerprint of it (a hash, not the content), the sender, the PC and the time | the relay; the moderators, for a reported message; how many an hour, the maintainer and admins they trust (see Near the limit) | 30 days; a year when a report names it |
| **The key log**: a public record of card, PC-list and name changes, as hashes, so nobody can swap your keys unseen | anyone | kept for good (hashes only) |
| **Reports** you make or that name you: the reason, the note, the words of a reported request or squad post, the first 200 characters of a reported post (with what its card says) or comment, all words of a reported public post, the time, and a daily-scrambled form of the first part of the reporter's network address (used only to count several reports from one network once) | the moderators; who made a report and child-safety reports, only the maintainer and admins they trust | until the report is closed, then 1 year |
| **Moderation actions** on your identity and the statements of reasons | you (in Pantheon and in your download) and the moderators | kept, so that deleting your data does not lift a ban |
| **The moderation log**: which moderator looked you up, looked at how much you send, or decided something about you, and when (not in your download: it is there to check the moderators' work) | the maintainer and admins they trust | 1 year |
| **Daily counts** for the limits, with a daily-scrambled form of the IP address (or, for IPv6, of its first half) when an identity is made, a PC is linked, or map tiles or an error report are sent (changed every day, never the address itself) | the relay; how many messages, requests and shares your identity sent, the maintainer and admins they trust (see Near the limit) | 14 days |
| **Near the limit**: that you came near your daily limit for messages in your first week, when and at how many, and a higher limit if you were given one | the maintainer and admins they trust | 14 days; the higher limit, until your first week ends |

**Presence** ("online now") is off unless you turn it on, for friends only, and each one lasts 15 minutes. While it
is on, it shows your friends whether you are in a mission or a hub, and which. The relay can infer from it when you play, but
not where.

**Posts and comments.** Your posts go to the friends you chose. A comment you write on a friend's post goes to that
friend, whose Pantheon passes it on, with your name and your identity's public key, to everyone who gets the post. They
may not be your friends. Reactions are passed on as numbers, without names, but the post's writer sees who reacted.

A post can carry a card: a build, a loadout (the items you chose with their mods, Arcanes, Rivens, slot polarities and
Forma count, the Warframe's Archon Shards, the Focus ways you have on, and the stats worked out from all this), a look (a Warframe's cosmetic parts and colors, no picture of yours), a Riven with its stats, an item, an alert,
what you want and have to trade, or a map replay: a mission's map with its name, type, length and starting minute, the way you went and what happened where, and nothing about your squad mates.

**Automatic posts.** Off until you turn them on. Then Pantheon posts by itself when you finish a Prime set, reach a new
Mastery Rank or get a rare drop, each with its own switch, to the friends who get your posts. Such a post says what you
reached, not where or with whom you played. You can take it back; friends' Pantheons remove it at their next check.

**Squad posts and searches.** Friends who get your squad posts see what you want to play, when, what you bring, your note and
who has joined, by name. A search for a **relic squad** also shows them the names of the relics you hold of the era you
picked, not how many. If you ask to join a friend's relic squad, that friend gets the names of yours. Their search then shows
your name and the relics that everybody in the squad holds to the friends who get their squad posts. They may not be your
friends.

**Trade list and links.** Pantheon suggests what you have spare; nobody sees anything of it until you have saved the list and
linked with a friend, and both of you have said yes. The linked friend then sees:

- the items you marked to trade or to give away, with counts and ranks, of the kinds you chose to show them;
- the tradeable parts your goals and wishlist still need, and which goal each is for;
- which things on their list you own none of;
- when your inventory was last read.

You see the same of theirs. Never the rest of your inventory. Either of you can end the link at any time, and both Pantheons
delete the other's list, the other one at its next check. Removing or
blocking the friend, or "Forget me", does the same. In any case a list is no longer shown 14 days after the last one came. Nobody can take back what someone has already seen or copied.

**Trade posts.** What you want and what you have to trade, as a post: it goes to every friend who gets your posts, linked or
not, with counts and mod ranks but without prices.

**Posts in a browser.** From Pantheon you can let a browser, on your PC or your phone, show the posts your friends share with
you, your own, and public posts. There is no password. Pantheon makes a link that works once, within 10 minutes; the browser
and Pantheon then show the same number, and the browser gets nothing until you have said yes in Pantheon.

- **What that browser gets**: your name, your identity's public key, the names and public keys of your friends,
  which of the game's glyphs you and they wear as profile pictures, the public keys of players you muted or blocked (so that their comments
  stay hidden), and the keys that open posts and nothing else. Pantheon seals all of it to a key that the browser makes
  itself, so the relay can't open it.
- **What it can do**: read posts, report a public post, and hide a player's public posts. It can't post, send, read your
  messages or change anything else.
- **What stays in the browser**: its key, and one cookie that keeps it signed in, for 90 days at most. The page keeps no
  posts and has no trackers. Anyone who uses that browser can read the posts until you sign out, there or in Pantheon.
- **Pictures**: the page loads the game's own pictures from Digital Extremes' server (content.warframe.com): the glyphs of the
  players it shows, and what is in a build, a loadout, a look, a Riven, an item or a trade. Like any website, that server sees your
  IP address, your browser and which pictures it loads, so it can tell which glyphs and items were on your page. The page
  doesn't tell it whose glyphs they are, what the posts say or who you are.
- **What to know**: the page's program comes from the relay each time you open it. So with it you trust the relay more than
  you do in Pantheon itself: a relay that somebody changed to do harm could read what the page opens, **your friends' posts
  included**. The same is true when a friend of yours reads your posts in a browser. An automatic check compares the page
  with its published code every hour, but it could miss a change that only some visitors get.

**Public posts.** A post is public only if you choose "Everyone who is signed in" for it. It isn't sealed. Every player who is
signed in on the posts page can read it, with your in-game name and friend code, and could copy it. Nobody can take back what
someone has already seen. It isn't shown to players you blocked or who blocked you. Deleting it, "Forget me" or a ban takes it off the page.

**Profile picture.** Your friends get the id of the glyph you chose in Warframe, and so does a player you send a friend
request to, unless you change that on the Sharing tab. It travels sealed. A friend who lets a browser read posts gives it the
id too, sealed as well, and that browser loads the picture from Digital Extremes' server.

**Near the limit.** In its first week an identity may send fewer messages a day. When one comes near that limit, Pantheon's
maintainer is told, and can see how much it sent by day and by hour, to tell a busy new player from a flood and to allow more.
They can look at the same numbers for any identity, for example one that was reported. They see how much and when, not what
or to whom. The message that tells them comes from Pantheon's bot, through Discord, and doesn't say who it is about.

**What the relay learns anyway.** Even with everything sealed, the relay learns who exchanges messages with whom and
when, when you are online, and how many PCs you use. It never learns what is inside sealed messages or shares.

## Map tiles

Pantheon learns the rooms of Warframe's levels from your maps, and shares them so that everyone's maps get better. This is
**part of how Pantheon works, and there is no switch for it**. Pantheon tells you at least a day before it sends the first one.
**In the European Union, Iceland, Liechtenstein, Norway, Switzerland and the United Kingdom, Pantheon asks you first** and
sends nothing unless you say yes. You can change your answer at any time in Settings > Data and sites, and you get everyone's
map tiles either way. Your PC decides whether to ask, by Windows' region and time zone, and sends neither.

- **What is sent**: a room's outline, inner walls and doors, the tileset with its planet (such as Lua), the room's name, how
  good the reading is and how many of your missions showed it. Also the room's **tags**: what happens there (such as
  extraction, a Spy vault or a boss fight), where in the room, in which type of mission (such as Spy), and in how many of
  your missions of that type. Not your name, account or identity, your squad, a list of your missions, when you played, your
  path through the level, or any picture.
- **What the relay keeps with it**: a random tag, different for each tileset, so your PC can replace or delete what it sent;
  the day it came; and a scrambled form of the first part of your network address, also different for each tileset, used
  only to see that tiles come from different networks. The address itself is not stored.
- **How long**: until your PC sends a better one, at most 180 days. You can delete it from Pantheon at any time: the tiles you delete are not sent again, but rooms your PC
  learns later are. Rooms and tags that
  several players agree on, and rooms that Pantheon's maintainer has checked and corrected, are merged into Pantheon's
  common map tiles. For a checked room one player's tile is enough, and the relay keeps a copy of what was checked, right or
  wrong, after that player's own is gone. None of these hold anything about who sent them, so they can't be taken out again.
- **Where they are merged**: once a week, on GitHub's computers, by a program of Pantheon's that anyone can read. It gets the
  checked rooms, the tiles, the day each tile came, and plain numbers that tell PCs and networks apart; not the
  random tag and not the scrambled address.
- **Who can see it**: Pantheon's maintainer. The merged rooms are public: they are published on GitHub, and every copy of
  Pantheon fetches them.

## Error reports

When something goes wrong inside Pantheon, or it crashes, it reports that so the fault can be repaired. This is **on unless
you turn it off**, in Settings > Data and sites. Pantheon tells you before it sends the first one, and shows you there what
it would send.

- **What is sent**: which part of Pantheon failed, the kind of error and its text, the places in Pantheon's own code that
  led to it, how often it happened, whether this is the first time your PC reports it, and the versions of Pantheon and
  Windows. Not your name, account or identity, your inventory, the game's log, a picture, or the time it happened.
- **What is taken out first**, on your PC and again by the relay: folders and file names, your Windows user name and your PC's
  name, web and network addresses, e-mail addresses, long ids and keys, and words in quotation marks that are not names from
  Pantheon's code. This is done by rules. A rule can miss something, such as a player's name in the middle of an error's text.
- **What the relay keeps with it**: the day it came. Nothing says which player or PC sent it, or that two reports came
  from the same one. That is also why a report cannot be found again to delete it for you.
- **How long**: until nobody has reported that error for 180 days. Then it is deleted within a day.
- **Who can see it**: Pantheon's maintainer, and the tools the maintainer uses to repair Pantheon, which include an AI
  assistant (Claude, by Anthropic).

## Weekly copies

Once a week the relay copies part of its database, so that a mistake found late can be repaired.

- **What is in a copy**: your card, the public keys of your PCs and when each was added or removed, your name in the name
  directory, who you block and whether you take friend requests, reports with the send-log entries they hold, moderation actions, the moderation log and the
  moderators' names, the key log, error reports, and the map tiles that were checked.
- **What is not**: mail, what you share with friends and who may read it, public posts, sign-ins, browsers, daily counts,
  and the map tiles your PC sent.
- **Where it is, and who can see it**: in private storage at Cloudflare. Only Pantheon's maintainer can open it, and takes it
  out only to repair the relay.
- **How long**: 4 weeks. What you delete is gone from every copy within 30 days, and a copy keeps nothing longer than the
  times above allow.
- **If we ever have to use one**, we first take out everyone who has pressed "Forget me" since. Other things you changed
  after the copy was made, such as who you block, may then be as they were before.

Cloudflare can also take the whole database back to any moment of the last 7 days.

## Reports and moderation

If you report something, the moderators see the report: who it names, the reason, your note and, for a
friend request or squad post, its words; for a post or a comment, its first 200 characters; for a public post, all of its words; for a friend request, also
the relay's record that it came from that identity. Nothing else friends share with you is sent. Moderation is done by Pantheon's
maintainer and the moderators they pick, on a web page of its own that only they can open. Who
made a report, and child-safety reports, are shown only to the maintainer and admins they trust. For the
moderators, the relay keeps a name, their devices' public keys and what they did there.

Child-safety reports that show apparent child sexual abuse material are passed to NCMEC's CyberTipline, as US law
requires.

## Your choices and rights

- **Delete** a public post, or sign a browser out, at any time, from Pantheon.
- **Turn things off**: error reports, every shared part, presence, automatic posts, a link with a friend and the name directory listing can
  be turned off in Pantheon.
  Turning one off stops it at once, and the old copies expire.
- **Block** anyone: the relay then refuses everything they send to you.
- **Download** everything the relay holds for your identity, from Pantheon, once a day.
- **Delete** it, from Pantheon ("Forget me on this relay"; not in the 72 hours after a change to your PCs). Kept after
  that: moderation actions on your identity (so a ban stays), the moderation log's lines (1 year), reports you made or that name you (until 1 year after
  they close), the send-log entries a report holds, and the key log's hashes, so the record stays whole. The weekly copies
  lose the rest within 30 days (see Weekly copies). Deleting may
  also have to wait while the relay must keep data for a report that is being looked into.
- **Map tiles**: delete those you sent, and in the countries named under Map tiles, say yes or no to sending them.
- **Object or ask**: write to {contact} about anything we do with your data.

## Other services

- **Cloudflare** runs the relay's servers. It sees the traffic they carry, including your IP address, under its own
  privacy policy. The relay's stored logs do not hold your IP address: they keep only the relay's own error messages
  (about one request in ten), for 7 days.
- **Tally and Google** handle the forms "Report a problem" and "Share an idea". They get something only if you open a
  form. The link carries Pantheon's version number. What you write or attach goes to Tally when you send it. A copy goes
  to a private Google Sheet of Pantheon's maintainer, and a problem report also goes to the maintainer's Gmail inbox. An
  email address is optional, and so is a name to thank you by. If you give a name and what you sent leads to a change, the
  update post about it may show that name to everyone on Discord, GitHub, Ko-fi and our website. Without one, we don't name
  you for it. A name in a post stays there until you ask us to take it out. Google's reCAPTCHA checks that a person, not
  a program, sends the form: for that, Google gets your IP address and details of your browser and of how you use the
  page, and may set a cookie. Tally also sees your IP address, as any website does. Both work under their own privacy
  policies. We keep answers until we delete them; write to us to have yours deleted.
- **Ko-fi and PayPal** handle tips. Our website's Support page shows a box made by Ko-fi. When you open that page, Ko-fi, and
  the services it loads there for payments, get your IP address, as any website does, and may set cookies, even if you don't
  tip. Our other pages and our Discord server only link to our Support page or our Ko-fi page. If you tip, Ko-fi gets what you
  enter there, and PayPal takes the payment, also when you use a card. We see what they show the one who is paid, such as your
  name, email address, message and amount. Both work under their own privacy policies.
- **GitHub** runs the weekly program that merges map tiles (see Map tiles) and publishes the merged rooms. When your Pantheon
  looks for newer ones, or for a new version, GitHub sees your IP address, as any website does. It works under its own
  privacy policy.
- **Digital Extremes** (DE): the relay sends nothing to DE. A browser that shows posts loads the game's pictures of glyphs
  and items from DE's server, as described under Posts in a browser. DE works under its own privacy policy.

## The Discord server

**Discord** hosts Pantheon's server, under its own privacy policy. Pantheon's bot there works only when someone uses a
command or a button, or tips. It does not read or store the server's messages, except one that somebody reports or suggests
for the monthly spotlight, and, apart from the message about the limit
described under Near the limit, it is not connected to your Pantheon or your
identity on the relay.

- **What it keeps**, on Cloudflare: when the staff warn, time out, remove or ban someone, or ask for a ban, that
  person's Discord id, who did it, why and when; and for two days, how many reports you sent.
- **If someone reports you or your message**, the moderators get the message's words, or what was said about you, and
  who reported it, in a private channel.
- **When the staff talk over a difficult case**, the bot opens a post in a private channel, with that person's Discord
  name and id, what it is about, and what the staff did about them in the last year.
- **Each month**, the bot tells the server's admins how many actions each staff member took.
- **If you ask to talk to the staff**, the bot opens a private room on Discord for you and the staff who handle it, and
  deletes it a day after it is closed. The bot does not read it. For a year, it keeps your Discord id, what kind of
  request it was, who handled it, when, and the outcome the staff write.
- **If you and a staff member agree to a voice call there**, a voice room opens for you two. If you were both asked and
  agreed, our voice bot joins and turns what you say into text on the maintainer's computer. No sound is kept. You
  both see the text in your private room, and for 24 hours each of you can correct it. Your correction goes under the
  line, with your name. An AI model on that computer may also write a short summary for the staff, which can be wrong.
  The staff get all of this in a private channel. It is deleted after 30 days, with the corrections our bot keeps on
  Cloudflare. Your room stays for at least a day after the text arrives.
- **Staff meetings.** Our voice bot can write down a staff meeting, but only what those say who agreed. The text goes to
  a staff channel, with a summary by the same AI model: who led, who spoke when, and the main points. The text is deleted
  after 30 days, and the summary after a year.
- **Voice channels.** In voice channels marked as moderated, a bot turns what is said into text, on a PC of the server's
  owner, to find threats, hate speech, harassment and loud noise. A note in the channel's text chat tells you so when you
  join, and nobody is listened to before it. No sound is recorded or kept. What nobody flagged is forgotten after two
  minutes. When something is flagged, the staff get the words from half a minute before and after it, with your Discord
  name. They are deleted after 14 days, or at once when it was nothing. A person decides about every warning or timeout.
  If you don't want this, use a channel that is not marked, or text.
- **Discord's Clips.** Our bots keep no sound. Other people in a call may still record it with Discord's Clips. To keep
  your voice out of their clips, turn off "Use my voice in others' Clips" in your Discord settings, under Data & Privacy.
- **Our website's Discord page** shows a box made by Discord, with who is online on the server: the name and picture
  they use there. Discord gets your IP address when you open that page, as any website does.
- **If you tip on Ko-fi**, Ko-fi tells our bot, which thanks you in a public channel. The bot shows
  the name you gave on Ko-fi: in that channel, in the posts about new versions that come out while you support Pantheon, and
  on our website. If you leave the name blank there, or mark your message there as private, the bot shows and keeps no name.
  Ko-fi may still show your name on our page there. The bot keeps the name, when you tipped and
  whether monthly, for a year. The names of founding supporters, who tipped before our first goal was reached, stay on our
  website until they ask us to remove them. The bot adds the amount to one total and does not keep it, your message or your
  email address. A name in a post about a new version stays there until you ask us to remove it. You can do that at any time.
- **Our website's Support page and posts about new versions** get these names from our bot's address, on Cloudflare, which
  sees your IP address, as any website does. The bot does not store it.
- **If the staff thank you for helping**, with an idea, a bug report or maps, the bot gives you a role and keeps your Discord
  id and what you helped with for a year. The thank-you stands in the channel where it was given, if everyone can read that
  channel. Update posts on Discord, GitHub, Ko-fi and our website name you only if you choose a name with the bot, or give one
  in a form (see Tally and Google). You can change the name you chose with the bot, or take it out, at any time with /credit;
  posts that are already out keep it unless you ask us. The bot deletes the name when it deletes the last thing you helped with.
- **If someone suggests your message for the monthly spotlight**, the staff get its words and its picture, and who suggested it,
  in a private channel, for up to a year. The bot asks you before it is shown to everyone, and shows it only if you say yes.
- **Votes** on the server are Discord's own polls. Others can see what you voted for. The bot does not keep it.
- **If you ask the bot a question**, an AI model at Cloudflare picks which of our written answers fits. It gets your
  question, but not your name or Discord id. Cloudflare does not keep the question or train on it, and neither does the
  bot. For two days, the bot keeps how many questions you asked.
- **How long**: a year, then the bot deletes them, and its posts about cases too.
- To see or delete what it holds about you, write to {contact}. We may keep a ban, so that it stays.

## Age

The relay is for players 18 and older. Pantheon asks for a tick, never a birth date, and the tick stays on your PC. If
we learn a player is under 18, we ban their identity from the relay and delete everything else it holds for it. Only
the ban (as a fingerprint, so the same identity cannot come back) and any report still open about it are kept. They or
a parent can also delete it from Pantheon, or by writing to {contact}.

## Changes

A new version of this notice gets a new number and date here.

## Contact

{contact}
`;
