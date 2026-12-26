// The Download button. Without this script it leads to the newest release's page on GitHub, which always works. With it,
// one press asks GitHub which file is newest and starts that download. GitHub is asked only when the button is pressed.
(() => {
  const PAGE = 'https://github.com/pantheon-labs-hq/pantheon/releases/latest';
  const FILE = /^https:\/\/github\.com\/pantheon-labs-hq\/pantheon\/releases\/download\/[^/]+\/Pantheon-[\d.]+\.zip$/;
  const button = document.querySelector('a.get[data-newest]'), said = document.querySelector('.said');
  let busy = false;
  button.addEventListener('click', async (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // asked for a new tab: the release page opens there
    e.preventDefault();
    if (busy) return;
    busy = true;
    said.textContent = 'Asking GitHub for the newest version…';
    let to = PAGE;
    try {
      const r = await fetch('https://api.github.com/repos/pantheon-labs-hq/pantheon/releases/latest', { signal: AbortSignal.timeout(5000), credentials: 'omit', referrerPolicy: 'no-referrer' });
      const release = await r.json();
      const zip = release.assets.find((a) => FILE.test(a.browser_download_url));
      if (zip) { to = zip.browser_download_url; said.textContent = `${zip.name} is downloading. The next steps are below.`; }
    } catch { /* GitHub did not answer in time or refused: its page is the way */ }
    if (to === PAGE) said.textContent = 'Opening the download page on GitHub. The file is under Assets.';
    busy = false;
    location.href = to;
  });
})();
