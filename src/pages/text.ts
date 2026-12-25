// The terms of use and the privacy notice (/terms, /privacy), version 1. The text is the owner's (answers of 2026-12-21,
// checked against what the relay and Pantheon 0.1.91 do). Both answer 404 until TERMS_DATE is set in wrangler.jsonc: a
// deploy of this code publishes nothing by itself. {version} {date} {host} {contact} {privacy} are filled in when served.
// A new version: change the text, raise TERMS_VERSION, set the new TERMS_DATE.

export const TERMS_VERSION = 1;

export const TERMS = `# Pantheon relay: terms of use

*Version {version}, published {date}*

## What this is

The Pantheon relay is a small free service that lets players of Warframe who use Pantheon (a fan-made build and
loadout planner) become friends and share what they choose with each other. It passes sealed messages between
Pantheon apps; it cannot read what is inside them.

It is run by Pantheon's maintainer as a hobby, on Cloudflare's servers, at {host}.

**Warframe is a game by Digital Extremes. Pantheon is a fan tool, not made or endorsed by them.** Using Pantheon or the
relay does not change Digital Extremes' own terms, which still apply to everything you do in the game.

## Who can use it

You must be **13 or older**. Pantheon asks you to tick "I am 13 or older" when you make your identity. It never asks
your birth date, and the tick stays on your PC. If we learn that someone under 13 is using the relay, we ban their
identity from it and delete everything else the relay holds for it.

## The rules

Before your first friend request, Pantheon shows these rules and asks you to agree. They apply to everything you send
through the relay: requests and their notes, names, help lines, squad posts and anything you share.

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

## Reporting

**Report** is on every friend, every friend request and every friend's squad post. You can report: harassment or hate,
sexual content, threats, spam or a scam, pretending to be someone else, real-money trading or account selling, cheats
or exploits offered, personal information about someone, **child safety**, or something else.

- A report sends the moderator the reason, your note and who you are reporting. For a friend request or a squad post it
  also sends its words, and for a friend request a fingerprint of the message (a hash, not the content), so the
  moderator can see that the relay carried it from that identity. Nothing else of what friends share with you is sent:
  it is sealed, and the moderator cannot read it.
- Child-safety reports are handled first. Apparent child sexual abuse material is reported to NCMEC's CyberTipline, as
  US law requires, and leads to a ban.
- Threats and sharing someone's personal information are handled next, then the rest.

You can also report without Pantheon, by e-mail to **{contact}**.

## What happens when the rules are broken

Most problems get a step at a time:

1. a **warning**;
2. a **7-day limit**: your friend requests wait in the "Filtered" list of the players you send them to;
3. a **30-day ban** from the relay: your identity cannot send, share or be found by name;
4. a **ban for good**.

Child-safety cases, threats and sharing someone's personal information can lead straight to a ban.

Whenever we act on your identity, Pantheon shows you a **short statement of the reasons** on the You tab: what was
done, which rule, until when, and how to ask about it. To ask about a decision, write to {contact}.

Blocking needs nobody: you can block anyone at any time, and the relay then refuses everything they send to you. They
are not told.

## Limits

To keep the free service working for everyone, the relay limits how much each identity can do in a day (requests,
messages, shares, reports) and asks less of new identities in their first week. Pantheon tells you when a limit is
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

- **Nothing leaves your PC for the relay unless you make an identity and press Connect, and then only what you choose.**
- What you share with friends is **sealed**: only the friends you picked can open it. The relay passes it along and
  cannot read it.
- The relay does see **who sends to whom, and when**, and when you are online. It cannot hide that from itself, and
  we would rather say so.
- The relay's database **never stores your IP address**.
- You can **download** or **delete** everything the relay holds for you, from Pantheon.

## What never leaves your PC

Your Digital Extremes account id and anything that points at your account, clan or trades; your inventory as a
whole; your keys and your recovery kit (except inside the encrypted kit you save yourself); your "13 or older" tick;
your friend list as a whole; the game's log (EE.log) and everything read from it, including the **People you played
with** list; your PC's folders, screen size and Windows user name.

## What the relay holds, and who can see it

| What | Who can see it | How long |
|---|---|---|
| **Your card**: your identity's public keys, the public keys of your PCs, the in-game name you give it | any Pantheon player on the relay who looks you up | until you delete your identity |
| **Your name in the name directory** (on unless you turn on "Don't list my name"; exact name only, no browsing) | any Pantheon player who types your exact name | until you take it out |
| **When each of your PCs was added or removed** | the relay | until you delete your identity |
| **Mail**: requests and sealed messages waiting for you | only you can open them; the relay sees sender, recipient, time and size | 30 days, or until every PC of yours has taken it |
| **Who you block**, and whether you take friend requests | the relay (the people you block are not told) | until you unblock them or delete your identity |
| **Linking a second PC**: a few sealed messages between your own PCs | only your PCs can open them | 10 minutes, deleted within a day after |
| **What you share** (arsenal, mastery, presence, help lines, squad posts...), each part only if you turned it on | only the friends you gave it to; the relay sees whose it is, when, its size and which friends may read it | until a newer one replaces it; at most 180 days |
| **Sessions**: that your PC is signed in | the relay | 24 hours each, deleted within a day after |
| **The send log**: for each message sent, a fingerprint of it (a hash, not the content), the sender, the PC and the time | the relay; the moderator, for a reported message | 30 days; a year when a report names it |
| **The key log**: a public record of card, PC-list and name changes, as hashes, so nobody can swap your keys unseen | anyone | kept for good (hashes only) |
| **Reports** you make or that name you: the reason, the note, the words of a reported request or squad post, the time, and a daily-scrambled form of the first part of the reporter's network address (used only to count several reports from one network once) | the moderator | until the report is closed, then 1 year |
| **Moderation actions** on your identity and the statements of reasons | you (in Pantheon and in your download) and the moderator | kept, so that deleting your data does not lift a ban |
| **Daily counts** for the limits, with a daily-scrambled form of the IP address (or, for IPv6, of its first half) when an identity is made or a PC is linked (changed every day, never the address itself) | the relay | 14 days |

**Presence** ("online now") is off unless you turn it on, for friends only, and each one lasts 15 minutes. While it
is on, it shows your friends (and lets the relay infer) when you play.

**What the relay learns anyway.** Even with everything sealed, the relay learns who exchanges messages with whom and
when, when you are online, and how many PCs you use. It never learns what is inside sealed messages or shares.

## Reports and moderation

If you report something, the moderator sees the report: who made it, who it names, the reason, your note and, for a
friend request or squad post, its words; for a friend request, also the relay's record that it came from that identity. Nothing else friends share with you is sent. Moderation is done by Pantheon's
maintainer.

Child-safety reports that show apparent child sexual abuse material are passed to NCMEC's CyberTipline, as US law
requires.

## Your choices and rights

- **Turn things off**: every shared part, presence and the name directory listing can be turned off in Pantheon.
  Turning one off stops it at once, and the old copies expire.
- **Block** anyone: the relay then refuses everything they send to you.
- **Download** everything the relay holds for your identity, from Pantheon, once a day.
- **Delete** it, from Pantheon ("Forget me on this relay"; not in the 72 hours after a change to your PCs). Kept after
  that: moderation actions on your identity (so a ban stays), reports you made or that name you (until 1 year after
  they close), the send-log entries a report holds, and the key log's hashes, so the record stays whole. Deleting may
  also have to wait while the relay must keep data for a report that is being looked into.
- **Ask**: {contact} for anything about your data.

## Other services

- **Cloudflare** runs the relay's servers. It sees the traffic they carry, including your IP address, under its own
  privacy policy. The relay's stored logs do not hold your IP address: they keep only the relay's own error messages
  (about one request in ten), for 7 days.
- **Digital Extremes**: the relay sends nothing to DE.

## Age

The relay is for players 13 and older. Pantheon asks for a tick, never a birth date, and the tick stays on your PC. If
we learn a player is under 13, we ban their identity from the relay and delete everything else it holds for it. Only
the ban (as a fingerprint, so the same identity cannot come back) and any report still open about it are kept. They or
a parent can also delete it from Pantheon, or by writing to {contact}.

## Changes

A new version of this notice gets a new number and date here.

## Contact

{contact}
`;
