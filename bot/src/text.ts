// The bot's longer texts. The help answers follow the public README, INSTALL.md and docs/security.md: change them together.
const REPO = 'https://github.com/pantheon-labs-hq/pantheon';
export const SITE = 'https://www.pantheon-labs-hq.com', BARE_SITE = 'https://pantheon-labs-hq.com';   // the bare one only leads to the first
export const FORMS = { report: `${SITE}/report`, idea: `${SITE}/idea` };

const DOWNLOAD: [string, string] = ['Download', `${SITE}/download`], ANSWERS: [string, string] = ['All answers', `${SITE}/help`];

/** "button" is the page of the website that goes with the answer. A button to the front page follows it. */
export const HELP: Record<string, { name: string, text: string, button?: [label: string, url: string] }> = {
  install: { name: 'Installing Pantheon', button: DOWNLOAD, text: `For Windows 10 or 11.
1. Download **Pantheon-<version>.zip** from the [download page](${SITE}/download).
2. Right-click the zip, choose **Properties**, tick **Unblock** if it is there, then **OK**.
3. Right-click the zip, **Extract All...**, and pick a folder you will keep.
4. In it, double-click **Start-Pantheon.cmd**. If Windows SmartScreen asks, choose **More info**, then **Run anyway**. Windows asks because Pantheon is plain scripts, not a signed program.` },
  update: { name: 'Updating Pantheon', button: DOWNLOAD, text: `Pantheon looks for a new version every hour and installs it by itself, outside your missions. To look at once, open **Settings > Update** and press **Look for updates now**. Your settings, builds and account data are kept.
You can also close Pantheon and unpack the [newest version](${SITE}/download) yourself.` },
  data: { name: 'What Pantheon stores and sends', text: `Your account, builds and missions are kept on your PC. Pantheon never clicks, types or reads the game's memory.
[Security and privacy](${REPO}/blob/master/docs/security.md) lists every request it makes and when. The [privacy notice](https://relay.pantheon-labs-hq.com/privacy) covers Pantheon's own server and this bot.` },
  trouble: { name: "Something doesn't work", button: ANSWERS, text: `The [troubleshooting page](${REPO}/blob/master/docs/troubleshooting.md) covers the common ones. If yours isn't there, ask in the help channel, or use **/report** to send it privately.` },
  guide: { name: 'How to use a page', button: ANSWERS, text: `The [user guide](${REPO}/blob/master/docs/user-guide.md) goes through Pantheon page by page. In Pantheon, **Take the tour**, at the bottom of **Go to** (Ctrl+K), shows you around.` }
};
