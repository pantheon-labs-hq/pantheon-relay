// The art that waits for server boosts, all in bot/assets/boost. src/boost.ts puts each piece up once its level is there.
import type { Env } from './env';

export interface Picture {
  key: string; what: string; file: string; place: 'icon' | 'splash' | 'banner'; feature: string;
  /** What it may take the place of, besides an empty place: one exact picture (Discord's hash), or an earlier piece here. */
  over?: string; after?: string;
}
export interface RoleIcon { key: string; what: string; file: string; role: (env: Env) => string }
export interface Sticker { file: string; name: string; description: string; tags: string; level: number }
export const ART: { pictures: Picture[], roles: RoleIcon[], stickers: Sticker[] } = {
  pictures: [
    { key: 'icon', what: 'the moving server icon', file: 'icon.gif', place: 'icon', feature: 'ANIMATED_ICON', over: 'e40ee75da7e4ac51864931cbd7eea839' },   // over: the icon the server has had since 2026-12-26
    { key: 'splash', what: 'the invite background', file: 'splash.jpg', place: 'splash', feature: 'INVITE_SPLASH' },
    { key: 'banner', what: 'the server banner', file: 'banner.jpg', place: 'banner', feature: 'BANNER' },
    { key: 'banner-moving', what: 'the moving server banner', file: 'banner.gif', place: 'banner', feature: 'ANIMATED_BANNER', after: 'banner' }
  ],
  // Admin and the bot's own role stand too high for the bot to change.
  roles: [
    { key: 'role-moderator', what: "the icon for Moderator", file: 'role-moderator.png', role: (env) => env.ROLE_MODERATOR },
    { key: 'role-helper', what: "the icon for Helper", file: 'role-helper.png', role: (env) => env.ROLE_HELPER },
    { key: 'role-release-news', what: "the icon for Release news", file: 'role-release-news.png', role: (env) => env.ROLE_NEWS }
  ],
  stickers: [
    { level: 1, file: 'sticker-ask-the-well.png', name: "Ask the well", description: "The well knows. Ask, and see what comes up.", tags: '🔮' },
    { level: 1, file: 'sticker-big-damage.png', name: "Big damage", description: "That hit hard.", tags: '⚡' },
    { level: 1, file: 'sticker-fair-trade.png', name: "Fair trade", description: "A good deal for both sides.", tags: '🤝' },
    { level: 1, file: 'sticker-light-the-way.png', name: "Light the way", description: "Follow the torch.", tags: '🔦' },
    { level: 1, file: 'sticker-loot.png', name: "Loot!", description: "The jar was not empty.", tags: '🏺' },
    { level: 1, file: 'sticker-new-version.png', name: "New version", description: "A new version of Pantheon is out.", tags: '📯' },
    { level: 1, file: 'sticker-on-my-way.png', name: "On my way", description: "Coming, with wings on.", tags: '🏃' },
    { level: 1, file: 'sticker-one-more-run.png', name: "One more run", description: "Just one. Honest.", tags: '⏳' },
    { level: 1, file: 'sticker-spun-by-fate.png', name: "Spun by fate", description: "The thread goes where it goes.", tags: '🧵' },
    { level: 1, file: 'sticker-welcome.png', name: "Welcome", description: "Come in, the fire is lit.", tags: '👋' },
    { level: 2, file: 'sticker-good-morning.png', name: "Good morning", description: "The sun is up.", tags: '☀️' },
    { level: 2, file: 'sticker-good-night.png', name: "Good night", description: "Enough for today.", tags: '🌙' },
    { level: 2, file: 'sticker-good-tune.png', name: "Good tune", description: "Music to the ears.", tags: '🎵' },
    { level: 2, file: 'sticker-hold-the-line.png', name: "Hold the line", description: "Shields up.", tags: '🛡️' },
    { level: 2, file: 'sticker-it-broke.png', name: "It broke", description: "Something fell off.", tags: '🏚️' },
    { level: 2, file: 'sticker-making-waves.png', name: "Making waves", description: "That stirred things up.", tags: '🌊' },
    { level: 2, file: 'sticker-ready.png', name: "Ready!", description: "Helmet on, let us go.", tags: '🫡' },
    { level: 2, file: 'sticker-thank-you.png', name: "Thank you", description: "With a laurel.", tags: '💛' },
    { level: 2, file: 'sticker-unlocked.png', name: "Unlocked", description: "That one is open now.", tags: '🔑' },
    { level: 2, file: 'sticker-victory.png', name: "Victory", description: "To the winner, the cup.", tags: '🏆' },
    { level: 3, file: 'sticker-critical.png', name: "Critical!", description: "A flash and a crack.", tags: '💥' },
    { level: 3, file: 'sticker-i-saw-that.png', name: "I saw that", description: "The raven misses nothing.", tags: '👀' },
    { level: 3, file: 'sticker-lit.png', name: "Lit!", description: "The torch burns.", tags: '🔥' },
    { level: 3, file: 'sticker-waiting.png', name: "Waiting...", description: "Turn the glass once more.", tags: '⌛' },
    { level: 3, file: 'sticker-weighing-it.png', name: "Weighing it", description: "Give the scales a moment.", tags: '⚖️' },
    { level: 3, file: 'sticker-well-fought.png', name: "Well fought", description: "Heart in it to the end.", tags: '❤️' }
  ]
};
