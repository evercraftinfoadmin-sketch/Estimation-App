// 💰 Financials page → "By month": one row per month (js/financials.js), and the completion date a
// CRM project keeps when it is finished (js/crm.js). Test data only; every figure worked out by hand.
// Months are relative to today (Pacific): M0 = this month, M1 = last month, M2 = two months ago.
//   A  created M2 · completed M1 (saved date) · estimate $10,000 signed in M2 · costs: materials $500 (M2),
//      labor $2,000 + basic $300 (M1) + unexpected $200 with no date (entered M1) · invoice $10,000 (M1):
//      payments $4,000 (M1), $3,000 (M0), $1,000 with no date (→ invoice month M1)
//   B  created M1 · Follow-up, no saved date, scheduled end in M0 · estimate $5,000 accepted (not signed
//      in the app) · basic $1,000 (M0) · deposit $750 (M0)
//   C  created M0 · lead · offer with options $3,000 / $4,000 (counts once, $4,000)
//   D  created M2 · completed, no saved date, history says M2 · no estimate, contract $1,500 by hand
//   a void invoice in M0 never counts
// Expected:      leads  estimates   signed     invoiced  collected  costs   completed  revenue  profit
//   M2             2    1 $10,000   1 $10,000       0          0     500      1 (D)    1,500    1,500
//   M1             1    1  $5,000       0      10,000      5,000   2,500      1 (A)   10,000    7,000
//   M0             1    1  $4,000       0           0      3,750   1,000      1 (B)    5,000    4,000
const { launch, FILE } = require('../helpers');
const fs = require('fs');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

