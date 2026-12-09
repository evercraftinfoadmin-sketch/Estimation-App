// One customer → several projects → several estimates per project (js/projects.js).
// Test data only: "TEST Multi Client" with a first job (estimate $10,000), a second job added from
// the lead window, a second estimate in the first job, and a lead made earlier as a duplicate.
const { launch, FILE } = require('../helpers');
const path = require('path');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
(async()=>{
  const b=await launch(); const p=await b.newPage({viewport:{width:1360,height:1000}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  const dialogs=[]; let answer=true; p.on('dialog',d=>{dialogs.push(d.message()); answer ? d.accept() : d.dismiss();});
  await p.goto(FILE);
  async function addLine(category,label,qty,price){
    await p.click(`[data-action=add-service][data-category=${category}]`);
    const row=p.locator(`#items-${category} .line-item`).last();
    await row.locator('select').selectOption({label});
    await row.locator('[data-field=quantity]').fill(String(qty));
    await row.locator('[data-field=price]').fill(String(price));
  }
  const projects=()=>p.evaluate(()=>loadProjects());
  const byName=async n=>(await projects()).find(x=>x.projectName===n);

  // ---------- Setup: a lead with its estimate (as before) ----------
  await p.fill('#clientName','TEST Multi Client'); await p.fill('#clientEmail','multi@test.example'); await p.fill('#clientPhone','555-010-2000');
  await p.fill('#projectAddress','1 First St'); await p.fill('#estTaxRate','0');
  await addLine('painting','Interior Painting',1000,10);
  await p.click('#btnSaveEstimate');
  const estA=await p.evaluate(()=>loadEstimates()[0]);
  await p.click('#mainNav [data-page=estimates]');
  await p.locator('#estimatesBody tr').first().locator('[data-action=crm]').click();
  let first=(await projects())[0];
  ok(first.estimateId===estA.id && first.projectName==='' && !first.client_id,'setup: a lead with its $10,000 estimate (made the old way, no client record yet)');
  ok(await p.evaluate(()=>{ const def=CLOUD_LISTS.find(d=>d.entity==='CrmProject'); const r=readStore(STORAGE_KEYS.crm,[])[0];
    const {projectName,projectDescription,...old}=r; return cloudRecordHash(def,old)===cloudRecordHash(def,r); }),'existing leads keep their cloud fingerprint (no re-upload because of the new fields)');

  // ---------- The Projects tab ----------
  await p.click('#pmTabProjects');
  ok(await p.isVisible('#pmProjectsPane') && await p.isHidden('#pmDetailsPane'),'lead window: 📁 Projects tab');
  ok(await p.locator('.prj-card').count()===1 && (await p.innerText('.prj-card')).includes(estA.estimateNumber) && (await p.innerText('.prj-card')).includes('Main estimate'),'it lists the lead\'s project with its estimate (★ main)');

  // ---------- Add New Project ----------
  await p.click('[data-prj-add]');
  ok(await p.isVisible('#prjModal') && (await p.innerText('#prjClient'))==='TEST Multi Client','Add New Project opens for the same customer');
  dialogs.length=0;
  await p.click('#prjSave');
  ok(dialogs.some(d=>d.includes('project name')) && await p.isVisible('#prjModal'),'a project needs a name');
  await p.fill('#prjName','TEST Bathroom remodel'); await p.fill('#prjDesc','Replace tub and tiles');
  ok((await p.locator('#prjProperty option:checked').innerText()).includes('1 First St'),'address: the customer\'s address is offered');
  await p.click('#prjSave');
  const bath=await byName('TEST Bathroom remodel');
  first=(await projects()).find(x=>x.id===first.id);
  const clients=await p.evaluate(()=>loadClients());
  ok(bath && clients.length===1 && bath.client_id===clients[0].id && first.client_id===clients[0].id,'the new project is linked to the same customer (one client record, not a second lead / customer)');
  ok(bath.projectDescription==='Replace tub and tiles' && bath.address==='1 First St' && bath.stage==='lead' && !bath.estimateId,'it has its own name, description, address and status, and no estimate yet');
  ok(first.estimateId===estA.id && first.clientName==='TEST Multi Client' && first.address==='1 First St','the first project is unchanged (only linked to the client)');
  ok(await p.locator('.prj-card').count()===2 && (await p.textContent('#pmTabProjects')).includes('(2)'),'the Projects tab lists both projects');
  // The same name again asks first
  await p.click('[data-prj-add]'); await p.fill('#prjName','test bathroom REMODEL');
  dialogs.length=0; answer=false; await p.click('#prjSave'); answer=true;
  ok(dialogs.some(d=>d.includes('already has a project named')) && (await projects()).length===2,'a second project with the same name asks first');
  await p.keyboard.press('Escape');
  ok(await p.isHidden('#prjModal') && await p.isVisible('#projectModal'),'Escape closes only the Add New Project window');

  // ---------- Statuses are independent ----------
  await p.locator(`[data-prj="${bath.id}"] [data-prj-stage]`).selectOption('prospect');
  ok((await byName('TEST Bathroom remodel')).stage==='prospect' && (await projects()).find(x=>x.id===first.id).stage==='lead','each project has its own status');

  // ---------- Board ----------
  await p.evaluate(()=>closeModal('projectModal'));
  await p.click('#mainNav [data-page=crm]');
  ok(await p.locator('.kcard',{hasText:'TEST Multi Client'}).count()===2 && await p.locator('.kcard .kcard-projects',{hasText:'2 projects of this customer'}).count()===2,'board: each project is a card, marked "👤 2 projects of this customer"');
  ok(await p.locator('.kcard',{hasText:'📁 TEST Bathroom remodel'}).count()===1,'board: the card shows the project name');
  await p.fill('#crmSearch','bathroom'); await p.dispatchEvent('#crmSearch','input');
  ok(await p.locator('.kcard').count()===1,'search finds a project by its name');
  await p.fill('#crmSearch',''); await p.dispatchEvent('#crmSearch','input');
  await p.locator('.kcard',{hasText:'TEST Bathroom remodel'}).locator('[data-action=projects]').click();
  ok(await p.isVisible('#pmProjectsPane') && (await p.locator('.prj-current').innerText()).includes('TEST Bathroom remodel'),'"2 projects" on a card opens the Projects tab');

  // ---------- Create Estimate inside a project ----------
  await p.locator(`[data-prj="${bath.id}"] [data-prj-new-est]`).click();
  ok(await p.isVisible('#page-builder') && await p.inputValue('#clientName')==='TEST Multi Client' && await p.evaluate(()=>BUILDER.crmProjectId)===bath.id,'Create Estimate in the bathroom project: a new estimate for that project, client filled in');
  await addLine('drywall','Drywall Repair',2,1500);
  await p.click('#btnSaveEstimate');
  const estB=(await p.evaluate(()=>loadEstimates())).find(e=>e.customerTotal===3000);
  let b2=await byName('TEST Bathroom remodel');
  ok(estB && estB.crmProjectId===bath.id && b2.estimateId===estB.id && b2.estimateTotal===3000,'saved: it is the bathroom project\'s estimate ($3,000)');
  ok((await projects()).find(x=>x.id===first.id).estimateId===estA.id,'the first project keeps its own estimate');

  // ---------- A second estimate in the same project (no longer replaces the first) ----------
  await p.click('#mainNav [data-page=crm]');
  await p.locator('.kcard',{hasText:estA.estimateNumber}).locator('[data-action=open]').click();
  ok((await p.innerText('#pmEstimate')).includes('Create another estimate'),'Project tab: "+ Create another estimate"');
  await p.click('#pmEstimate [data-pm-action=create-estimate-new]');
  ok(await p.evaluate(()=>BUILDER.crmProjectId)===first.id && !(await p.evaluate(()=>BUILDER.id)),'it opens a NEW estimate for the same project (before: it reopened the existing one)');
  await addLine('painting','Interior Painting',500,9);
  await p.click('#btnSaveEstimate');
  const estC=(await p.evaluate(()=>loadEstimates())).find(e=>e.customerTotal===4500);
  first=(await projects()).find(x=>x.id===first.id);
  ok(estC.crmProjectId===first.id && first.estimateId===estA.id && first.estimateTotal===10000,'the second estimate is kept in the project; the main estimate ($10,000) is unchanged');
  ok((await p.innerText('#builderMeta')).includes('another estimate of this project'),'the builder says it is another estimate of the project');
  ok((await p.evaluate(()=>loadClients().length))===1 && (await projects()).length===2,'still one customer, two projects: no duplicate lead');

  await p.click('#mainNav [data-page=crm]');
  await p.locator('.kcard',{hasText:estA.estimateNumber}).locator('[data-action=open]').click();
  ok((await p.innerText('#pmEstimate')).includes('1 more estimate'),'Project tab: "1 more estimate in this project"');
  await p.click('#pmTabProjects');
  const card=()=>p.locator(`[data-prj="${first.id}"]`);
  ok(await card().locator('.prj-est').count()===2 && (await card().innerText()).includes(estC.estimateNumber),'Projects tab: the project lists both estimates');

  // ---------- The main estimate ----------
  await card().locator(`[data-prj-main="${estC.id}"]`).click();
  first=(await projects()).find(x=>x.id===first.id);
  ok(first.estimateId===estC.id && first.estimateTotal===4500 && (await p.evaluate(id=>getEstimate(id).crmProjectId,estA.id))===first.id,'"Make main": the second estimate gives the contract ($4,500); the first stays in the project');
  ok(await card().locator('.prj-est-main').count()===1 && (await card().locator('.prj-est-main').innerText()).includes(estC.estimateNumber),'the main estimate is marked');
  // The client accepts the first estimate while the main one is not accepted: it becomes main again.
  await p.evaluate(()=>closeModal('projectModal'));
  await p.click('#mainNav [data-page=estimates]');
  await p.locator('#estimatesBody tr',{hasText:estA.estimateNumber}).locator('[data-action=status]').selectOption('sent');
  await p.locator('#estimatesBody tr',{hasText:estA.estimateNumber}).locator('[data-action=status]').selectOption('accepted');
  first=(await projects()).find(x=>x.id===first.id);
  ok(first.estimateId===estA.id && first.estimateTotal===10000 && first.stage==='prospect' && first.prospectStatus==='quote_accepted','an accepted estimate becomes the main one (main was not accepted); the lead becomes a prospect, quote accepted');
  ok((await p.innerText('#estimatesBody')).includes('📁 TEST Bathroom remodel'),'Saved Estimates shows the project name');
  // A sent estimate that is not the main one still moves its lead forward (status of its project).
  await p.locator('#estimatesBody tr',{hasText:estB.estimateNumber}).locator('[data-action=status]').selectOption('sent');
  ok((await byName('TEST Bathroom remodel')).prospectStatus==='quote_sent','the bathroom project follows its own estimate (quote sent)');

  // Deleting the main estimate: another estimate of the project takes over
  await p.evaluate(id=>deleteEstimate(id),estA.id);
  first=(await projects()).find(x=>x.id===first.id);
  ok(first.estimateId===estC.id && first.estimateTotal===4500,'deleting the main estimate: the other estimate of the project becomes main');

  // ---------- History ----------
  await p.click('#mainNav [data-page=crm]');
  await p.locator('.kcard',{hasText:'TEST Bathroom remodel'}).locator('[data-action=open]').click();
  await p.click('#pmTabProjects');
  const hist=await p.locator(`[data-prj="${bath.id}"] .prj-hist`).innerText();
  ok(hist.includes('Estimate history') && (await p.locator(`[data-prj="${bath.id}"] .prj-hist li`).count())>=2,'each project keeps its own estimate history (created, sent…)');
  const firstHist=await p.evaluate(id=>loadActivity().filter(a=>a.projectId===id).map(a=>a.title).join('|'),first.id);
  ok(firstHist.includes(`Estimate ${estC.estimateNumber} created`) && !firstHist.includes(`Estimate ${estB.estimateNumber} created`),'estimate events go to the right project');

  // ---------- Unsaved changes are not lost when switching projects ----------
  await p.click('#pmTabDetails');
  await p.fill('#pmNotes','TEST note not saved');
  await p.click('#pmTabProjects');
  dialogs.length=0; answer=false;
  await p.locator(`[data-prj="${first.id}"] [data-prj-open]`).click();
  answer=true;
  ok(dialogs.some(d=>d.includes('unsaved changes')) && (await p.textContent('#projectModalTitle')).includes('TEST Bathroom remodel'),'switching to another project with unsaved edits asks first');
  // Name and description are edited in the Project tab
  await p.click('#pmTabDetails');
  await p.fill('#pmProjectName','TEST Bathroom remodel (main)');
  await p.click('#projectForm button[type=submit]');
  ok((await byName('TEST Bathroom remodel (main)')).projectDescription==='Replace tub and tiles','the Project tab saves the project name and keeps the description');

  // ---------- A duplicate lead made earlier for the same customer ----------
  await p.evaluate(()=>{ const l=readStore(STORAGE_KEYS.crm,[]); l.push({id:'crm-dup',clientName:'Multi Client (2nd job)',clientPhone:'(555) 010-2000',address:'9 Other Rd',stage:'job',notes:'old duplicate',createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z'}); localStorage.setItem(STORAGE_KEYS.crm,JSON.stringify(l)); });
  await p.evaluate(id=>openProjectModal(id,'projects'),first.id);
  ok((await p.innerText('.prj-twins')).includes('Multi Client (2nd job)'),'a lead with the same phone is offered as the same customer');
  await p.click('[data-prj-link="crm-dup"]');
  const dup=(await projects()).find(x=>x.id==='crm-dup');
  ok(dup.client_id===first.client_id && dup.stage==='job' && dup.notes==='old duplicate' && dup.clientName==='Multi Client (2nd job)' && (await projects()).length===3,'linking it: it becomes one of the customer\'s projects, keeping its own details (nothing deleted or merged)');
  ok(await p.locator('.prj-card').count()===3 && await p.locator('.prj-twins').count()===0,'the Projects tab now lists 3 projects');
  ok((await p.evaluate(()=>loadClients()[0].clientName))==='TEST Multi Client' && (await p.evaluate(()=>loadProperties().length))===2,'the customer keeps its name; the second address is added to its properties');

  // ---------- Phone ----------
  await p.setViewportSize({width:390,height:844});
  ok(await p.evaluate(()=>{ const box=document.querySelector('#projectModal .modal-box'); return box.scrollWidth<=box.clientWidth+1; }),'phone: the Projects tab fits the screen');
  await p.setViewportSize({width:390,height:2000});
  await p.screenshot({path:path.join(__dirname,'..','output','projects-phone.png')});
  await p.setViewportSize({width:1360,height:1400});
  await p.screenshot({path:path.join(__dirname,'..','output','projects-desktop.png')});

  ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); console.log(`\n${pass} passed, ${fail+1} failed`); process.exit(1); });
