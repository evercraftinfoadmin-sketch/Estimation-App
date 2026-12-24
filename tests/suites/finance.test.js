// Project Financial Dashboard (js/finance.js): the "💰 Financial Dashboard" tab of a CRM project.
// Every figure is checked against numbers worked out by hand (test data only):
//   contract $10,000 (estimate) + change order 1 $1,500 (accepted) + extra closet $900 (approved)
//   = revenue $12,400; change order 2 $700 (draft) + garage $2,000 (proposed) are not counted.
//   costs: materials $600 + labor $2,200 + basic $420 + unexpected $250 + rework $380 = $3,850
//   net profit $8,550 · margin 68.95 % · invoice $11,500, $4,000 paid + $400 received for extra work.
const { launch, FILE, pacificDate } = require('../helpers');
const path = require('path');
const fs = require('fs');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
(async()=>{
  const b=await launch(); const p=await b.newPage({viewport:{width:1360,height:1000}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  const dialogs=[]; let answer=true; p.on('dialog',d=>{dialogs.push(d.message()); answer ? d.accept() : d.dismiss();});
  await p.goto(FILE);
  const proj=()=>p.evaluate(()=>loadProjects()[0]);
  const summary=()=>p.evaluate(()=>{ const s=financeSummary(loadProjects()[0]); delete s.estimate; delete s.invoices; delete s.changeOrders; return s; });
  async function addLine(category,label,qty,price){
    await p.click(`[data-action=add-service][data-category=${category}]`);
    const row=p.locator(`#items-${category} .line-item`).last();
    await row.locator('select').selectOption({label});
    await row.locator('[data-field=quantity]').fill(String(qty));
    await row.locator('[data-field=price]').fill(String(price));
  }

  // ---------- Test data: estimate $10,000 (accepted) with a CRM project ----------
  await p.fill('#clientName','TEST Finance Client'); await p.fill('#projectAddress','100 Test Ave');
  await p.fill('#estTaxRate','0');
  await addLine('painting','Interior Painting',1000,10);
  await p.click('#btnSaveEstimate');
  const est=await p.evaluate(()=>loadEstimates()[0]);
  await p.click('#mainNav [data-page=estimates]');
  await p.locator('#estimatesBody tr').first().locator('[data-action=status]').selectOption('accepted');
  await p.locator('#estimatesBody tr').first().locator('[data-action=crm]').click();
  await p.evaluate(()=>closeModal('projectModal'));
  let pr=await proj();
  ok(pr.estimateId===est.id && pr.estimateTotal===10000,'setup: CRM project linked to the $10,000 estimate');
  ok(!('finance' in pr),'a project without financial data has no "finance" key (existing projects keep their shape)');

  // Change order 1: +$1,500 (accepted); change order 2: +$700 (draft = proposed)
  await p.evaluate(id=>createChangeOrder(id),est.id);
  await addLine('drywall','Drywall Repair',3,500);
  await p.click('#btnSaveEstimate');
  await p.evaluate(id=>createChangeOrder(id),est.id);
  await addLine('drywall','Drywall Repair',1,700);
  await p.click('#btnSaveEstimate');
  await p.click('#mainNav [data-page=estimates]');
  await p.locator('#estimatesBody tr',{hasText:est.estimateNumber+'-CO1'}).locator('[data-action=status]').selectOption('accepted');
  pr=await proj();
  ok(pr.estimateTotal===11500,'setup: accepted change order 1 → contract $11,500');

  // Invoice from the estimate ($11,500 incl. CO1) with a $4,000 payment
  await p.evaluate(({id,pid})=>{
    const inv=invoiceFromEstimate(getEstimate(id),pid);
    inv.payments=[{id:'pay-test-1',date:'2026-11-05',amount:4000,method:'Check',note:'deposit'}];
    saveInvoices([...loadInvoices(),computeInvoice(normalizeInvoice(inv))]);
  },{id:est.id,pid:pr.id});
  ok(await p.evaluate(()=>loadInvoices()[0].total)===11500,'setup: invoice $11,500 with $4,000 received');

  // ---------- The tab ----------
  await p.click('#mainNav [data-page=crm]');
  const card=()=>p.locator('.kcard',{hasText:'TEST Finance Client'});
  await card().locator('[data-action=open]').click();
  ok(await p.isVisible('#pmTabFinance') && await p.isVisible('#pmDetailsPane') && await p.isHidden('#pmFinancePane'),'project window opens on the Project tab, with a Financial Dashboard tab');
  await p.click('#pmTabFinance');
  ok(await p.isVisible('#pmFinancePane') && await p.isHidden('#pmDetailsPane') && await p.evaluate(()=>$('projectForm').classList.contains('pm-wide')),'Financial Dashboard tab opens (wider window)');
  const kpiBox=label=>p.locator('.fin-kpi').filter({has:p.locator('.fin-kpi-label',{hasText:new RegExp('^'+label+'$')})});
  const kpi=async label=>(await kpiBox(label).locator('.fin-kpi-value').textContent()).trim();
  ok(await kpi('Original Contract Value')==='$10,000.00' && await kpi('Approved Additional Work')==='$1,500.00' && await kpi('Total Project Revenue')==='$11,500.00','KPIs: contract $10,000 from the estimate, change order 1 $1,500 approved, revenue $11,500');
  ok((await kpiBox('Approved Additional Work').innerText()).includes('Proposed $700.00 not counted'),'the draft change order ($700) is shown as proposed and not counted');
  ok(await p.locator('.fin-kpi').count()===13,'13 KPI cards');
  ok(await p.locator('.fin-co-row').count()===2,'Additional Work lists both change orders from Estimates (no re-typing)');

  const sec=type=>p.locator(`[data-fin-sec=${type}]`);
  async function openAdd(type){ await sec(type).locator(`[data-fin-add=${type}]`).click(); }
  const fill=async(k,v)=>{ const el=p.locator('#finF_'+k); if((await el.evaluate(e=>e.tagName))==='SELECT') await el.selectOption(String(v)); else await el.fill(String(v)); };
  const save=()=>p.click('#finFormSave');

  // ---------- Materials ----------
  await openAdd('materials');
  ok(await p.isVisible('#finModal') && await p.inputValue('#finF_date')===pacificDate(),'add material: form opens above the project window, purchase date = today (Pacific)');
  await fill('name','Drywall sheets'); await fill('store','Home Depot'); await fill('qty',10); await fill('unit','sheets'); await fill('unitPrice',50); await fill('date','2026-11-02');
  ok(await p.textContent('#finFormTotal')==='$500.00','material total price = qty × unit price ($500) while typing');
  await save();
  await openAdd('materials');
  await fill('name','Joint compound'); await fill('store','Lowe\'s'); await fill('qty',5); await fill('unitPrice',20); await fill('date','2026-11-03'); await fill('notes','On account');
  await p.uncheck('#finF_paid');
  await save();
  pr=await proj();
  ok(pr.materials.length===2 && pr.materials[0].unit==='sheets' && pr.materials[0].date==='2026-11-02' && !pr.materials[0].unpaid && pr.materials[1].unpaid===true && pr.materials[1].notes==='On account','materials saved on the project (unit, date, notes, paid / not paid)');
  ok(await kpi('Total Material Costs')==='$600.00','materials total $600 (recalculated at once)');

  // ---------- Labor & payroll ----------
  await openAdd('labor');
  await fill('worker','John Smith'); await fill('description','Hang drywall'); await fill('date','2026-11-04'); await fill('hours',40); await fill('rate',35);
  ok(await p.textContent('#finFormTotal')==='$1,400.00','labor: 40 h × $35 = $1,400');
  await p.click('[data-fin-pay=add]');
  await p.locator('.fin-pay-row .fin-pay-amount').last().fill('1000');
  await p.locator('.fin-pay-row .fin-pay-date').last().fill('2026-11-10');
  ok((await p.textContent('#finPaySummary')).includes('Balance $400.00') && (await p.textContent('#finPaySummary')).includes('Partially Paid'),'labor: partial payment → balance $400, Partially Paid');
  await save();
  await openAdd('labor');
  await fill('worker','Mike Lee'); await fill('description','Paint touch-up'); await fill('date','2026-11-06'); await fill('mode','fixed');
  ok(await p.isHidden('#finF_hours') && await p.isVisible('#finF_fixedAmount'),'labor: fixed payment hides hours and rate');
  await fill('fixedAmount',800);
  await p.click('[data-fin-pay=rest]');
  ok(await p.locator('.fin-pay-row').count()===1 && await p.locator('.fin-pay-amount').inputValue()==='800' && (await p.textContent('#finPaySummary')).includes('Paid $800.00'),'labor: "Pay remaining balance" adds a payment of the rest ($800)');
  await save();
  pr=await proj();
  const john=pr.finance.labor.find(r=>r.worker==='John Smith');
  ok(pr.finance.labor.length===2 && john.hours===40 && john.rate===35 && john.payments.length===1 && john.payments[0].amount===1000 && john.payments[0].date==='2026-11-10','labor saved with its payment history');
  ok(await kpi('Total Labor Costs')==='$2,200.00' && await kpi('Unpaid Payroll')==='$400.00','labor accrued $2,200; unpaid payroll $400');
  ok((await sec('labor').locator('.fin-sec-sum').innerText()).includes('Accrued $2,200.00 · Paid $1,800.00 · Unpaid $400.00'),'accrued payroll shown separately from paid payroll');
  ok((await sec('labor').locator('tr',{hasText:'John Smith'}).innerText()).includes('Partially Paid') && (await sec('labor').locator('tr',{hasText:'Mike Lee'}).innerText()).includes('Paid'),'payment status per person: Partially Paid / Paid');

  // ---------- Basic expenses ----------
  await openAdd('basic');
  await fill('category','fuel'); await fill('description','Truck fuel'); await fill('amount',120); await fill('date','2026-11-04');
  await save();
  await openAdd('basic');
  await fill('category','disposal'); await fill('description','Dumpster 10 yd'); await fill('amount',300); await fill('date','2026-11-08');
  await p.uncheck('#finF_paid');
  await save();
  ok(await kpi('Basic Expenses')==='$420.00' && (await sec('basic').locator('.fin-sec-sum').innerText()).includes('Fuel $120.00'),'basic expenses $420, by category');

  // ---------- Unexpected ----------
  await openAdd('unexpected');
  await fill('description','Rotten framing'); await fill('reason','Found behind old drywall'); await fill('amount',250); await fill('responsible','John Smith'); await fill('date','2026-11-05');
  await save();
  ok(await kpi('Unexpected Expenses')==='$250.00','unexpected expenses $250, shown separately');

  // ---------- Rework ----------
  await openAdd('rework');
  await fill('description','Repaint wall'); await fill('reason','Wrong color'); await fill('responsible','Mike Lee'); await fill('laborCost',300); await fill('materialCost',80); await fill('date','2026-11-09');
  ok(await p.textContent('#finFormTotal')==='$380.00','rework total = labor + material ($380)');
  await save();
  ok(await kpi('Rework Costs')==='$380.00','rework $380, tracked apart from labor and materials');

  // ---------- Additional work ----------
  await openAdd('additional');
  await fill('description','Extra closet'); await fill('price',900); await fill('status','approved'); await fill('approvalDate','2026-11-07');
  await fill('materialCost',200); await fill('laborCost',300); await fill('payStatus','partial'); await fill('received',400);
  ok(await p.textContent('#finFormTotal')==='$400.00','additional work: expected profit = price − expected costs ($400)');
  await save();
  await openAdd('additional');
  await fill('description','Garage paint'); await fill('price',2000);
  await save();
  ok(await kpi('Approved Additional Work')==='$2,400.00' && await kpi('Total Project Revenue')==='$12,400.00','approved extra work ($900) adds to revenue; proposed ($2,000) does not');
  // Link expected costs to change order 1 without counting it twice
  await sec('additional').locator(`[data-fin-track-co]`).first().click();
  ok(await p.inputValue('#finF_changeOrderId')!=='' && await p.isHidden('#finF_price'),'"+ Costs" on a change order opens a linked entry (price comes from the change order)');
  await fill('materialCost',400);
  await save();
  ok(await kpi('Total Project Revenue')==='$12,400.00' && await p.locator('.fin-co-row').count()===1,'a linked entry is not counted twice (revenue still $12,400); its change order row is replaced by the entry');

  // ---------- Summary: every formula ----------
  let s=await summary();
  ok(s.totalRevenue===12400 && s.originalContract===10000 && s.approvedAdditional===2400 && s.proposedAdditional===2700,'Total Revenue = Original Contract + Approved Additional Work = $12,400 (proposed $2,700 apart)');
  ok(s.totalCosts===3850 && s.costs.materials===600 && s.costs.labor===2200 && s.costs.basic===420 && s.costs.unexpected===250 && s.costs.rework===380,'Total Costs = 600 + 2,200 + 420 + 250 + 380 = $3,850');
  ok(s.netProfit===8550 && s.margin===68.95,'Net Profit = $8,550; Profit Margin = 8,550 / 12,400 = 68.95 %');
  ok(await kpi('Total Project Costs')==='$3,850.00' && await kpi('Net Profit')==='$8,550.00' && await kpi('Profit Margin')==='69.0%','KPI cards show costs, profit and margin');
  ok(s.paidExpenses===3050 && s.unpaidExpenses===800,'paid expenses $3,050 (unpaid: material $100, payroll $400, dumpster $300)');
  ok(s.invoiced===11500 && s.invoicePayments===4000 && s.receivables===7500 && s.collected===4400 && s.clientBalance===8000,'cash flow: invoiced $11,500, collected $4,400 ($4,000 invoice + $400 extra work), receivables $7,500, client balance $8,000');
  ok(await kpi('Outstanding Client Payments')==='$8,000.00','Outstanding Client Payments $8,000');
  const cash=await p.innerText('.fin-two');
  ok(cash.includes('Total invoiced\n$11,500.00') && cash.includes('Total collected from client\n$4,400.00') && cash.includes('$7,500.00') && cash.includes('Net cash position'),'cash flow panel: invoiced / collected / receivables kept apart from profit');
  ok(cash.includes('Accrued vs paid payroll\n$2,200.00 / $1,800.00'),'accrued vs paid payroll in the profitability panel');
  const bars=await p.locator('[data-fin-break]').allInnerTexts();
  ok(bars.length===5 && bars[1].includes('$2,200.00') && bars[1].includes('57.1%'),'expense breakdown with % of total costs (labor 57.14 %)');

  // ---------- 💵 Client payments (money received) ----------
  const paySec=()=>sec('payments');
  ok(await paySec().isVisible() && (await paySec().locator('tbody tr').count())===2,'💵 Client Payments section lists what was received ($4,000 on the invoice + $400 extra work)');
  ok(await p.locator('#pmFinancePane .fin-quick [data-fin-pay-new]').isVisible(),'"Record client payment" button at the top of the dashboard');
  await paySec().locator('[data-fin-pay-new]').click();
  ok(await p.isVisible('#finModal') && (await p.locator('#finPayWhere option:checked').innerText()).includes('INV-'),'the payment form opens on the invoice that still has a balance');
  await p.fill('#finPayAmount','1000'); await p.fill('#finPayDate','2026-11-20'); await p.selectOption('#finPayMethod','Zelle'); await p.fill('#finPayNote','TEST 2nd payment');
  await p.click('#finFormSave');
  s=await summary();
  let inv=await p.evaluate(()=>loadInvoices()[0]);
  ok(s.collected===5400 && s.clientBalance===7000 && inv.paid===5000 && inv.balance===6500 && inv.payments.length===2,'a payment on the invoice: collected $5,400, the invoice itself is now paid $5,000 / balance $6,500 (Invoices page follows)');
  // A deposit before there is an invoice for it
  await paySec().locator('[data-fin-pay-new]').click();
  await p.fill('#finPayAmount','500'); await p.selectOption('#finPayWhere',''); await p.fill('#finPayNote','TEST deposit');
  await p.click('#finFormSave');
  s=await summary();
  ok(s.collected===5900 && s.projectPayments===500 && (await p.evaluate(()=>loadInvoices()[0].payments.length))===2,'a payment with "No invoice yet" is saved on the project: collected $5,900, invoice unchanged');
  ok((await paySec().innerText()).includes('No invoice yet') && (await kpi('Outstanding Client Payments'))==='$6,500.00','it is listed as "No invoice yet"; outstanding $6,500');
  // The same payment again asks first
  dialogs.length=0; answer=false;
  await paySec().locator('[data-fin-pay-new]').click();
  await p.fill('#finPayAmount','500'); await p.selectOption('#finPayWhere',''); await p.click('#finFormSave');
  answer=true;
  ok(dialogs.some(d=>d.includes('already recorded')) && (await summary()).collected===5900,'recording the same payment twice asks first (no duplicate)');
  await p.click('#finModal [data-fin-close]');
  // Move the deposit onto the invoice
  await paySec().locator('tr',{hasText:'TEST deposit'}).locator('[data-fin-pay-edit]').click();
  ok(await p.inputValue('#finPayAmount')==='500','Edit opens the payment');
  await p.selectOption('#finPayWhere',{index:0}); await p.click('#finFormSave');
  s=await summary(); inv=await p.evaluate(()=>loadInvoices()[0]);
  ok(s.collected===5900 && s.projectPayments===0 && inv.paid===5500 && inv.payments.length===3,'Edit → Recorded on the invoice moves the deposit (no double counting): invoice paid $5,500');
  // Delete both test payments: back to the hand-checked numbers
  for(const note of ['TEST deposit','TEST 2nd payment']) await paySec().locator('tr',{hasText:note}).locator('[data-fin-pay-delete]').click();
  s=await summary(); inv=await p.evaluate(()=>loadInvoices()[0]);
  ok(s.collected===4400 && s.clientBalance===8000 && inv.paid===4000 && inv.payments.length===1,'Delete removes a payment from its invoice / project');

  // ---------- Estimate vs actual ----------
  ok((await p.innerText('.fin-eva')).includes('Revenue') && (await p.locator('.fin-hint').count())===1,'estimate vs actual table, with a hint until a plan is entered');
  await p.click('[data-fin-action=plan]');
  await p.fill('#finP_materials','700'); await p.fill('#finP_labor','2000'); await p.fill('#finP_basic','300');
  ok(await p.textContent('#finPlanTotal')==='$3,000.00','planned total while typing: $3,000');
  await save();
  s=await summary();
  ok(s.plannedCosts===3000 && s.plannedRevenue===10000 && s.plannedProfit===7000,'planned costs $3,000, planned revenue $10,000 (original contract), planned profit $7,000');
  const eva=async label=>(await p.locator('.fin-eva tr',{hasText:label}).first().innerText()).replace(/\s+/g,' ');
  ok((await eva('Materials')).includes('-$100.00 Saved'),'materials $100 under plan → Saved');
  ok((await eva('Labor')).includes('+$200.00 Over budget'),'labor $200 over plan → Over budget');
  ok((await eva('Unexpected')).includes('+$250.00 Over budget') && (await eva('Rework')).includes('+$380.00 Over budget'),'unexpected and rework show where money is lost');
  ok((await eva('Total Costs')).includes('+$850.00 Over budget') && (await eva('Net Profit')).includes('+$1,550.00 Above plan') && (await eva('Revenue')).includes('+$2,400.00 Above plan'),'totals: costs +$850, revenue +$2,400, profit +$1,550');
  ok(await p.locator('.fin-eva .fin-bad').count()>=4 && await p.locator('.fin-eva .fin-good').count()>=3,'overruns highlighted red, savings green');

  // ---------- Edit, duplicates, delete ----------
  await sec('materials').locator('tr',{hasText:'Drywall sheets'}).locator('[data-fin-edit]').click();
  ok(await p.inputValue('#finF_qty')==='10' && await p.isVisible('#finFormDelete'),'edit opens the record with its values');
  await fill('qty',12);
  await save();
  ok(await kpi('Total Material Costs')==='$700.00' && (await summary()).netProfit===8450,'editing recalculates everything (materials $700, profit $8,450)');
  await openAdd('basic');
  await fill('category','fuel'); await fill('description','Truck fuel'); await fill('amount',120); await fill('date','2026-11-04');
  answer=false; await save(); answer=true;
  ok(dialogs.at(-1).includes('same date, description and amount already exists') && await p.isVisible('#finModal') && (await proj()).finance.basic.length===2,'a duplicate record asks first (cancel adds nothing)');
  await p.keyboard.press('Escape');
  ok(await p.isHidden('#finModal') && await p.isVisible('#projectModal'),'Escape closes only the record form, not the project window');
  await openAdd('basic');
  await fill('description','Parking'); await fill('category','parking'); await fill('amount',25);
  await save();
  ok((await proj()).finance.basic.length===3,'another expense is added');
  answer=false; await sec('basic').locator('tr',{hasText:'Parking'}).locator('[data-fin-delete]').click(); answer=true;
  ok((await proj()).finance.basic.length===3,'delete asks first; cancel keeps the record');
  await sec('basic').locator('tr',{hasText:'Parking'}).locator('[data-fin-delete]').click();
  ok((await proj()).finance.basic.length===2 && await kpi('Basic Expenses')==='$420.00','delete removes the record and recalculates');
  await openAdd('unexpected');
  await save();
  ok(dialogs.at(-1).includes('Please enter expense description') && await p.isVisible('#finModal'),'required fields are checked');
  await p.click('#finModal [data-fin-close]');

  // ---------- Attachments ----------
  const tmp=path.join(__dirname,'..','output','fin-receipt.txt'); fs.mkdirSync(path.dirname(tmp),{recursive:true}); fs.writeFileSync(tmp,'Receipt #123 $120.00');
  await sec('basic').locator('tr',{hasText:'Truck fuel'}).locator('[data-fin-edit]').click();
  await p.setInputFiles('[data-fin-att-input]',tmp);
  await p.waitForSelector('.fin-attach-list li[data-att]');
  ok((await p.innerText('.fin-attach-list')).includes('fin-receipt.txt'),'receipt attached to the expense (saved right away)');
  await p.click('#finModal [data-fin-close]');
  await p.waitForFunction(()=>{ const el=document.querySelector('[data-fin-sec=basic] [data-fin-attach]:not([hidden])'); return el && el.textContent.includes('1'); });
  ok(true,'the record shows 📎 1 in its list');
  const attOwner=await p.evaluate(()=>photoCountsByOwner());
  ok(Object.keys(attOwner).some(k=>k.startsWith('fin:'+pr.id+':')),'attachments are stored per project and record (fin:<project>:<record>)');
  await p.evaluate(()=>cleanupOrphanPhotos());
  ok(Object.keys(await p.evaluate(()=>photoCountsByOwner())).some(k=>k.startsWith('fin:')),'start-up photo cleanup keeps the attachments of existing projects');
  // A new record cancelled: its attachments are removed
  await openAdd('rework');
  await p.setInputFiles('[data-fin-att-input]',tmp);
  await p.waitForSelector('.fin-attach-list li[data-att]');
  await p.click('#finModal [data-fin-close]');
  await p.waitForTimeout(300);
  ok(Object.values(await p.evaluate(()=>photoCountsByOwner())).reduce((a,n)=>a+n,0)===1,'cancelling a new record removes the files attached meanwhile');

  // ---------- Filters ----------
  const historyRows=()=>p.locator('[data-fin-sec=history] tbody tr');
  const allTx=await historyRows().count();
  ok(allTx>=14,'transaction history lists every money event');
  await p.selectOption('#finPerson',{label:'John Smith'});
  ok(await sec('labor').locator('tbody tr[data-fin-row]').count()===1 && await sec('materials').locator('tbody tr[data-fin-row]').count()===0 && await sec('unexpected').locator('tbody tr[data-fin-row]').count()===1,'filter by employee: only John Smith\'s records');
  ok(await kpi('Total Project Revenue')==='$12,400.00','filters never change the project figures');
  await p.click('[data-fin-action=clear-filters]');
  await p.selectOption('#finPay','unpaid');
  ok(await sec('materials').locator('tbody tr[data-fin-row]').count()===1 && await sec('basic').locator('tbody tr[data-fin-row]').count()===1 && (await sec('materials').innerText()).includes('Joint compound'),'filter by payment status: unpaid records');
  await p.click('[data-fin-action=clear-filters]');
  await p.selectOption('#finCat','basic:fuel');
  ok(await sec('basic').locator('tbody tr[data-fin-row]').count()===1 && await sec('materials').count()===0 && await historyRows().count()===1,'filter by category (Basic · Fuel): other sections hidden');
  await p.click('[data-fin-action=clear-filters]');
  await p.fill('#finFrom','2026-11-05'); await p.locator('#finFrom').dispatchEvent('change');
  await p.fill('#finTo','2026-11-06'); await p.locator('#finTo').dispatchEvent('change');
  const dates=await p.evaluate(()=>[...document.querySelectorAll('[data-fin-sec=history] tbody td[data-label=Date]')].map(td=>td.textContent.trim()));
  ok(dates.length>0 && dates.every(d=>d==='Nov 5, 2026' || d==='Nov 6, 2026'),'filter by date range: Nov 5 – Nov 6 only');
  ok((await p.textContent('#finFilterNote')).includes('Filtered:'),'the filter note says how many entries are shown');
  await p.keyboard.press('Enter'); // Enter in a filter must not save / close the project window
  ok(await p.isVisible('#projectModal') && await p.isVisible('#pmFinancePane'),'Enter in a filter does not submit the project form');
  await p.click('[data-fin-action=clear-filters]');
  const hist=await p.innerText('[data-fin-sec=history]');
  ok(hist.includes('Payment on INV-') && hist.includes('+$4,000.00') && hist.includes('Payroll payment') && hist.includes('Change order '+est.estimateNumber+'-CO2') && hist.includes('Not counted'),'history: client payments from the invoice, payroll payments, proposed change order (not counted)');

  // ---------- Saving the Project tab keeps the financial records ----------
  await p.click('#pmTabDetails');
  ok(await p.textContent('#pmMaterialsTotal')==='$700.00','Project tab shows the materials summary from the Financial Dashboard');
  await p.fill('#pmNotes','Finance test note');
  await p.click('#projectForm button[type=submit]');
  pr=await proj();
  ok(pr.notes==='Finance test note' && pr.materials.length===2 && pr.finance.labor.length===2 && pr.finance.basic.length===2 && pr.finance.plan.labor===2000,'saving the Project tab keeps every financial record');
  ok((await card().locator('[data-action=finance]').innerText()).includes('$8,450.00'),'the CRM card shows the net profit');
  await card().locator('[data-action=finance]').click();
  ok(await p.isVisible('#pmFinancePane'),'the card\'s profit line opens the Financial Dashboard');
  await p.evaluate(()=>closeModal('projectModal'));

  // ---------- History, reload, cloud, other projects ----------
  const acts=await p.evaluate(()=>loadActivity().filter(a=>a.projectId===loadProjects()[0].id).map(a=>a.title));
  ok(acts.some(t=>t==='Labor entry added: John Smith · Hang drywall') && acts.some(t=>t.startsWith('Payroll payment: $1,000.00 to John Smith')) && acts.some(t=>t.startsWith('Expense deleted: Parking')) && acts.includes('Planned budget updated') && acts.includes('Client payment received: $500.00') && acts.includes('Client payment deleted: $500.00'),'the lead\'s history records financial changes');
  await p.reload();
  await p.evaluate(id=>openProjectModal(id,'finance'),pr.id);
  ok(await kpi('Net Profit')==='$8,450.00' && await kpi('Unpaid Payroll')==='$400.00','everything persists after reload');
  await p.evaluate(()=>closeModal('projectModal'));
  ok(await p.evaluate(()=>{
    const def=CLOUD_LISTS.find(d=>d.entity==='CrmProject');
    const p=loadProjects()[0];
    const back=normalizeProject(cloudToLocal(cloudToRemote(p,def.fields),def.fields));
    return JSON.stringify(back.finance)===JSON.stringify(p.finance) && JSON.stringify(back.materials)===JSON.stringify(p.materials);
  }),'financial records go to the shared cloud (in "extra") and come back intact');
  ok(await p.evaluate(()=>{
    const def=CLOUD_LISTS.find(d=>d.entity==='CrmProject');
    const old={id:'crm-old',clientName:'Old',materials:[{id:'m1',name:'Paint',store:'SW',qty:2,unitPrice:50}]};
    const before=cloudHash(cloudToRemote({...old,stage:'lead'},def.fields));
    const n=normalizeProject(old);
    return !('finance' in n) && JSON.stringify(Object.keys(n.materials[0]))==='["id","name","store","qty","unitPrice"]' && cloudRecordHash(def,old)===cloudRecordHash(def,n);
  }),'older projects and materials keep exactly the same shape (no needless cloud upload)');
  ok(await p.evaluate(()=>{ const x=newProjectRecord({clientName:'Other'}); return financeSummary(x).totalRevenue===0 && financeSummary(x).totalCosts===0 && financeSummary(x).margin===null; }),'another project starts at $0 (financial data is project-specific; margin "—" without revenue)');
  ok(await p.evaluate(()=>{
    // A job without an estimate: the contract value is entered by hand.
    const x=normalizeProject({id:'crm-x',clientName:'No estimate',finance:{contractValue:5000,basic:[{id:'b1',category:'fuel',amount:100}],
      labor:[{id:'l1',worker:'A',hours:2,rate:50,payments:[{id:'q1',amount:150}]}]}});
    const s=financeSummary(x);
    return s.contractSource==='manual' && s.totalRevenue===5000 && s.totalCosts===250 && s.netProfit===4750 && s.unpaidPayroll===0 && s.laborPaid===150 && s.paidExpenses===250;
  }),'a job without an estimate uses the contract value entered by hand; overpaid payroll costs what was paid, never negative unpaid');
  ok(await p.evaluate(()=>{
    // Paid $900 with no hours or fixed amount entered; another person still owed $300 is not hidden by it.
    const x=normalizeProject({id:'crm-y',clientName:'Paid only',finance:{contractValue:3650,labor:[
      {id:'l1',worker:'Andrew',mode:'hourly',payments:[{id:'q1',amount:900,date:'2026-12-22'}]},
      {id:'l2',worker:'Sam',mode:'fixed',fixedAmount:300}]}});
    const s=financeSummary(x);
    return s.costs.labor===1200 && s.totalCosts===1200 && s.netProfit===2450 && s.unpaidPayroll===300 && s.paidExpenses===900 && s.unpaidExpenses===300
      && financeCardLine(x).includes('$2,450');
  }),'a labor payment without hours or a fixed amount is a project cost (totals and CRM card)');
  ok(await p.evaluate(()=>normalizeFinance({labor:[{id:'a',worker:'X',hours:1,rate:1},{id:'a',worker:'X',hours:1,rate:1}]}).labor.length===1),'one record per id: duplicates are never stored');

  // ---------- Phone ----------
  const m=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await m.goto(FILE);
  await m.evaluate(list=>{ localStorage.setItem(STORAGE_KEYS.crm,JSON.stringify(list)); },await p.evaluate(()=>readStore(STORAGE_KEYS.crm,[])));
  await m.reload();
  await m.evaluate(()=>{ showPage('crm'); openProjectModal(loadProjects()[0].id,'finance'); });
  const wide=await m.evaluate(()=>{ const pane=document.getElementById('pmFinancePane'); return pane.scrollWidth-pane.clientWidth; });
  ok(await m.isVisible('.fin-kpis') && wide<=2,'phone: the dashboard fits the screen (no sideways scrolling)');
  ok(await m.evaluate(()=>getComputedStyle(document.querySelector('.fin-table thead')).display)==='none','phone: record tables become stacked cards');
  await m.setViewportSize({width:390,height:3000});
  await m.screenshot({path:path.join(__dirname,'..','output','finance-phone.png')});
  await m.close();
  await p.evaluate(id=>openProjectModal(id,'finance'),pr.id);
  await p.setViewportSize({width:1360,height:5600});
  await p.screenshot({path:path.join(__dirname,'..','output','finance-desktop.png')});

  // ---------- 💰 Financials page (menu) ----------
  await p.setViewportSize({width:1360,height:1000});
  await p.evaluate(()=>closeModal('projectModal'));
  // A second job, without an estimate, losing money: contract $1,000, costs $1,500 (payroll unpaid).
  await p.evaluate(()=>{ const l=readStore(STORAGE_KEYS.crm,[]); l.push({id:'crm-loss',clientName:'TEST Losing Job',stage:'completed',
    finance:{contractValue:1000,labor:[{id:'l9',worker:'Sam',mode:'fixed',fixedAmount:1500}],plan:{labor:1200}},createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z'});
    l.push({id:'crm-lead',clientName:'TEST Empty Lead',stage:'lead'}); localStorage.setItem(STORAGE_KEYS.crm,JSON.stringify(l)); });
  await p.click('#mainNav [data-page=financials]');
  ok(await p.isVisible('#page-financials') && (await p.textContent('#mainNav [data-page=financials]')).includes('Financials'),'menu: 💰 Financials page');
  const pageRows=()=>p.locator('#finPageBody tbody tr.fin-page-row');
  ok(await pageRows().count()===2,'jobs are listed; an empty lead is not');
  const pk=async label=>(await p.locator('#finPageBody .fin-kpi').filter({has:p.locator('.fin-kpi-label',{hasText:new RegExp('^'+label+'$')})}).locator('.fin-kpi-value').textContent()).trim();
  ok(await pk('Revenue \\(completed\\)')==='$1,000.00' && await pk('Costs \\(completed\\)')==='$1,500.00' && await pk('Net Profit \\(completed\\)')==='-$500.00','profit counts only completed projects: the completed job $1,000 − $1,500 = -$500 (the open job is not in profit)');
  ok((await pk('In Progress \\(not in profit\\)'))==='1 job' && (await p.innerText('#finPageBody')).includes('revenue $12,400.00'),'the job in progress is shown apart ("not in profit")');
  ok(await pk('Collected from Clients')==='$4,400.00','cash collected counts all projects');
  ok(await pk('Unpaid Payroll')==='$1,900.00' && await pk('Outstanding Client Payments')==='$9,000.00','company totals: unpaid payroll $1,900, clients owe $9,000');
  const lossRow=p.locator('#finPageBody tr',{hasText:'TEST Losing Job'});
  ok((await lossRow.innerText()).includes('-$500.00') && (await lossRow.innerText()).includes('Over $300.00'),'a project row: net profit -$500, over budget by $300');
  const foot=await p.innerText('#finPageBody tfoot');
  ok(foot.includes('Completed projects (1)') && foot.includes('-$500.00') && foot.includes('In progress (1)') && foot.includes('$8,450.00'),'totals rows: completed (in profit) and in progress apart');
  ok((await lossRow.innerText()).includes('In profit') && (await p.locator('#finPageBody tr',{hasText:'TEST Finance Client'}).innerText()).includes('not in profit'),'each row says whether it counts in profit');
  await p.selectOption('#finPageShow','loss');
  ok(await pageRows().count()===1 && (await pageRows().first().innerText()).includes('TEST Losing Job'),'filter: losing money');
  await p.selectOption('#finPageShow','');
  await p.selectOption('#finPageSort','profit-desc');
  ok((await pageRows().first().innerText()).includes('TEST Finance Client'),'sort: highest profit first');
  await p.fill('#finPageSearch','losing');
  ok(await pageRows().count()===1,'search by client');
  await p.fill('#finPageSearch','');
  await p.selectOption('#finPageStage','lead');
  ok(await pageRows().count()===1 && (await pageRows().first().innerText()).includes('TEST Empty Lead'),'stage filter shows leads too');
  await p.selectOption('#finPageStage','active');
  const dl=p.waitForEvent('download');
  await p.click('#btnFinExport');
  const csv=fs.readFileSync(await (await dl).path(),'utf8');
  ok(csv.includes('Net profit') && csv.includes('Counted in profit') && csv.includes('TEST Losing Job') && csv.includes('-500'),'Export CSV');
  await lossRow.locator('[data-fin-open]').click();
  ok(await p.isVisible('#pmFinancePane') && (await p.textContent('#projectModalTitle'))==='TEST Losing Job','Open → that project\'s Financial Dashboard tab');
  await p.click('#pmFinancePane [data-fin-add=basic]');
  await p.fill('#finF_amount','100'); await p.click('#finFormSave');
  await p.evaluate(()=>closeModal('projectModal'));
  ok(await pk('Costs \\(completed\\)')==='$1,600.00','a change in a project shows on the page when its window closes');
  const m2=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await m2.goto(FILE);
  await m2.evaluate(list=>localStorage.setItem(STORAGE_KEYS.crm,JSON.stringify(list)),await p.evaluate(()=>readStore(STORAGE_KEYS.crm,[])));
  await m2.reload(); await m2.evaluate(()=>showPage('financials'));
  ok(await m2.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'phone: the Financials page fits the screen');
  await m2.setViewportSize({width:390,height:2200});
  await m2.screenshot({path:path.join(__dirname,'..','output','financials-phone.png')});
  await m2.close();
  await p.setViewportSize({width:1360,height:1300});
  await p.screenshot({path:path.join(__dirname,'..','output','financials-desktop.png')});

  // ---------- Figures typed by hand (click the number) ----------
  // The job: contract $10,000 + additional $2,400; see the top of the file for its records.
  await p.evaluate(()=>{ showPage('crm'); const x=loadProjects().find(y=>y.clientName==='TEST Finance Client'); openProjectModal(x.id); showProjectTab('finance'); });
  const S=()=>p.evaluate(()=>{ const s=financeSummary(getProject(EDITING_PROJECT_ID)); return {rev:s.totalRevenue,contract:s.originalContract,add:s.approvedAdditional,costs:s.costs,total:s.totalCosts,net:s.netProfit,rec:s.recorded,paid:s.paidExpenses,unpaid:s.unpaidExpenses,payroll:s.unpaidPayroll}; });
  const r2=v=>Math.round(v*100)/100;
  const type=async(key,v)=>{ await p.click(`[data-fin-total=${key}]`); await p.fill('#finTotalValue',String(v)); await p.click('#finFormSave'); };
  const s0=await S();
  const recsBefore=await p.evaluate(()=>JSON.stringify([getProject(EDITING_PROJECT_ID).materials,getProject(EDITING_PROJECT_ID).finance.labor]));
  ok(await p.locator('.fin-kpi-edit').count()===8,'8 figures can be clicked and changed; the calculated ones cannot');
  await p.click('[data-fin-total=materials]');
  ok(await p.inputValue('#finTotalValue')===String(s0.costs.materials),'click a figure: a form with its current amount');
  await p.fill('#finTotalValue','1234.56'); await p.keyboard.press('Enter');
  let s1=await S();
  ok(s1.costs.materials===1234.56 && s1.total===r2(s0.total-s0.costs.materials+1234.56) && s1.net===r2(s1.rev-s1.total),'typed materials total: costs and net profit follow');
  ok(await kpi('Total Material Costs')==='$1,234.56' && (await kpiBox('Total Material Costs').innerText()).includes('Set by hand'),'the card shows the typed total, marked "Set by hand"');
  await type('labor',0);
  s1=await S();
  ok(s1.costs.labor===0 && s1.payroll===0 && r2(s1.paid+s1.unpaid)===s1.total,'0 is accepted; unpaid payroll is never more than the total');
  ok(await p.evaluate(()=>JSON.stringify([getProject(EDITING_PROJECT_ID).materials,getProject(EDITING_PROJECT_ID).finance.labor]))===recsBefore,'the records are kept as they were');
  await type('contract',9000);
  await type('additional',500);
  await type('revenue',12000);
  s1=await S();
  ok(s1.rev===12000 && s1.contract===11500 && s1.add===500,'typed revenue: the contract value changes to match');
  ok(await p.evaluate(()=>{ const x=getProject(EDITING_PROJECT_ID); return baseContractTotal(getEstimate(x.estimateId)); })===10000,'the estimate itself does not change');
  ok(await p.evaluate(()=>{ const x=getProject(EDITING_PROJECT_ID); return financeCardLine(x).includes(money(financeSummary(x).netProfit)); }),'the CRM card shows the same profit');
  dialogs.length=0;
  await p.click('[data-fin-total=basic]'); await p.fill('#finTotalValue','-5'); await p.click('#finFormSave');
  await p.fill('#finTotalValue',''); await p.click('#finFormSave');
  ok(dialogs.length===2 && await p.isVisible('#finTotalValue'),'negative and empty amounts are refused');
  await p.click('#finModal [data-fin-close] >> nth=0');
  dialogs.length=0;
  await type('revenue',100);
  ok(dialogs.length===1 && dialogs[0].includes('cannot be less'),'revenue below the additional work is refused');
  await p.click('#finModal [data-fin-close] >> nth=0');
  await type('unexpected',0); await type('rework',0); await type('basic',0);
  const mon=await p.evaluate(()=>{ const all=Object.values(financialsMonthly().months).reduce((t,m)=>t+m.costs,0); const sum=loadProjects().reduce((t,x)=>t+financeSummary(x).totalCosts,0); return [all,sum]; });
  ok(Math.abs(mon[0]-mon[1])<0.05,'By month: costs add up to the same total');
  await p.reload();
  await p.evaluate(()=>{ const x=loadProjects().find(y=>y.clientName==='TEST Finance Client'); openProjectModal(x.id); showProjectTab('finance'); });
  ok((await S()).costs.materials===1234.56 && (await S()).costs.labor===0,'typed totals are kept after a reload');
  for(const k of ['contract','additional','materials','labor','basic','unexpected','rework']){ await p.click(`[data-fin-total=${k}]`); await p.click('[data-fin-total-reset]'); }
  ok(JSON.stringify(await S())===JSON.stringify(s0) && await p.evaluate(()=>!('overrides' in getProject(EDITING_PROJECT_ID).finance)),'"Use the records total" brings every figure back');
  await p.evaluate(()=>{ closeModal('projectModal'); const x=loadProjects().find(y=>y.clientName==='TEST Empty Lead'); openProjectModal(x.id); showProjectTab('finance'); });
  await type('revenue',7000);
  ok((await S()).rev===7000 && await p.evaluate(()=>getProject(EDITING_PROJECT_ID).finance.contractValue)===7000,'a job without an estimate: the typed value is its contract value');
  await type('materials',300);
  await p.setViewportSize({width:390,height:844});
  await p.screenshot({path:path.join(__dirname,'..','output','finance-byhand-phone.png')});
  await p.setViewportSize({width:1360,height:1300});

  ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); console.log(`\n${pass} passed, ${fail+1} failed`); process.exit(1); });
