// Shows the Tally form in the page. Tally's own script (embed.js) fits the frame's height to the form and passes the
// page's address line (?version=...) on to it. When that script can't load, the form still opens, in a tall frame.
(() => {
  const frame = document.querySelector('iframe[data-tally-src]');
  const plain = () => {
    if (frame.src) return;
    const url = new URL(frame.dataset.tallySrc);
    const version = new URLSearchParams(location.search).get('version');
    if (version) url.searchParams.set('version', version);
    url.searchParams.delete('dynamicHeight');
    frame.src = url.href;
  };
  // The link under the form carries the version too.
  const alone = document.querySelector('.alone a'), v = new URLSearchParams(location.search).get('version');
  if (v) alone.href += '?version=' + encodeURIComponent(v);
  const s = document.createElement('script');
  s.src = 'https://tally.so/widgets/embed.js';
  s.onload = () => (window.Tally ? window.Tally.loadEmbeds() : plain());
  s.onerror = plain;
  document.head.append(s);
})();
