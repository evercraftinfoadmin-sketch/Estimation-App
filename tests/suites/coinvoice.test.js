// Change orders on the job's one invoice: an approved change order is added to the existing
// invoice automatically (never a separate invoice), edits / un-approval / deletion follow, and the
// invoice, its PDF and its email show Original estimate, Approved change orders, Updated total,
// Payments received and Remaining balance. The change orders stay separate records.
const { launch, FILE } = require('../helpers');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
(async()=>{
  const b=await launch(); const p=await b.newPage({viewport:{width:1360,height:1000}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  p.on('dialog',d=>d.accept());
  await p.addInitScript(()=>{ window.__prints=0; window.print=()=>{window.__prints++;}; });
  await p.goto(FILE);
  const ests=()=>p.evaluate(()=>loadEstimates());
  const invs=()=>p.evaluate(()=>loadInvoices());
  async function addLine(category,label,qty,price){
    await p.click(`[data-action=add-service][data-category=${category}]`);
    const row=p.locator(`#items-${category} .line-item`).last();
    await row.locator('select').selectOption({label});
    await row.locator('[data-field=quantity]').fill(String(qty));
    await row.locator('[data-field=price]').fill(String(price));
  }

  // The job: painting $3,000 (no tax), accepted, with a CRM project.
  await p.fill('#clientName','Ann Lee'); await p.fill('#clientEmail','ann@x.com'); await p.fill('#projectAddress','1 Main St');
  await p.fill('#estTaxRate','0');
  await addLine('painting','Interior Painting',1000,3);
  await p.click('#btnSaveEstimate');
  const [orig]=await ests();
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),orig.id);
  await p.evaluate(id=>{ createProjectFromEstimate ? createProjectFromEstimate(id) : null; },orig.id).catch(()=>{});
  await p.evaluate(()=>closeModal('projectModal'));

  // The invoice is made, a $1,000 deposit recorded, and it is sent.
  await p.evaluate(id=>makeInvoiceForEstimate(id),orig.id);
  await p.fill('#invPayAmount','1000');
  await p.click('[data-inv=add-payment]');
  await p.click('#invoiceForm [type=submit]');
  let [inv]=await invs();
  await p.evaluate(id=>{ const l=loadInvoices(); l.find(i=>i.id===id).status='sent'; saveInvoices(l); },inv.id);
  ok(inv && inv.total===3000 && inv.paid===1000 && inv.balance===2000 && inv.changeOrders.length===0,'job invoice: $3,000, $1,000 paid, balance $2,000');

  // Change Order 1: +$800 drywall, −$500 painting = +$300. A draft does not touch the invoice.
  await p.evaluate(id=>createChangeOrder(id),orig.id);
  await p.fill('#clientMessage','Extra drywall in the garage; less painting in the hall.').catch(()=>{});
  await addLine('drywall','Drywall Repair',4,200);
  await addLine('credit','Interior Painting',1,500);
  await p.click('#btnSaveEstimate');
  let co1=(await ests()).find(e=>e.changeOrderSeq===1);
  ok(co1 && co1.customerTotal===300 && co1.status==='draft','Change Order 1 saved as its own record: $300, draft');
  [inv]=await invs();
  ok(inv.total===3000 && !inv.items.some(it=>it.changeOrderId),'a draft change order is not on the invoice');

  // Approved → added to the SAME invoice automatically.
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),co1.id);
  let all=await invs(); inv=all[0];
  ok(all.length===1,'still one invoice for the job (no separate change order invoice)');
  ok(inv.total===3300 && inv.paid===1000 && inv.balance===2300,'approved Change Order 1 added: total $3,300, paid $1,000, balance $2,300');
  ok(inv.changeOrders.length===1 && inv.changeOrders[0].id===co1.id && inv.changeOrders[0].estimateNumber===co1.estimateNumber && inv.changeOrders[0].approvedAt,'invoice records the change order (id, number, approval date)');
  ok(inv.items.filter(it=>it.changeOrderId===co1.id).length===2 && inv.items.some(it=>it.name==='Change Order 1 · Credit: Interior Painting' && it.total===-500),'its lines are on the invoice, credit subtracted');
  ok(inv.scope.includes('Includes approved Change Order 1'),'scope of work mentions the change order');
  ok((await ests()).some(e=>e.id===co1.id && e.status==='accepted'),'the change order stays a separate record (accepted)');

  // Edited after approval → its lines are replaced (no duplicates).
  await p.evaluate(id=>openEstimate(id),co1.id);
  await p.locator('#items-drywall .line-item').first().locator('[data-field=quantity]').fill('5');
  await p.click('#btnSaveEstimate');
  [inv]=await invs();
  ok(inv.total===3500 && inv.items.filter(it=>it.changeOrderId===co1.id).length===2,'edited Change Order 1 ($500): invoice $3,500, lines replaced not duplicated');

  // Change Order 2: −$200, approved.
  await p.evaluate(id=>createChangeOrder(id),orig.id);
  await addLine('credit','Interior Painting',1,200);
  await p.click('#btnSaveEstimate');
  const co2=(await ests()).find(e=>e.changeOrderSeq===2);
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),co2.id);
  [inv]=await invs();
  ok(inv.total===3300 && inv.balance===2300 && inv.changeOrders.map(c=>c.seq).join()==='1,2','Change Order 2 (−$200) added: total $3,300');
  const order=inv.items.map(it=>it.changeOrderId===co1.id?'1':it.changeOrderId===co2.id?'2':'o').join('');
  ok(/^o+1+2+$/.test(order),'lines ordered: original, Change Order 1, Change Order 2');

  // The invoice editor: grouped lines and the breakdown.
  await p.evaluate(id=>openInvoiceEditor(id),inv.id);
  const tot=await p.innerText('#invTotals');
  ok(/Original estimate\s+\$3,000\.00/.test(tot) && /Change Order 1 · .*-CO1\s+\$500\.00/.test(tot) && /Change Order 2 · .*-CO2\s+-\$200\.00/.test(tot),'editor: original $3,000, CO1 $500, CO2 -$200');
  ok(/Approved change orders\s+\$300\.00/.test(tot) && /UPDATED TOTAL\s+\$3,300\.00/.test(tot) && /Payments received\s+\$1,000\.00/.test(tot) && /REMAINING BALANCE\s+\$2,300\.00/.test(tot),'editor: approved $300, updated total $3,300, payments $1,000, balance $2,300');
  ok(await p.locator('#invItems tr.inv-group').count()===3,'editor: lines grouped under Original estimate, Change Order 1 and 2');

  // The client's PDF and email: one document with all of it.
  const pdf=await p.evaluate(id=>{ renderInvoicePrint(getInvoice(id)); return document.getElementById('printView').innerText; },inv.id);
  ok(pdf.includes('Original estimate') && pdf.includes(co1.estimateNumber) && pdf.includes(co2.estimateNumber) && pdf.includes('Approved'),'PDF: original estimate and each change order with its number and approval');
  ok(/Approved change orders\s*\$300\.00/.test(pdf) && /UPDATED TOTAL\s*\$3,300\.00/.test(pdf) && /Payments received\s*\$1,000\.00/.test(pdf) && /REMAINING BALANCE\s*\$2,300\.00/.test(pdf),'PDF: approved change orders, updated total, payments received, remaining balance');
  ok(pdf.includes('Drywall Repair') && !pdf.includes('Change Order 1 · Drywall Repair'),'PDF: change order lines listed under their change order');
  const mail=await p.evaluate(id=>buildInvoiceEmailSummary(getInvoice(id)),inv.id);
  ok(mail.includes('Original estimate') && mail.includes(`Change Order 1 (${co1.estimateNumber}): $500.00`) && mail.includes('Approved change orders: $300.00') && mail.includes('UPDATED TOTAL: $3,300.00') && mail.includes('Payments received: $1,000.00') && mail.includes('REMAINING BALANCE: $2,300.00'),'email: the same breakdown');
  await p.evaluate(()=>closeModal('invoiceModal'));

  // A change order on Saved Estimates / CRM opens the job's invoice, never a new one.
  await p.evaluate(id=>makeInvoiceForEstimate(id),co2.id);
  ok(await p.evaluate(()=>EDITING_INVOICE && !EDITING_INVOICE.isNew) && (await invs()).length===1,'Make Invoice on a change order opens the job invoice');
  await p.evaluate(()=>closeModal('invoiceModal'));

  // Un-approved → removed; deleted → removed.
  await p.evaluate(id=>setEstimateStatus(id,'rejected'),co2.id);
  [inv]=await invs();
  ok(inv.total===3500 && !inv.items.some(it=>it.changeOrderId===co2.id) && inv.changeOrders.length===1,'Change Order 2 rejected: removed from the invoice ($3,500)');
  await p.evaluate(id=>{ window.confirm=()=>true; deleteEstimate(id); },co1.id);
  [inv]=await invs();
  ok(inv.total===3000 && inv.balance===2000 && !inv.changeOrders.length && !inv.items.some(it=>it.changeOrderId),'Change Order 1 deleted: removed, back to $3,000');
  ok(!inv.scope.includes('Change Order'),'scope of work follows');

  // Older invoices: change order lines copied by name only are linked, not added twice.
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),co2.id);
  await p.evaluate(id=>{ const l=loadInvoices(); const i=l.find(x=>x.id===id);
    i.items=i.items.filter(it=>!it.changeOrderId).concat([{id:'li-old',category:'credit',name:'Change Order 2 · Credit: Interior Painting',quantity:1,price:200,total:-200}]);
    i.changeOrders=[]; saveInvoices(l); },inv.id);
  await p.evaluate(id=>openInvoiceEditor(id),inv.id);
  [inv]=await invs();
  ok(inv.total===2800 && inv.items.filter(it=>it.name.startsWith('Change Order 2')).length===1 && inv.items.find(it=>it.id==='li-old').changeOrderId===co2.id,'older invoice: existing change order line linked, not duplicated');
  await p.evaluate(()=>closeModal('invoiceModal'));

  // An invoice without change orders keeps the plain layout.
  const plain=await p.evaluate(()=>{ const i=newInvoiceRecord({clientName:'X',items:[{id:'a',category:'invoice',name:'Work',quantity:1,price:100,total:100}]}); renderInvoicePrint(i); return document.getElementById('printView').innerText+'|'+buildInvoiceEmailSummary(i); });
  ok(!plain.includes('UPDATED TOTAL') && plain.includes('BALANCE DUE'),'invoice without change orders: plain TOTAL / BALANCE DUE');

  ok(!errs.length,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
