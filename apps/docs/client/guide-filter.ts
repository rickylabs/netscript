import { markSection } from './current-section.ts';

const filter = document.querySelector<HTMLElement>('.guide-filter');
if (filter) {
  const input = filter.querySelector('input')!;
  const status = filter.querySelector<HTMLElement>('[role=status]')!;
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.docs-section-links a')];
  const groups = [...document.querySelectorAll<HTMLElement>('.guide-group')].map((group) => {
    const id = group.querySelector('h2')!.id;
    return {
      group,
      items: links.filter((link) => link.hash === '#' + id).map((link) => link.parentElement!),
      terms: (group.textContent + ' ' + group.dataset.packages).toLowerCase(),
    };
  });

  const update = () => {
    const words = input.value.toLowerCase().replaceAll('@netscript/', '').trim().split(/\s+/);
    let shown = 0;
    for (const { group, terms, items } of groups) {
      group.hidden = !words.every((word) => terms.includes(word));
      for (const item of items) item.hidden = group.hidden;
      if (!group.hidden) shown++;
    }
    status.classList.toggle('docs-sr', shown > 0);
    status.textContent = !shown
      ? 'No matching guides. Try another task or package.'
      : input.value.trim()
      ? `${shown} of ${groups.length} groups`
      : '';
    markSection();
  };
  input.addEventListener('input', update);
  filter.hidden = false;
  update();
}
