// CRM pipeline, cards, project form, search / folders, estimate ↔ CRM sync and damaged data.
// Runs in browser-only and shared mode. Estimates are seeded directly; the CRM is driven through
// the board's buttons and the project form like a user would, plus the app's own functions.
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
  const dialogs = []; let answer = true;
  p.on('dialog', d => { dialogs.push(d.type() + ': ' + d.message()); if (d.type() === 'confirm' && !answer) { answer = true; d.dismiss(); } else d.accept(); });
  const dismissNext = () => { answer = false; };
  const lastDialog = () => dialogs[dialogs.length - 1] || '';

  await p.goto(FILE);
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));

  const projects = () => p.evaluate(() => loadProjects());
  const proj = name => p.evaluate(n => loadProjects().find(x => x.clientName === n) || null, name);
  const card = name => p.locator('#crmBoard .kcard').filter({ hasText: name });
  const colCount = stage => p.locator(`#crmBoard .kanban-col[data-stage=${stage}] .kcard`).count();
  const nav = page => p.click(`#mainNav [data-page=${page}]`);
  const closeModal = () => p.evaluate(() => document.querySelectorAll('.modal.open').forEach(m => window.closeModal(m.id)));
  // A saved estimate, written straight to storage (the builder is tested elsewhere).
  const seedEstimate = (data) => p.evaluate(d => {
    const e = normalizeEstimate({ id: uid('est'), estimateNumber: 'EST-2026-' + Math.floor(2000 + Math.random() * 7000), date: '2026-12-01', items: [], taxRate: 0, createdAt: nowISO(), ...d });
    saveEstimates([...loadEstimates(), e]);
    return e.id;
  }, data);
  const newLead = async (fields) => {
    await nav('crm');
    await p.click('#btnNewLead');
    for (const [sel, val] of Object.entries(fields)) await p.fill(sel, val);
    await p.click('#projectForm button[type=submit]');
  };

  // ---------- Board and new leads ----------
  await nav('crm');
  ok((await p.locator('#crmBoard .kanban-col .kanban-head span:first-child').allTextContents()).join('|') === 'Leads / Clients|Prospects|Client / Job|Start the Project|Project Completed|Follow-up', 'board: six pipeline columns in order');
  ok(await p.locator('#crmBoard .kanban-empty').count() === 6, 'board: every column says "No projects" when empty');

  await p.click('#btnNewLead');
  ok(await p.textContent('#projectModalTitle') === 'New Lead', 'new lead: the form is titled "New Lead"');
  await p.click('#projectForm button[type=submit]');
  ok(lastDialog().includes('Client Name or an Address') && (await projects()).length === 0, 'new lead: saving with no name and no address is refused');
  await closeModal();

  await newLead({ '#pmClientName': 'Ann Lee', '#pmClientEmail': 'ann@example.com', '#pmClientPhone': '555-0101' });
  ok((await projects()).length === 1 && (await proj('Ann Lee')).stage === 'lead', 'new lead: saved in Leads / Clients');
  ok(await colCount('lead') === 1 && await p.textContent('#crmBoard .kanban-col[data-stage=lead] .kanban-count') === '1', 'new lead: the Leads column shows it with count 1');
  ok((await card('Ann Lee').innerText()).includes('ann@example.com') && (await card('Ann Lee').innerText()).includes('555-0101'), 'lead card: shows email and phone');
  ok((await card('Ann Lee').innerText()).includes('No estimate yet'), 'lead card: says "No estimate yet"');

  // ---------- Moving through the pipeline ----------
  await card('Ann Lee').locator('[data-action=to-prospect]').click();
  let ann = await proj('Ann Lee');
  ok(ann.stage === 'prospect' && ann.prospectStatus === 'needs_action', 'pipeline: Move to Prospect (no estimate → "needs action")');
  await card('Ann Lee').locator('[data-action=prospect-status]').selectOption('quote_accepted');
  ok((await proj('Ann Lee')).prospectStatus === 'quote_accepted', 'prospect card: the quote status dropdown is saved');
  await card('Ann Lee').locator('[data-action=to-job]').click();
  ok((await proj('Ann Lee')).stage === 'job', 'pipeline: Move to Client / Job');
  dismissNext();
  await card('Ann Lee').locator('[data-action=to-started]').click();
  ok((await proj('Ann Lee')).stage === 'job' && lastDialog().includes('no scheduled date or assigned technician'), 'pipeline: starting a job with no date or technician asks first, and Cancel keeps it');
  await card('Ann Lee').locator('[data-action=to-started]').click();
  await p.waitForTimeout(150); await closeModal();
  ok((await proj('Ann Lee')).stage === 'started', 'pipeline: confirming starts the project');
  ok((await card('Ann Lee').innerText()).includes('0 / 8'), 'started card: shows 0 / 8 project tasks');
  await card('Ann Lee').locator('[data-task=checkTechnician]').check();
  ok((await proj('Ann Lee')).tasks.find(t => t.key === 'checkTechnician').done && (await card('Ann Lee').innerText()).includes('1 / 8'), 'started card: ticking a task saves it and updates the progress');
  dismissNext();
  await card('Ann Lee').locator('[data-action=to-completed]').click();
  ok((await proj('Ann Lee')).stage === 'started' && lastDialog().includes('Only 1 of 8'), 'pipeline: completing with open tasks asks first, and Cancel keeps it');
  await card('Ann Lee').locator('[data-action=to-completed]').click();
  ok((await proj('Ann Lee')).stage === 'completed', 'pipeline: confirming moves it to Project Completed');
  for (const k of ['acceptanceForm', 'invoice', 'askReview']) await card('Ann Lee').locator(`[data-task=${k}]`).check();
  ok(await card('Ann Lee').locator('[data-action=to-followup]').evaluate(el => el.classList.contains('btn-primary')), 'completed card: with all close-out tasks done, Move to Follow-up is highlighted');
  const before = dialogs.length;
  await card('Ann Lee').locator('[data-action=to-followup]').click();
  ok((await proj('Ann Lee')).stage === 'followup' && dialogs.length === before, 'pipeline: Follow-up without a question when all close-out tasks are done');
  await card('Ann Lee').locator('[data-action=complete-followup]').click();
  ok((await proj('Ann Lee')).followUpCompleted && (await card('Ann Lee').innerText()).includes('Completed'), 'follow-up: Complete Follow-up saves it and shows "Completed"');
  await card('Ann Lee').locator('[data-action=reopen-followup]').click();
  ok(!(await proj('Ann Lee')).followUpCompleted, 'follow-up: Reopen opens it again');
  await card('Ann Lee').locator('[data-action=payment-status]').selectOption('deposit');
  ok((await proj('Ann Lee')).paymentStatus === 'deposit', 'card: the payment dropdown is saved');
  ok(await p.evaluate(id => { moveProject(id, 'nowhere'); return getProject(id).stage; }, ann.id) === 'followup', 'pipeline: an unknown stage is ignored');
  ok(await p.evaluate(() => updateProject('no-such-project', { stage: 'job' })) === null, 'updateProject: an unknown project returns null');

  // ---------- Project form ----------
  await newLead({ '#pmClientName': 'Bob Stone', '#projectModal #pmAddress': '9 Oak Ave, Austin, TX' });
  await card('Bob Stone').locator('[data-action=open]').click();
  await p.fill('#pmScheduledDate', '2026-12-20');
  await p.fill('#pmScheduledEnd', '2026-12-18');
  await p.click('#projectForm button[type=submit]');
  ok(lastDialog().includes('end date is before') && (await proj('Bob Stone')).scheduledDate === '', 'form: an end date before the start date is refused');
  await p.fill('#pmScheduledDate', '');
  await p.fill('#pmScheduledEnd', '2026-12-18');
  await p.click('#projectForm button[type=submit]');
  await closeModal();
  ok(!(await proj('Bob Stone')).scheduledEndDate, 'form: an end date without a start date is not saved');
  ok(await p.evaluate(() => normalizeProject({ id: 'x', scheduledEndDate: '2026-01-05' }).scheduledEndDate) === '', 'stored data: an end date without a start date is dropped');
  await card('Bob Stone').locator('[data-action=open]').click();
  await p.fill('#pmScheduledDate', '2026-12-20');
  await p.fill('#pmScheduledEnd', '2026-12-22');
  await p.fill('#pmTechnician', '  Mike  ');
  await p.fill('#pmNotes', 'Gate code 1234');
  await p.click('#projectForm button[type=submit]');
  let bob = await proj('Bob Stone');
  ok(bob.scheduledDate === '2026-12-20' && bob.scheduledEndDate === '2026-12-22' && bob.assignedTechnician === 'Mike' && bob.notes === 'Gate code 1234', 'form: dates, technician (trimmed) and notes are saved');

  // materials
  await card('Bob Stone').locator('[data-action=open]').click();
  await p.locator('#pmMaterialRows tr').last().locator('.mat-name').fill('Paint 5 gal');
  await p.locator('#pmMaterialRows tr').last().locator('.mat-qty').fill('2');
  await p.locator('#pmMaterialRows tr').last().locator('.mat-price').fill('150');
  await p.click('#pmMaterials [data-mat-action=add]');
  await p.locator('#pmMaterialRows tr').last().locator('.mat-name').fill('Tape');
  await p.locator('#pmMaterialRows tr').last().locator('.mat-qty').fill('-3');
  await p.locator('#pmMaterialRows tr').last().locator('.mat-price').fill('4');
  await p.click('#pmMaterials [data-mat-action=add]'); // stays blank
  ok(await p.textContent('#pmMaterialsTotal') === '$300.00', 'materials: the total is 2 × $150, a negative quantity counts as 0');
  await p.click('#projectForm button[type=submit]');
  ok(await p.evaluate(() => $('projectModal').classList.contains('open') && !$('projectForm').checkValidity()) && (await proj('Bob Stone')).materials.length === 0, 'materials: a negative quantity is refused by the form');
  await p.locator('#pmMaterialRows tr').nth(1).locator('.mat-qty').fill('3');
  ok(await p.textContent('#pmMaterialsTotal') === '$312.00', 'materials: the total updates while typing (2 × $150 + 3 × $4)');
  await p.click('#projectForm button[type=submit]');
  bob = await proj('Bob Stone');
  ok(bob.materials.length === 2 && bob.materials[1].qty === 3, 'materials: blank rows are not saved');
  ok((await card('Bob Stone').innerText()).includes('Materials $312.00'), 'card: shows the materials total');
  ok(bob.tasks.length === 11 && bob.tasks.every(t => !t.done), 'form: saving keeps the 11 checklist tasks');

  // HTML in names is shown as text
  await newLead({ '#pmClientName': '<img src=x onerror="window.__xss=1">Eve' });
  ok(await p.evaluate(() => !window.__xss) && (await p.locator('#crmBoard .kcard-title').allTextContents()).some(t => t.includes('<img')), 'cards: HTML in a client name is shown as text, never run');

  // ---------- Search and folders ----------
  await p.fill('#crmSearch', 'ANN@EXAMPLE');
  ok(await p.locator('#crmBoard .kcard').count() === 1, 'search: matches the email, ignoring case');
  await p.fill('#crmSearch', '555-0101');
  ok(await p.locator('#crmBoard .kcard').count() === 1, 'search: matches the phone');
  await p.fill('#crmSearch', 'oak ave');
  ok(await p.locator('#crmBoard .kcard').count() === 1, 'search: matches the address');
  await p.fill('#crmSearch', '  bob  ');
  ok(await p.locator('#crmBoard .kcard').count() === 1, 'search: spaces around the words are ignored');
  await p.fill('#crmSearch', '(([');
  ok(await p.locator('#crmBoard .kcard').count() === 0 && !errors.length, 'search: special characters find nothing and cause no error');
  await p.fill('#crmSearch', '');

  await p.evaluate(() => { const l = loadProjects(); l.push(normalizeProject({ id: 'crm_old1', clientName: 'Old Client', folder: 'old-crm' })); saveProjects(l); renderCrmBoard(); });
  ok(!(await p.locator('#crmBoard').innerText()).includes('Old Client'), 'folders: an old-CRM lead is not on the current board');
  ok((await p.locator('#crmFolder option').allTextContents()).join('|') === 'Current leads (3)|Old CRM leads (1)|All leads (4)', 'folders: the folder list counts each folder');
  await p.selectOption('#crmFolder', 'old-crm');
  ok((await p.locator('#crmBoard .kcard').count()) === 1 && (await p.locator('#crmBoard').innerText()).includes('Old Client'), 'folders: the Old CRM folder shows only its leads');
  await p.selectOption('#crmFolder', 'all');
  ok(await p.locator('#crmBoard .kcard').count() === 4, 'folders: All leads shows every lead');
  await p.selectOption('#crmFolder', '');

  // ---------- Estimate ↔ CRM ----------
  const e1 = await seedEstimate({ clientName: 'Cara Diaz', clientEmail: 'cara@example.com', address: '5 Pine Rd', customerTotal: 1200 });
  await p.evaluate(id => createOrOpenCrmFromEstimate(id), e1); await closeModal();
  let cara = await proj('Cara Diaz');
  ok(cara && cara.stage === 'lead' && cara.estimateId === e1 && cara.estimateTotal === 1200, 'estimate → CRM: a draft estimate makes a lead with its number and total');
  ok(await p.evaluate(id => getEstimate(id).crmProjectId, e1) === cara.id, 'estimate → CRM: the estimate points to its project');
  await p.evaluate(id => createOrOpenCrmFromEstimate(id), e1); await closeModal();
  ok((await projects()).filter(x => x.clientName === 'Cara Diaz').length === 1, 'estimate → CRM: opening it again makes no duplicate');
  ok((await card('Cara Diaz').innerText()).includes('$1,200.00'), 'card: shows the estimate total');

  await p.evaluate(id => setEstimateStatus(id, 'sent'), e1);
  cara = await proj('Cara Diaz');
  ok(cara.stage === 'prospect' && cara.prospectStatus === 'quote_sent', 'estimate sent: its lead moves to Prospects with "Quote sent"');
  await p.evaluate(id => setEstimateStatus(id, 'accepted'), e1);
  ok((await proj('Cara Diaz')).prospectStatus === 'quote_accepted', 'estimate accepted: the prospect shows "Quote accepted"');
  await p.evaluate(id => setEstimateStatus(id, 'draft'), e1);
  ok((await proj('Cara Diaz')).prospectStatus === 'needs_action', 'estimate back to Draft: the prospect is "needs action" again');
  await p.evaluate(id => setEstimateStatus(id, 'rejected'), e1);
  ok((await proj('Cara Diaz')).prospectStatus === 'needs_action' && (await proj('Cara Diaz')).stage === 'prospect', 'estimate declined: the prospect needs action and stays a prospect');
  await p.evaluate(id => setEstimateStatus(id, 'sent'), e1);
  await card('Cara Diaz').locator('[data-action=to-job]').click();
  await p.evaluate(id => setEstimateStatus(id, 'draft'), e1);
  ok((await proj('Cara Diaz')).stage === 'job', 'estimate status: a job further on is never moved back');

  const e2 = await seedEstimate({ clientName: 'Dan Ito', customerTotal: 800, status: 'sent' });
  await p.evaluate(id => createOrOpenCrmFromEstimate(id), e2); await closeModal();
  let dan = await proj('Dan Ito');
  ok(dan.stage === 'prospect' && dan.prospectStatus === 'quote_sent', 'estimate → CRM: a sent estimate makes a prospect with "Quote sent"');

  // lead → prospect through the form's stage list takes the estimate's quote status too
  const e3 = await seedEstimate({ clientName: 'Fay Gold', customerTotal: 500 });
  await p.evaluate(id => createOrOpenCrmFromEstimate(id), e3); await closeModal();
  await p.evaluate(id => updateEstimate(id, { status: 'sent' }), e3); // sent elsewhere, CRM not told
  await card('Fay Gold').locator('[data-action=open]').click();
  await p.selectOption('#pmStage', 'prospect');
  await p.click('#projectForm button[type=submit]');
  ok((await proj('Fay Gold')).stage === 'prospect' && (await proj('Fay Gold')).prospectStatus === 'quote_sent', 'form: Lead → Prospect in the stage list takes "Quote sent" from the sent estimate');
  const fayId = (await proj('Fay Gold')).id;
  await p.evaluate(id => updateProject(id, { stage: 'lead' }), fayId);
  await p.evaluate(() => renderCrmBoard());
  await card('Fay Gold').locator('[data-action=to-prospect]').click();
  await p.waitForTimeout(100); await closeModal();
  ok((await proj('Fay Gold')).prospectStatus === 'quote_sent', 'card: Move to Prospect takes "Quote sent" from the sent estimate');

  // the project total follows the saved estimate
  await p.evaluate(id => { const e = getEstimate(id); linkProjectToEstimate(e.crmProjectId, { ...e, customerTotal: 950 }); }, e2);
  ok((await proj('Dan Ito')).estimateTotal === 950, 'estimate saved: the project total follows it');

  // an accepted estimate with an approved change order: a new project includes the change order
  const e4 = await seedEstimate({ clientName: 'Gus Hart', customerTotal: 1000, status: 'accepted' });
  await seedEstimate({ clientName: 'Gus Hart', changeOrderOf: e4, changeOrderSeq: 1, status: 'accepted', items: [{ category: 'painting', name: 'Extra wall', quantity: 1, price: 250, total: 250 }], customerTotal: 250 });
  await p.evaluate(id => createOrOpenCrmFromEstimate(id), e4); await closeModal();
  ok((await proj('Gus Hart')).estimateTotal === 1250, 'estimate → CRM: a new project includes the approved change orders in its total');

  // one project per estimate
  const other = await p.evaluate(() => { const l = loadProjects(); const n = normalizeProject({ id: 'crm_other', clientName: 'Other Lead' }); l.push(n); saveProjects(l); return n.id; });
  await p.evaluate(([pid, eid]) => linkProjectToEstimate(pid, getEstimate(eid)), [other, e2]);
  ok((await proj('Dan Ito')).estimateId === null && (await proj('Other Lead')).estimateId === e2, 'link: an estimate moved to another project leaves the first one');

  // deleting the estimate unlinks the project
  await p.evaluate(id => deleteEstimate(id), e3);
  const fay = await proj('Fay Gold');
  ok(fay.estimateId === null && fay.estimateTotal === 0 && fay.estimateNumber === '', 'estimate deleted: its project is unlinked');
  await p.evaluate(() => renderCrmBoard());
  ok((await card('Fay Gold').innerText()).includes('No estimate yet'), 'estimate deleted: the card says "No estimate yet"');

  // Create Estimate from a project
  await card('Fay Gold').locator('[data-action=open]').click();
  await p.click('[data-pm-action=create-estimate]');
  ok(await p.isVisible('#page-builder') && await p.inputValue('#clientName') === 'Fay Gold' && await p.evaluate(() => BUILDER.crmProjectId) === fay.id, 'project → estimate: the builder starts pre-filled and linked to the project');
  await p.click('[data-action=add-service][data-category=painting]');
  await p.locator('#items-painting select').selectOption({ label: 'Interior Painting' });
  await p.locator('#items-painting [data-field=quantity]').fill('10');
  await p.locator('#items-painting [data-field=price]').fill('7');
  await p.click('#btnSaveEstimate');
  const fay2 = await proj('Fay Gold');
  ok(fay2.estimateId === await p.evaluate(() => BUILDER.id) && fay2.estimateTotal === 70, 'project → estimate: saving it links the project with the total');

  // deleting a project keeps its estimate and clears the link
  await nav('crm');
  dismissNext();
  await card('Fay Gold').locator('[data-action=delete]').click();
  ok(!!(await proj('Fay Gold')), 'delete: Cancel keeps the project');
  await card('Fay Gold').locator('[data-action=delete]').click();
  ok(!(await proj('Fay Gold')) && await p.evaluate(id => getEstimate(id) && getEstimate(id).crmProjectId, fay2.estimateId) === null, 'delete: the project is gone, its estimate stays and is unlinked');

  // ---------- Damaged or old stored data ----------
  await p.evaluate(() => {
    const l = loadProjects();
    l.push({ id: 'crm_bad1', clientName: 'Hal Numbers', createdAt: 1764547200000, updatedAt: 1764547200000, stage: 'weird', tasks: [{ key: 'zzz', done: true }, null, { key: 'checkWO', done: 1 }], paymentStatus: 'x', estimateTotal: 'abc', materials: [null, { name: 'Nails', qty: 'NaN', unitPrice: 2 }] });
    l.push({ id: 'crm_bad2', clientName: 'Ivy Gaps', createdAt: null, scheduledTime: '25:99', followUpType: 'bogus' });
    writeStore(STORAGE_KEYS.crm, l);
  });
  const errBefore = errors.length;
  await p.evaluate(() => renderCrmBoard());
  ok(errors.length === errBefore && await card('Hal Numbers').count() === 1, 'stored data: a number for the created date does not break the board');
  const hal = await proj('Hal Numbers');
  ok(hal.stage === 'lead' && hal.paymentStatus === 'not_paid' && hal.estimateTotal === 0, 'stored data: an unknown stage, payment and total fall back to Lead / Not paid / $0');
  ok(hal.tasks.length === 11 && hal.tasks.find(t => t.key === 'checkWO').done && !hal.tasks.some(t => t.key === 'zzz'), 'stored data: unknown tasks are ignored, known ones are kept');
  ok(typeof hal.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(hal.createdAt), 'stored data: a number for the created date becomes a date');
  ok(hal.materials.length === 1 && hal.materials[0].qty === 0, 'stored data: damaged materials are cleaned');
  const ivy = await proj('Ivy Gaps');
  ok(ivy.scheduledTime === '' && ivy.followUpType === 'client', 'stored data: a bad time and follow-up type fall back');
  ok(!/NaN|Infinity|undefined/.test(await p.locator('#crmBoard').innerText()), 'board: no NaN, Infinity or "undefined" anywhere');

  // newest change first
  await p.evaluate(() => { const l = loadProjects(); l.find(x => x.clientName === 'Ivy Gaps').updatedAt = '2099-01-01T00:00:00.000Z'; writeStore(STORAGE_KEYS.crm, l); renderCrmBoard(); });
  ok((await p.locator('#crmBoard .kanban-col[data-stage=lead] .kcard-title').first().textContent()) === 'Ivy Gaps', 'board: the most recently changed lead is first');

  // canceled jobs
  await p.evaluate(() => { const id = loadProjects().find(x => x.clientName === 'Bob Stone').id; updateProject(id, { canceled: true }); renderCrmBoard(); });
  ok((await card('Bob Stone').innerText()).includes('Canceled'), 'card: a canceled job shows "Canceled"');

  // ---------- After a reload ----------
  await p.waitForTimeout(400);
  await p.reload();
  await p.waitForFunction(() => typeof loadProjects === 'function' && (typeof CLOUD === 'undefined' || CLOUD.state !== 'syncing'));
  await nav('crm');
  ann = await proj('Ann Lee');
  ok(ann.stage === 'followup' && ann.paymentStatus === 'deposit' && ann.tasks.filter(t => t.done).length === 4, 'reload: stage, payment and tasks are kept');
  ok(await card('Ann Lee').count() === 1 && await colCount('followup') === 1, 'reload: the board shows the same cards');
  const counts = await p.evaluate(() => [...document.querySelectorAll('#crmBoard .kanban-col')].every(c => +c.querySelector('.kanban-count').textContent === c.querySelectorAll('.kcard').length));
  ok(counts, 'board: every column count matches its cards');

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); console.log(`\n${pass} passed, ${fail + 1} failed`); process.exit(1); });