(async () => {
  const b = await launch();
  const p = await b.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  p.on('dialog', d => d.accept());
  await p.goto(FILE);
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));

  const M = await p.evaluate(() => { const now = localISODate().slice(0, 7); return [now, finMonthAdd(now, -1), finMonthAdd(now, -2)]; });
  const [M0, M1, M2] = M;
  const d = (m, day) => `${m}-${String(day).padStart(2, '0')}`;

  // ---------- Completion date kept by the CRM ----------
  const ids = await p.evaluate(() => {
    const l = loadProjects();
    const a = normalizeProject({ id: 'crm_t1', clientName: 'Stamp One', stage: 'started' });
    const old = normalizeProject({ id: 'crm_t2', clientName: 'Old Done', stage: 'completed' });
    l.push(a, old); saveProjects(l);
    return [a.id, old.id];
  });
  ok(!(await p.evaluate(id => getProject(id).completedAt, ids[1])), 'completion: a project saved as already finished gets no date (today would be the wrong month)');
  await p.evaluate(id => moveProject(id, 'completed'), ids[0]);
  const stamped = await p.evaluate(id => getProject(id).completedAt, ids[0]);
  ok(/^\d{4}-\d{2}-\d{2}T/.test(stamped || '') && Date.now() - Date.parse(stamped) < 60000, 'completion: moving a job to Project Completed saves today as its completion date');
  await p.evaluate(id => moveProject(id, 'followup'), ids[0]);
  ok(await p.evaluate(id => getProject(id).completedAt, ids[0]) === stamped, 'completion: Completed → Follow-up keeps the date');
  await p.evaluate(id => updateProject(id, { clientName: 'Stamp One (renamed)' }), ids[0]);
  ok(await p.evaluate(id => getProject(id).completedAt, ids[0]) === stamped, 'completion: editing the project keeps the date');
  await p.evaluate(id => updateProject(id, { stage: 'job' }), ids[0]);
  ok(!(await p.evaluate(id => getProject(id).completedAt, ids[0])), 'completion: moved back to Client / Job, the date is removed');
  await p.evaluate(id => updateProject(id, { clientName: 'Old Done 2' }), ids[1]);
  ok(!(await p.evaluate(id => getProject(id).completedAt, ids[1])), 'completion: editing an old finished project does not invent a date');
  ok(await p.evaluate(() => !('completedAt' in normalizeProject({ id: 'x', stage: 'lead', completedAt: '2026-01-01T00:00:00Z' }))), 'completion: a lead never carries a completion date');
  ok(await p.evaluate(() => !('completedAt' in normalizeProject({ id: 'x', stage: 'job' }))), 'completion: other projects keep exactly their shape (no empty field)');
  await p.evaluate(ids => saveProjects(loadProjects().filter(x => !ids.includes(x.id))), ids);

  // ---------- Test data ----------
  await p.evaluate(([M0, M1, M2]) => {
    const d = (m, day) => `${m}-${String(day).padStart(2, '0')}`;
    const est = (o) => normalizeEstimate({ estimateNumber: 'EST-T-' + o.id, items: [], taxRate: 0, ...o });
    const E1 = est({ id: 'est_a', clientName: 'Alpha Test', customerTotal: 10000, status: 'accepted', date: d(M2, 6), createdAt: d(M2, 6) + 'T17:00:00.000Z', crmProjectId: 'crm_a',
      items: [{ category: 'painting', name: 'Interior Painting', quantity: 1000, price: 10, total: 10000 }],
      signatures: [{ id: 'a'.repeat(64), type: 'estimate', title: 'Estimate', status: 'signed', createdAt: d(M2, 10) + 'T17:00:00.000Z', signedAt: d(M2, 20) + 'T19:00:00.000Z', signerName: 'Alpha' }] });
    const E2 = est({ id: 'est_b', items: [{ category: 'painting', name: 'Interior Painting', quantity: 500, price: 10, total: 5000 }], clientName: 'Bravo Test', customerTotal: 5000, status: 'accepted', date: d(M1, 5), crmProjectId: 'crm_b' });
    const E3a = est({ id: 'est_c1', clientName: 'Charlie Test', customerTotal: 3000, optionGroup: 'grp_c', optionLabel: 'Option A', date: d(M0, 2), crmProjectId: 'crm_c' });
    const E3b = est({ id: 'est_c2', clientName: 'Charlie Test', customerTotal: 4000, optionGroup: 'grp_c', optionLabel: 'Option B', date: d(M0, 2), crmProjectId: 'crm_c' });
    saveEstimates([E1, E2, E3a, E3b]);
    const proj = (o) => normalizeProject(o);
    writeStore(STORAGE_KEYS.crm, [
      proj({ id: 'crm_a', clientName: 'Alpha Test', stage: 'completed', completedAt: d(M1, 10) + 'T18:00:00.000Z', estimateId: 'est_a', estimateNumber: 'EST-T-est_a', estimateTotal: 10000,
        createdAt: d(M2, 5) + 'T17:00:00.000Z', updatedAt: d(M1, 10) + 'T18:00:00.000Z',
        materials: [{ id: 'm1', name: 'Paint', qty: 2, unitPrice: 250, date: d(M2, 25) }],
        finance: { labor: [{ id: 'l1', worker: 'Mike', date: d(M1, 3), mode: 'fixed', fixedAmount: 2000 }],
          basic: [{ id: 'b1', category: 'fuel', amount: 300, date: d(M1, 4) }],
          unexpected: [{ id: 'u1', description: 'Broken pipe', amount: 200, createdAt: d(M1, 8) + 'T18:00:00.000Z' }] } }),
      proj({ id: 'crm_b', clientName: 'Bravo Test', stage: 'followup', estimateId: 'est_b', estimateNumber: 'EST-T-est_b', estimateTotal: 5000,
        scheduledDate: d(M1, 20), scheduledEndDate: d(M0, 3), createdAt: d(M1, 2) + 'T17:00:00.000Z', updatedAt: d(M0, 4) + 'T17:00:00.000Z',
        finance: { basic: [{ id: 'b2', category: 'equipment', amount: 1000, date: d(M0, 1) }], clientPayments: [{ id: 'cp1', amount: 750, date: d(M0, 5) }] } }),
      proj({ id: 'crm_c', clientName: 'Charlie Test', stage: 'lead', estimateId: 'est_c1', createdAt: d(M0, 1) + 'T17:00:00.000Z' }),
      proj({ id: 'crm_d', clientName: 'Delta Test', stage: 'completed', createdAt: d(M2, 1) + 'T17:00:00.000Z', updatedAt: d(M0, 9) + 'T17:00:00.000Z',
        finance: { contractValue: 1500 } })
    ]);
    writeStore(STORAGE_KEYS.activity, [{ id: 'act_d1', projectId: 'crm_d', kind: 'status', title: `Status changed to ${stageLabel('completed')}`, at: d(M2, 15) + 'T20:00:00.000Z' }]);
    const inv = invoiceFromEstimate(getEstimate('est_a'), 'crm_a');
    Object.assign(inv, { date: d(M1, 11), payments: [{ id: 'p1', date: d(M1, 12), amount: 4000, method: 'Check' }, { id: 'p2', date: d(M0, 2), amount: 3000, method: 'Check' }, { id: 'p3', amount: 1000, method: 'Cash' }] });
    const voided = invoiceFromEstimate(getEstimate('est_b'), 'crm_b');
    Object.assign(voided, { date: d(M0, 6), status: 'void', payments: [{ id: 'p4', date: d(M0, 6), amount: 5000, method: 'Check' }] });
    saveInvoices([inv, voided]);
  }, M);

  // ---------- The numbers ----------
  const data = await p.evaluate(() => financialsMonthly());
  const m = k => data.months[k] || {};
  const exp = {
    [M2]: { leads: 2, estimates: 1, estimatesAmount: 10000, signed: 1, signedAmount: 10000, invoiced: 0, collected: 0, costs: 500, completed: 1, revenue: 1500, completedCosts: 0, profit: 1500 },
    [M1]: { leads: 1, estimates: 1, estimatesAmount: 5000, signed: 0, signedAmount: 0, invoiced: 10000, collected: 5000, costs: 2500, completed: 1, revenue: 10000, completedCosts: 3000, profit: 7000 },
    [M0]: { leads: 1, estimates: 1, estimatesAmount: 4000, signed: 0, signedAmount: 0, invoiced: 0, collected: 3750, costs: 1000, completed: 1, revenue: 5000, completedCosts: 1000, profit: 4000 }
  };
  const label = { [M2]: 'two months ago', [M1]: 'last month', [M0]: 'this month' };
  for (const k of [M2, M1, M0]) {
    const got = m(k), want = exp[k];
    ok(got.leads === want.leads, `${label[k]}: new leads = ${want.leads}`);
    ok(got.estimates === want.estimates && got.estimatesAmount === want.estimatesAmount, `${label[k]}: estimates = ${want.estimates} · $${want.estimatesAmount}`);
    ok(got.signed === want.signed && got.signedAmount === want.signedAmount, `${label[k]}: signed = ${want.signed} · $${want.signedAmount}`);
    ok(got.invoiced === want.invoiced, `${label[k]}: invoiced = $${want.invoiced}`);
    ok(got.collected === want.collected, `${label[k]}: collected = $${want.collected} (got ${got.collected})`);
    ok(got.costs === want.costs, `${label[k]}: costs incurred = $${want.costs} (got ${got.costs})`);
    ok(got.completed === want.completed && got.revenue === want.revenue && got.completedCosts === want.completedCosts && got.profit === want.profit,
      `${label[k]}: ${want.completed} completed job, revenue $${want.revenue}, profit $${want.profit}`);
  }
  ok(JSON.stringify(data.notes) === JSON.stringify({ completion: { manual: 0, saved: 1, history: 1, scheduled: 1, updated: 0 }, undatedCosts: 1, undatedPayments: 1, acceptedUnsigned: 1 }),
    'notes: 1 completion date saved, 1 from history, 1 from the schedule; 1 undated cost; 1 undated payment; 1 accepted but not signed');
  ok(Object.keys(data.months).every(k => /^\d{4}-\d{2}$/.test(k)), 'every month key is YYYY-MM');
  // Every completed project's figures match its own Financial Dashboard tab.
  ok(await p.evaluate(() => { const s = financeSummary(getProject('crm_a')); return s.totalRevenue === 10000 && s.totalCosts === 3000 && s.netProfit === 7000; }), 'the monthly profit uses the same figures as the project\'s Financial Dashboard');

  // ---------- The page ----------
  await p.click('#mainNav [data-page=financials]');
  ok(await p.isVisible('#finPageView') && !(await p.isVisible('#finPageRange')), 'page: "By project" is the default, the month range is hidden');
  await p.selectOption('#finPageView', 'months');
  ok(await p.isVisible('#finPageRange') && !(await p.isVisible('#finPageSearch')) && !(await p.isVisible('#finPageStage')), 'page: "By month" shows the month range and hides the project filters');
  ok(await p.locator('.fin-month-table tbody tr').count() === 12, 'page: "Last 12 months" shows 12 rows');
  const firstMonth = await p.evaluate(k => finMonthLabel(k), M0);
  ok((await p.locator('.fin-month-table tbody tr').first().innerText()).startsWith(firstMonth), 'page: the newest month is first');
  const rowText = async k => p.locator(`.fin-month-table tr[data-fin-month="${k}"]`).innerText();
  const r1 = await rowText(M1);
  ok(r1.includes('$10,000.00') && r1.includes('$5,000.00') && r1.includes('$2,500.00') && r1.includes('$7,000.00') && r1.includes('70.0%'), 'page: last month shows invoiced $10,000, collected $5,000, costs $2,500, profit $7,000, margin 70%');
  const foot = await p.locator('.fin-month-table tfoot').innerText();
  ok(foot.includes('$8,750.00') && foot.includes('$4,000.00') && foot.includes('$12,500.00') && foot.includes('$16,500.00'), 'page: the total row adds up collected $8,750, costs $4,000, revenue $16,500, profit $12,500');
  const kpis = await p.locator('.fin-monthly .fin-kpis').innerText();
  ok(kpis.includes('$8,750.00') && kpis.includes('$12,500.00') && kpis.includes('3 jobs'), 'page: the cards show the totals for the months shown');
  const notes = await p.locator('.fin-month-notes').innerText();
  ok(/2 completed jobs have no saved completion date/.test(notes) && notes.includes('project history (1)') && notes.includes('scheduled dates (1)'), 'page: the note says how many completion months were estimated, and from what');
  ok(notes.includes('1 cost record has no date') && notes.includes('1 client payment has no date') && notes.includes('1 accepted estimate was not signed'), 'page: the note lists undated costs, undated payments and unsigned accepted estimates');
  await p.selectOption('#finPageRange', 'all');
  const allRows = await p.locator('.fin-month-table tbody tr').evaluateAll(r => r.map(x => x.dataset.finMonth));
  ok(JSON.stringify(allRows) === JSON.stringify([M0, M1, M2]), 'page: "All months" runs from the first month with data to this month');
  await p.selectOption('#finPageRange', 'year');
  const yr = await p.locator('.fin-month-table tbody tr').evaluateAll(r => r.map(x => x.dataset.finMonth));
  ok(yr.length === Number(M0.slice(5)) && yr.every(k => k.startsWith(M0.slice(0, 4))), 'page: "This year" shows January to this month');
  await p.selectOption('#finPageRange', 'lastyear');
  const ly = await p.locator('.fin-month-table tbody tr').evaluateAll(r => r.map(x => x.dataset.finMonth));
  ok(ly.length === 12 && ly[0] === `${Number(M0.slice(0, 4)) - 1}-12`, 'page: "Last year" shows its 12 months');
  await p.selectOption('#finPageRange', 'all');
  ok(!/NaN|Infinity|undefined/.test(await p.locator('#finPageBody').innerText()), 'page: no NaN, Infinity or "undefined"');

  // CSV of the months shown
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnFinExport')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '').split('\r\n');
  ok(dl.suggestedFilename().startsWith('financials-monthly-') && csv[0].startsWith('Month,New leads,Estimates'), 'CSV: "By month" exports the monthly table');
  ok(csv.includes(`${M1},1,1,5000,0,0,10000,5000,2500,1,10000,3000,7000,70,0,0,7000`), 'CSV: last month\'s row has every figure');
  ok(csv.length === 4, 'CSV: one line per month shown, plus the header');

  // remembered after a reload; "By project" still works
  await p.waitForTimeout(300);
  await p.reload();
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));
  await p.click('#mainNav [data-page=financials]');
  ok(await p.inputValue('#finPageView') === 'months' && await p.locator('.fin-month-table').count() === 1, 'reload: the page opens again "By month"');
  await p.selectOption('#finPageView', 'projects');
  ok(await p.locator('.fin-page-table').count() === 1 && await p.isVisible('#finPageSearch') && !(await p.isVisible('#finPageRange')), 'page: back to "By project" shows the project table and filters');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#btnFinExport')]);
  ok(!dl2.suggestedFilename().startsWith('financials-monthly-'), 'CSV: "By project" still exports the project table');

  // ---------- Misc expenses ----------
  await p.click('#btnMiscAdd');
  ok(await p.inputValue('#finPageView') === 'months' && await p.inputValue('#miscMonth') === M0, 'misc: + Misc expense switches to "By month"; this month is preselected');
  await p.click('#finFormSave');
  ok(await p.isVisible('#miscAmount'), 'misc: an amount is required');
  await p.fill('#miscAmount', '120.50'); await p.fill('#miscDescription', 'Gas'); await p.fill('#miscNotes', 'van <b>1</b>'); await p.click('#finFormSave');
  await p.locator(`[data-fin-month="${M1}"] [data-misc-add]:not([data-misc-kind])`).click();
  ok(await p.inputValue('#miscMonth') === M1, 'misc: + Add in a row uses that month');
  await p.fill('#miscAmount', '1000'); await p.fill('#miscDescription', 'Insurance'); await p.click('#finFormSave');
  const mm = () => p.evaluate(() => { const d = financialsMonthly(), rows = financialsMonthRows(d, 'all'); return Object.fromEntries(rows.map(r => [r.month, [r.misc, r.net, r.profit, r.costs]])); });
  let mi = await mm();
  ok(JSON.stringify(mi[M1]) === JSON.stringify([1000, 6000, 7000, 2500]) && JSON.stringify(mi[M0]) === JSON.stringify([120.5, 3879.5, 4000, 1000]), 'misc: net profit = job profit − misc, month by month; project costs do not change');
  ok((await rowText(M1)).includes('$6,000.00') && (await p.locator('.fin-monthly .fin-kpis').innerText()).includes('$1,120.50'), 'misc: shown in the month row and the cards');
  ok((await p.locator(`[data-fin-month-misc="${M0}"]`).innerText()).includes('van <b>1</b>'), 'misc: listed under its month, text shown as typed');
  await p.locator(`[data-fin-month-misc="${M0}"] [data-misc-edit]`).click();
  await p.selectOption('#miscMonth', M1); await p.fill('#miscAmount', '200'); await p.click('#finFormSave');
  mi = await mm();
  ok(mi[M0][0] === 0 && mi[M1][0] === 1200, 'misc: editing moves it to another month');
  await p.waitForTimeout(300);
  await p.reload();
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));
  await p.click('#mainNav [data-page=financials]');
  ok((await mm())[M1][0] === 1200, 'misc: kept after a reload');
  await p.locator(`[data-fin-month-misc="${M1}"] [data-misc-delete]`).first().click();
  ok(await p.evaluate(() => loadMiscExpenses().length) === 1, 'misc: delete');
  // returns: money back adds to the net profit
  const left = (await mm())[M1];
  await p.click('#btnReturnAdd');
  ok((await p.textContent('#finModalTitle')) === 'Add return' && await p.inputValue('#miscMonth') === M0, 'returns: ↩ Return opens its own form');
  await p.fill('#miscAmount', '45.25'); await p.fill('#miscDescription', 'Home Depot'); await p.click('#finFormSave');
  await p.locator(`[data-fin-month="${M1}"] [data-misc-kind=return]`).click();
  await p.fill('#miscAmount', '100'); await p.fill('#miscDescription', 'Paint'); await p.click('#finFormSave');
  mi = await mm();
  ok(mi[M0][1] === 4045.25 && mi[M1][1] === left[1] + 100 && mi[M1][0] === left[0], 'returns: added to the net profit of their month; misc expenses do not change');
  ok((await p.locator(`[data-fin-month-misc="${M0}"]`).innerText()).includes('+$45.25') && (await p.locator('.fin-monthly .fin-kpis').innerText()).includes('$145.25'), 'returns: listed with misc, total on its card');
  await p.locator(`[data-fin-month-misc="${M0}"] [data-misc-edit]`).click();
  await p.fill('#miscAmount', '50'); await p.click('#finFormSave');
  ok((await mm())[M0][1] === 4050, 'returns: an edited return stays a return');
  await p.setViewportSize({ width: 1500, height: 1200 });
  ok(await p.evaluate(() => { const w = document.querySelector('.fin-month-table').closest('.table-wrap'); return w.scrollWidth <= w.clientWidth + 1; }), 'computer: the whole monthly table fits, Net profit included');
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: require('path').join(__dirname, '..', 'output', 'misc-desktop.png') });

  // phone width: no horizontal page scroll
  await p.selectOption('#finPageView', 'months');
  await p.setViewportSize({ width: 390, height: 900 });
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the monthly view fits the screen width');

  await p.screenshot({ path: require('path').join(__dirname, '..', 'output', 'misc-phone.png'), fullPage: true });
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); console.log(`\n${pass} passed, ${fail + 1} failed`); process.exit(1); });
