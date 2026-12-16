function workbench(id, title, intro, content, next) {
  const label = chapters.find((c) => c[0] === id)[1];
  main.innerHTML = `<article class="shop">${
    topicNav(id)
  }<div class="intro"><div class="eyebrow">${label}</div><h1>${title}</h1><p>${intro}</p></div>${content}<footer><a href="#start">Back to NetScript</a><a class="next" href="#${next}">${
    chapters.find((c) => c[0] === next)[1]
  }${arrow}</a></footer></article>`;
  globalThis.scrollTo(0, 0);
}
function terminal(cmd) {
  return `<div class="source-panel"><div class="files"><span class="filename">Terminal</span><button data-copy>Copy</button></div><pre tabindex="0"><code>${
    esc(cmd)
  }</code></pre></div>`;
}
function scaffold() {
  workbench(
    'cli',
    'What goes in a new app?',
    'Change two choices and compare the plans from netscript init. Remove --dry-run when you want to write the files.',
    `<div class="toolsLayout"><section>
 <fieldset><legend>Database</legend>${
      options([['postgres', 'PostgreSQL'], ['none', 'None']], 'postgres')
    }</fieldset>
 <fieldset><legend>Orchestration</legend>${
      options([['yes', 'Aspire'], ['no', 'None']], 'yes')
    }</fieldset>
 <div id="args"></div><a class="manual" href="${docs}cli-reference/">CLI reference ↗</a></section><div id="plan" role="status"></div></div>`,
    'create',
  );
  let db = 'postgres', aspire = true;
  function update() {
    const [files, dirs] = assets.plans[db][aspire ? 'aspire' : 'standalone'];
    const paths = [
      'deno.json',
      'netscript.config.ts',
      'apps/order-desk-web/',
      'contracts/',
      'plugins/',
    ];
    if (db === 'postgres') paths.push('database/');
    if (aspire) paths.push('aspire/apphost.mts');
    $('#args').innerHTML = terminal(
      'netscript init order-desk --yes --dry-run --db ' + db + (aspire ? '' : ' --no-aspire'),
    );
    $('#plan').innerHTML = '<div class="gauges">' + metric('Files', files) +
      metric('Directories', dirs) + '</div>' + tree('order-desk/', paths) +
      '<p>Selected paths from the scaffold. Counts include the full dry run.</p>';
  }
  for (const b of document.querySelectorAll('.shop [data-act]')) {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'yes' || a === 'no') aspire = a === 'yes';
      else db = a;
      for (const item of b.parentElement.children) {
        item.setAttribute('aria-pressed', String(item === b));
      }
      update();
    };
  }
  update();
  const view = document.createElement('section');
  view.className = 'toolsLayout pagePlan';
  view.innerHTML =
    '<div><h2>Add the order list</h2><p>In a Fresh app with an Orders query client, add a page under /admin. Include an island if the list needs browser interaction.</p>' +
    options([['route', 'Page'], ['island', 'Page and island']], 'island') +
    '<div id="pageArgs"></div></div><div id="paths" aria-live="polite"></div>';
  document.querySelector('.shop footer').before(view);
  function page(island) {
    const files = ['routes/admin/orders/index.tsx', 'router.ts'];
    if (island) {
      files.splice(
        1,
        0,
        'routes/admin/orders/(_shared)/query-loaders.ts',
        'routes/admin/orders/(_islands)/OrdersIsland.tsx',
      );
    }
    $('#pageArgs').innerHTML = terminal(
      'netscript ui:add page admin/orders' + (island ? ' --island --client orders' : '') +
        ' --dry-run',
    );
    $('#paths').innerHTML = tree('Editable files', files) + '<a href="' + docs +
      'web-layer/generated-surface/" class="manual">Route generation ↗</a>';
    for (const b of view.querySelectorAll('[data-act]')) {
      b.setAttribute('aria-pressed', String(island === (b.dataset.act === 'island')));
    }
  }
  for (const b of view.querySelectorAll('[data-act]')) {
    b.onclick = () => page(b.dataset.act === 'island');
  }
  page(true);
}
function tree(title, paths) {
  return '<div class="tree"><strong>' + esc(title) + '</strong>' +
    paths.map((s) => '<code>' + esc(s) + '</code>').join('') + '</div>';
}
function themeBuilder() {
  const picks = ['studio-utility', 'cupertino', 'fluent', 'tonal'];
  // The gallery documents design languages. /create accepts every installation preset.
  const galleries = new Set(['bloom', 'brutal', 'filigrane', 'liquid', 'pixel', 'tactile', 'terminal']);
  function gallery(id) {
    if (id === 'ns-one') return 'studio/';
    if (id.startsWith('studio-')) return 'studio/#design-flavor-' + encodeURIComponent(id.slice(7));
    return galleries.has(id) ? id + '/' : '';
  }
  const menu = picks.map((id, i) => [id, ['Studio', 'Cupertino', 'Fluent', 'Tonal'][i]]);
  workbench(
    'create',
    'Take a theme into your app.',
    'Preview the orders screen in four themes. Choose a preset for a new installation or open /create to adjust it.',
    `<div class="toolsLayout"><section>${
      options(menu, picks[0])
    }<label class="browse">All ${assets.catalog.themes.length} presets<select id="preset">${
      assets.catalog.themes.map((t) => '<option>' + esc(t) + '</option>').join('')
    }</select></label><div id="install"></div></section><div id="themePreview"></div></div>`,
    'components',
  );
  function choose(id) {
    const i = picks.indexOf(id);
    for (const b of document.querySelectorAll('.shop [data-act]')) {
      b.setAttribute('aria-pressed', String(b.dataset.act === id));
    }
    $('#preset').value = id;
    const route = gallery(id);
    const builder = docs + 'create/?preset=' + encodeURIComponent(id);
    $('#install').innerHTML = terminal('netscript ui:init --preset ' + id) +
      (i >= 0 || route ? `<a class="manual" href="${builder}">Open /create ↗</a>` : '');
    $('#themePreview').innerHTML = i < 0
      ? route
        ? `<p>Explore ${esc(id)} in the <a href="${docs}design-system/themes/${route}">theme gallery ↗</a>.</p>`
        : `<p><a href="${builder}">Preview ${esc(id)} in /create ↗</a></p>`
      : `<button data-zoom class="captureRef"><img src="${
        assets.themes[i]
      }" alt="Order list in ${id}"><span>Inspect ${
        menu[i][1]
      } ↗</span></button><dialog id="capture-view"><form method="dialog"><button>Close ×</button></form><div tabindex="0"><img src="${
        assets.themes[i]
      }" alt="Orders in ${id}"></div></dialog>`;
  }
  $('#preset').onchange = (e) => choose(e.target.value);
  for (const b of document.querySelectorAll('.shop [data-act]')) {
    b.onclick = () => choose(b.dataset.act);
  }
  choose(picks[0]);
}
function registry() {
  const all = assets.catalog.items;
  const blocks = all.filter((o) => o.kind === 'block').length;
  workbench(
    'components',
    'Open the files you’ll own.',
    `Fresh UI has ${
      all.length - blocks
    } components and ${blocks} blocks. Pick one to inspect the source files that ui:add copies into your app.`,
    `<div class="toolsLayout"><div><label class="browse">Search the registry<input type="search" id="filter" placeholder="Try data-table, form or chart"></label><div class="itemList"></div></div><section id="item" aria-live="polite"></section></div>`,
    'ui',
  );
  let current = 'data-table';
  function inspect(item) {
    current = item?.name;
    for (const b of document.querySelectorAll('.itemList button')) {
      b.setAttribute('aria-pressed', String(b.dataset.item === current));
    }
    $('#item').innerHTML = !item
      ? '<p>No matches. Try a shorter name.</p>'
      : terminal('netscript ui:add ' + item.name) + tree('App directory', item.files) +
        (item.deps.length
          ? '<p>Direct dependencies<br><code>' + esc(item.deps.join(', ')) + '</code></p>'
          : '') +
        '<details class="evidence"><summary>What happens to local edits?</summary><p>The command also installs dependencies. This list shows the selected item’s own files with the default aliases. Review changes before using --force. It overwrites the local copy.</p></details>';
  }
  function filter() {
    const needle = $('#filter').value.toLowerCase().trim();
    const result = all.filter((o) => o.name.includes(needle));
    $('.itemList').innerHTML = result.map((o) =>
      `<button data-item="${esc(o.name)}">${esc(o.name)}<span>${o.kind}</span></button>`
    ).join('');
    inspect(result.find((o) => o.name === current) || result[0]);
    const b = $('.itemList [aria-pressed=true]');
    if (b) b.parentElement.scrollTop = Math.max(0, b.offsetTop - 52);
  }
  $('.itemList').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) inspect(all.find((o) => o.name === b.dataset.item));
  };
  $('#filter').oninput = filter;
  filter();
}
function packageIndex() {
  const visible = assets.catalog.members.filter((x) => x.group);
  const types = [...new Set(visible.map((o) => o.group))].sort();
  workbench(
    'packages',
    'Find a package or import.',
    `Search ${visible.length} package references and their export paths from this checkout. Open a reference for the full API.`,
    `<label class="browse">Search packages<input type="search" id="filter" placeholder="Try ollama, singleflight or LDAP"></label><div class="pkgGroups"></div>`,
    'bench',
  );
  function filter() {
    const needle = $('#filter').value.trim().toLowerCase();
    $('.pkgGroups').innerHTML = types.map((t) => {
      const members = visible.filter((o) =>
        o.group === t &&
        [o.name, ...o.paths.map((x) => o.name + '/' + x)].some((k) =>
          ('@netscript/' + k).includes(needle)
        )
      );
      return members.length
        ? '<section><h2>' + t + '</h2>' + members.map((o) => {
          const paths = o.paths.filter((s) => ('@netscript/' + o.name + '/' + s).includes(needle));
          return `<div><a href="${docs}reference/${o.slug}/">@netscript/${esc(o.name)} ↗</a>` +
            (paths.length
              ? `<details ${needle ? 'open' : ''}><summary>${paths.length} subpath${
                paths.length === 1 ? '' : 's'
              }</summary>` + paths.map((p) => '<code>/' + esc(p) + '</code>').join('') +
                '</details>'
              : '') +
            '</div>';
        }).join('') + '</section>'
        : '';
    }).join('') || '<p>No matching packages.</p>';
  }
  $('#filter').oninput = filter;
  filter();
}
globalThis.catalogPages = {
  packages: packageIndex,
  components: registry,
  create: themeBuilder,
  cli: scaffold,
};
