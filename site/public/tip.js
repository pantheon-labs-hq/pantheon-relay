// Ko-fi's box on /support is tall enough for its payment step. Until somebody uses the box, the part that would stay empty is
// cut off. A page can't see what happens inside another site's frame, only that the frame has the keyboard: that is enough.
(() => {
  const box = document.querySelector('.tipbox'), frame = box?.querySelector('iframe');
  if (!frame) return;
  box.classList.add('short');
  const used = () => { if (document.activeElement === frame) { box.classList.remove('short'); removeEventListener('blur', later); } };
  const later = () => setTimeout(used);
  addEventListener('blur', later);
})();
