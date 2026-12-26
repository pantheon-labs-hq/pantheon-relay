// The help page's search. It only hides the answers that don't fit the words typed, here in the page: nothing typed is
// sent anywhere. Without JavaScript the box stays hidden and every answer is still there.
(() => {
  const form = document.querySelector('.find'), box = form.querySelector('input'), count = form.querySelector('.count');
  const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '');
  const all = [...document.querySelectorAll('details')].map((el) => ({ el, title: plain(el.querySelector('summary').textContent), text: plain(el.textContent + ' ' + el.dataset.also) }));
  const groups = [...document.querySelectorAll('.group')], jump = document.querySelector('.jump');
  const find = () => {
    const words = plain(box.value).split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
    let n = 0;
    for (const a of all) {
      const fits = words.every((w) => a.text.includes(w));
      a.el.hidden = !fits;
      if (fits) n++;
    }
    for (const g of groups) g.hidden = !g.querySelector('details:not([hidden])');
    jump.hidden = words.length > 0;
    count.textContent = !words.length ? '' : n === 0 ? 'No answer has all of those words. Try fewer, or ask on Discord.' : n === 1 ? '1 answer' : `${n} answers`;
  };
  // A link such as /help#install opens that answer.
  const open = () => {
    const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el && el.tagName === 'DETAILS') { el.open = true; el.scrollIntoView(); }
  };
  form.hidden = false;
  form.addEventListener('submit', (e) => e.preventDefault());
  box.addEventListener('input', find);
  addEventListener('hashchange', open);
  find();
  open();
})();
