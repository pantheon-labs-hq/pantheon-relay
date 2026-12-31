// Shows who supports Pantheon: the wall and the goal on /support, and the names under an update's post in /news. The Discord
// bot has the names (bot/src/supporters.ts), so one that is taken away there is gone here too. Without this script, or when
// the bot doesn't answer, the pages say the same without names. A name is only ever put in as text.
(() => {
  const find = (s) => document.querySelector(s), show = (e, text) => { e.textContent = text; e.hidden = false; };
  const ask = async (what) => {
    const r = await fetch(`https://bot.pantheon-labs-hq.com/supporters/${what}`, { signal: AbortSignal.timeout(8000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };
  const and = (list) => list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];

  async function post(part) {
    const { names, others } = await ask(part.dataset.thanks);
    if (!names.length && !others) return;
    const who = [...names, ...(others ? [`${names.length ? 'others' : 'supporters'} who would rather not be named`] : [])];
    part.querySelector('p').textContent = `Thank you to those who supported Pantheon when this version came out: ${and(who)}.`;
    part.hidden = false;
  }
  async function wall(list) {
    const { names, others, founders, goal } = await ask('now');
    if (goal) {
      const box = find('.goal');
      box.querySelector('progress').value = goal.percent;
      box.querySelector('p').textContent = goal.percent >= 100 ? 'The goal is reached. Thank you!' : `${goal.percent}% of $${goal.dollars}`;
      box.hidden = false;
    }
    const small = (n) => n.toLowerCase(), first = new Set(founders.map(small));
    for (const name of [...founders, ...names.filter((n) => !first.has(small(n)))]) {
      const li = document.createElement('li');
      li.append(name);
      if (first.has(small(name))) { const mark = document.createElement('span'); mark.textContent = 'Founding supporter'; li.append(mark); }
      list.append(li);
    }
    list.hidden = !list.children.length;
    if (others) show(find('.others'), list.hidden ? 'Right now, supporters who would rather not be named keep it going. Thank you!' : 'And others who would rather not be named. Thank you, all of you!');
  }
  const part = find('[data-thanks]'), list = find('.wall');
  if (part) post(part).catch(() => {});
  if (list) wall(list).catch(() => {});
})();
