// The bot's longer texts. The help answers follow the public README, INSTALL.md and docs/security.md: change them together.
const REPO = 'https://github.com/pantheon-labs-hq/pantheon';
export const FORMS = { report: 'https://tally.so/r/7XZ7y6', idea: 'https://tally.so/r/Qo0NGl' };

export const HELP: Record<string, { name: string, text: string }> = {
  install: { name: 'Installing Pantheon', text: `**Installing Pantheon** (Windows 10 or 11)
1. Download **Pantheon-<version>.zip** from the [newest release](<${REPO}/releases/latest>).
2. Right-click the zip, choose **Properties**, tick **Unblock** if it is there, then **OK**.
3. Right-click the zip, **Extract All...**, and pick a folder you will keep.
4. In it, double-click **Start-Pantheon.cmd**. If Windows SmartScreen asks, choose **More info**, then **Run anyway**. Windows asks because Pantheon is plain scripts, not a signed program.` },
  update: { name: 'Updating Pantheon', text: `**Updating Pantheon**
Pantheon looks for a new version every 6 hours. To look at once, open **Settings > Update** and press **Look for updates now**. Your settings, builds and account data are kept.
You can also close Pantheon and unpack the [newest release](<${REPO}/releases/latest>) yourself.` },
  data: { name: 'What Pantheon stores and sends', text: `**What Pantheon stores and sends**
Your account, builds and missions are kept on your PC. Pantheon never clicks, types or reads the game's memory.
[Security and privacy](<${REPO}/blob/master/docs/security.md>) lists every request it makes and when. The [privacy notice](<https://relay.pantheon-labs-hq.com/privacy>) covers Pantheon's own server and this bot.` },
  trouble: { name: "Something doesn't work", text: `**Something doesn't work**
The [troubleshooting page](<${REPO}/blob/master/docs/troubleshooting.md>) covers the common ones. If yours isn't there, ask in the help channel, or use **/report** to send it privately.` },
  guide: { name: 'How to use a page', text: `The [user guide](<${REPO}/blob/master/docs/user-guide.md>) goes through Pantheon page by page. In Pantheon, **All pages > Take the tour** shows you around.` }
};
