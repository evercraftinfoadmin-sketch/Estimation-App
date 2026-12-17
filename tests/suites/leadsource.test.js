// CRM lead source: G Google, Y Yelp, R Referral, T Thumbtack, A AI source, B 2+ projects with us,
// Re Rework. Ticked in the project form, shown as badges on the cards, filtered above the board.
const { launch, FILE } = require('../helpers');
let pass = 0, fail = 0;
function ok(cond, name) { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); }

(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/html2pdf.js@0.14.0/**', r => r.fulfill({ path: require.resolve('html2pdf.js/dist/html2pdf.bundle.min.js'), contentType: 'application/javascript' }));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  p.on('dialog', d => d.accept());

  await p.goto(FILE);
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));

  const proj = name => p.evaluate(n => loadProjects().find(x => x.clientName === n) || null, name);
  const card = name => p.locator('#crmBoard .kcard').filter({ hasText: name });
  const badges = name => card(name).locator('.lead-src').allTextContents();
  const nav = page => p.click(`#mainNav [data-page=${page}]`);
  const boardNames = () => p.locator('#crmBoard .kcard .kcard-title').evaluateAll(els => els.map(e => e.firstChild.textContent.trim()).sort());
  const filter = async v => { await p.selectOption('#crmSourceFilter', v); };

  // ---------- The form ----------
  await nav('crm');
  await p.click('#btnNewLead');
  const picks = await p.locator('#projectModal .lead-src-pick').allInnerTexts();
  ok(picks.map(t => t.replace(/\s+/g, ' ').trim()).join('|') === 'G Google|Y Yelp|R Referral|T Thumbtack|A AI source|B 2+ projects with us|Re Rework', 'form: seven lead sources in order with their names');
  ok(await p.locator('#projectModal .lead-src-pick input:checked').count() === 0, 'form: a new lead has no source ticked');
  await p.fill('#pmClientName', 'Gina Google');
  await p.check('#pmSrc_G');
  await p.click('#projectForm button[type=submit]');
  ok(JSON.stringify((await proj('Gina Google')).leadSources) === '["G"]', 'save: Google is saved as ["G"]');
  ok(JSON.stringify(await badges('Gina Google')) === '["G"]', 'card: shows the G badge');
  ok(await card('Gina Google').locator('.lead-src').getAttribute('title') === 'Google', 'card: the badge says "Google" on hover');

  await p.click('#btnNewLead');
  await p.fill('#pmClientName', 'Yuri Yelp');
  await p.check('#pmSrc_Re');
  await p.check('#pmSrc_Y');
  await p.click('#projectForm button[type=submit]');
  ok(JSON.stringify((await proj('Yuri Yelp')).leadSources) === '["Y","Re"]', 'save: two sources are kept, in the list order');
  ok(JSON.stringify(await badges('Yuri Yelp')) === '["Y","Re"]', 'card: shows both badges');

  await p.click('#btnNewLead');
  await p.fill('#pmClientName', 'Nora None');
  await p.click('#projectForm button[type=submit]');
  ok(!('leadSources' in (await proj('Nora None'))), 'save: a lead with no source has no leadSources field');
  ok(await card('Nora None').locator('.lead-src').count() === 0, 'card: no badges without a source');

  // Opening the form again shows the ticks; unticking all removes the field.
  await card('Yuri Yelp').locator('[data-action=open]').first().click();
  ok(await p.isChecked('#pmSrc_Y') && await p.isChecked('#pmSrc_Re') && !(await p.isChecked('#pmSrc_G')), 'edit: the form shows the saved sources');
  await p.uncheck('#pmSrc_Y');
  await p.uncheck('#pmSrc_Re');
  await p.click('#projectForm button[type=submit]');
  ok(!('leadSources' in (await proj('Yuri Yelp'))), 'edit: unticking every source removes the field');
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem(STORAGE_KEYS.crm)).find(x => x.clientName === 'Yuri Yelp'));
  ok(!('leadSources' in stored), 'edit: nothing empty is left in storage');
  await card('Yuri Yelp').locator('[data-action=open]').first().click();
  await p.check('#pmSrc_T');
  await p.click('#projectForm button[type=submit]');
  ok(JSON.stringify((await proj('Yuri Yelp')).leadSources) === '["T"]', 'edit: the source can be changed to Thumbtack');

  // ---------- Damaged / unknown data ----------
  const cleaned = await p.evaluate(() => normalizeProject({ id: 'x1', leadSources: ['Z', 'A', 'g', 'A', 5, 'R'] }).leadSources);
  ok(JSON.stringify(cleaned) === '["R","A"]', 'data: unknown codes and duplicates are dropped, order follows the list');
  ok(!('leadSources' in await p.evaluate(() => normalizeProject({ id: 'x2', leadSources: 'G' }))), 'data: a non-list value is ignored');

  // ---------- B: customers with 2+ projects ----------
  await p.evaluate(() => {
    const list = loadProjects();
    const now = nowISO();
    list.push(normalizeProject({ id: 'rb1', clientName: 'Rita Return', client_id: 'cl_rita', projectName: 'Kitchen', createdAt: now, updatedAt: now }));
    list.push(normalizeProject({ id: 'rb2', clientName: 'Rita Return', client_id: 'cl_rita', projectName: 'Bathroom', leadSources: ['R'], createdAt: now, updatedAt: now }));
    saveProjects(list);
    renderCrmBoard();
  });
  const ritaBadges = await p.locator('#crmBoard .kcard[data-id=rb2] .lead-src').allTextContents();
  ok(JSON.stringify(ritaBadges) === '["R","B"]', 'B: shown on its own when the customer has 2 projects (plus the ticked R)');
  ok(JSON.stringify(await p.locator('#crmBoard .kcard[data-id=rb1] .lead-src').allTextContents()) === '["B"]', 'B: shown on the other project too');
  ok(!(await p.evaluate(() => loadProjects().find(x => x.id === 'rb1'))).leadSources, 'B: the automatic B is not saved into the project');

  // ---------- Filter ----------
  const opts = await p.locator('#crmSourceFilter option').allTextContents();
  ok(opts[0] === 'All sources' && opts.includes('G · Google (1)') && opts.includes('B · 2+ projects with us (2)') && opts.includes('T · Thumbtack (1)') && opts.includes('No source (1)'), 'filter: options list each source with its count');
  await filter('G');
  ok(JSON.stringify(await boardNames()) === '["Gina Google"]', 'filter: Google shows only the Google lead');
  await filter('B');
  ok(JSON.stringify(await boardNames()) === '["Rita Return","Rita Return"]', 'filter: B shows both projects of the returning customer');
  await filter('none');
  ok(JSON.stringify(await boardNames()) === '["Nora None"]', 'filter: "No source" shows leads without one');
  await filter('Y');
  ok(await p.locator('#crmBoard .kcard').count() === 0, 'filter: a source with no leads shows an empty board');
  await p.fill('#crmSearch', 'zzz');
  await p.fill('#crmSearch', '');
  await p.dispatchEvent('#crmSearch', 'input');
  ok(await p.inputValue('#crmSourceFilter') === 'Y', 'filter: the choice is kept while the board redraws');
  await filter('all');
  ok((await boardNames()).length === 5, 'filter: All sources shows every lead');

  // Old CRM folder: the counts follow the folder.
  await p.evaluate(() => { updateProject(loadProjects().find(x => x.clientName === 'Gina Google').id, { folder: 'old-crm' }); renderCrmBoard(); });
  ok((await p.locator('#crmSourceFilter option').allTextContents()).includes('G · Google (0)'), 'filter: counts are for the folder shown');
  await p.selectOption('#crmFolder', 'old-crm');
  ok((await p.locator('#crmSourceFilter option').allTextContents()).includes('G · Google (1)') && JSON.stringify(await boardNames()) === '["Gina Google"]', 'filter: in Old CRM the Google lead is counted and shown');
  await p.selectOption('#crmFolder', '');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
