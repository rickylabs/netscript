/** Keep keyboard, phone selector and direct links to a heading on the same panel. */
for (const group of document.querySelectorAll<HTMLElement>('[data-switch]')) {
  connect(group);
}

function connect(group: HTMLElement): void {
  const tabs = [...group.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  const panels = [...group.querySelectorAll<HTMLElement>('[role=tabpanel]')];
  const choice = group.querySelector('select');
  function activate(index: number) {
    tabs.forEach((tab, i) => {
      tab.ariaSelected = String(i === index);
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (choice) choice.selectedIndex = index;
  }
  choice?.addEventListener('change', () => activate(choice.selectedIndex));
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activate(i));
    tab.addEventListener('keydown', (event) => {
      const keys: Record<string, number> = {
        Home: 0,
        End: tabs.length - 1,
        ArrowLeft: (i + tabs.length - 1) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      activate(keys[event.key]);
      tabs[keys[event.key]].focus();
    });
  });
  function followHeading() {
    const target = document.getElementById(location.hash.slice(1));
    const index = panels.findIndex((panel) => panel.contains(target));
    if (index < 0) return;
    activate(index);
    group.scrollIntoView();
  }
  addEventListener('hashchange', followHeading);
  followHeading();
}
