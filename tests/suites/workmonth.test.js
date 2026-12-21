// The month a project counts in (📅 Month): chosen on the CRM card or in the project window, kept
// on the project, filtered on the board, and used by 💰 Financials → By month (jobs and the
// "Projects by month" list with each project's total).
const { launch, FILE } = require('../helpers');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
(async()=>{
  const b=await launch(); const p=await b.newPage({viewport:{width:1500,height:1000}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{ if(m.type()==='error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  p.on('dialog',d=>d.accept());
  await p.goto(FILE);
  await p.waitForFunction(()=>typeof loadProjects==='function' && (typeof CLOUD==='undefined' || CLOUD.state!=='syncing'));
  const [M0,M1]=await p.evaluate(()=>{ const n=localISODate().slice(0,7); return [n,finMonthAdd(n,-1)]; });

  // Three projects: A started (job in progress), $5,000 by hand; B lead; C completed this month, $2,000.
  await p.evaluate(()=>{
    const fin=v=>({finance:{contractValue:v}});
    const l=loadProjects();
    l.push(normalizeProject({id:'crm_a',clientName:'Ann Month',stage:'started',...fin(5000)}),
      normalizeProject({id:'crm_b',clientName:'Bob Lead',stage:'lead'}),
      normalizeProject({id:'crm_c',clientName:'Cid Done',stage:'completed',completedAt:new Date().toISOString(),...fin(2000)}));
    saveProjects(l);
  });
  const proj=id=>p.evaluate(id=>getProject(id),id);
  ok(!('workMonth' in await proj('crm_a')),'a project without a month keeps its shape (no workMonth)');
  await p.click('#mainNav [data-page=crm]');

  // On the CRM card.
  const card=p.locator('.kcard[data-id=crm_a]');
  ok(await card.locator('[data-action=work-month]').count()===1,'the card has a 📅 Month menu');
  ok((await card.locator('[data-action=work-month] option').allTextContents()).length===26,'it offers a year back and a year ahead (25 months + not set)');
  await card.locator('[data-action=work-month]').selectOption(M1);
  ok((await proj('crm_a')).workMonth===M1,'choosing a month on the card saves it on the project');
  ok(await p.locator('.kcard[data-id=crm_a] .kcard-month.month-set').count()===1,'the card shows the month as set');

  // In the project window.
  await p.evaluate(()=>openProjectModal('crm_b'));
  ok(await p.inputValue('#pmWorkMonth')==='','project window: Month not set');
  await p.selectOption('#pmWorkMonth',M0);
  await p.click('#projectModal [type=submit]');
  ok((await proj('crm_b')).workMonth===M0,'project window: the month is saved');
  await p.evaluate(()=>closeModal('projectModal'));

  // Board filter.
  const names=()=>p.locator('#crmBoard .kcard .kcard-title').evaluateAll(xs=>xs.map(x=>x.textContent.trim()));
  await p.selectOption('#crmMonthFilter',M1);
  let n=await names();
  ok(n.length===1 && n[0].startsWith('Ann Month'),'filter by month: only that month\'s project');
  await p.selectOption('#crmMonthFilter','none');
  n=await names();
  ok(n.some(x=>x.startsWith('Cid Done')) && !n.some(x=>x.startsWith('Ann Month') || x.startsWith('Bob Lead')),'filter "No month": projects without a month');
  await p.selectOption('#crmMonthFilter','all');

  // Financials → By month.
  const data=await p.evaluate(()=>{ const d=financialsMonthly(); return {jobs:Object.fromEntries(Object.entries(d.jobs).map(([k,v])=>[k,v.map(j=>[j.p.id,j.total,j.source])])), months:d.months}; });
  ok(JSON.stringify(data.jobs[M1])===JSON.stringify([['crm_a',5000,'manual']]),'a job in progress with a month counts in that month ($5,000)');
  ok((data.jobs[M0]||[]).some(j=>j[0]==='crm_b' && j[2]==='manual') && (data.jobs[M0]||[]).some(j=>j[0]==='crm_c' && j[1]===2000 && j[2]==='saved'),'this month: the lead marked for it, and the completed job without a month (by completion date)');
  ok(data.months[M1].revenue===5000 && data.months[M1].completed===1,'the month row adds the project\'s revenue');
  await p.evaluate(id=>updateProject(id,{workMonth:''}),'crm_a');
  ok(!('workMonth' in await proj('crm_a')),'"not set" removes the month');
  const again=await p.evaluate(()=>financialsMonthly().jobs);
  ok(!(again[M1]||[]).length,'without a month, a job in progress is not counted in a month');
  await p.evaluate(m=>updateProject('crm_a',{workMonth:m}),M1);

  await p.click('#mainNav [data-page=financials]');
  await p.selectOption('#finPageView','months');
  const box=p.locator(`[data-fin-month-projects="${M1}"]`);
  ok(await box.count()===1,'page: "Projects by month" lists the month');
  ok((await box.locator('summary').innerText()).includes('1 project') && (await box.locator('summary').innerText()).includes('$5,000.00'),'page: the month shows its projects and their total');
  await box.locator('summary').click();
  const row=await box.locator('tbody tr').first().innerText();
  ok(row.includes('Ann Month') && row.includes('$5,000.00') && row.includes('month chosen in the CRM'),'page: each project with its total and why it is in that month');
  ok(/\bJobs\b/i.test(await p.locator('.fin-month-table thead').innerText()),'page: the table has the Jobs columns');

  ok(!errs.length,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
