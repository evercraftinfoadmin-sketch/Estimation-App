// Electronic signatures in the CRM: estimate → Send for Signature; job → Start the Project offers the
// Work Authorization; invoice email includes the Certificate of Completion; statuses on the cards;
// signed PDF. The signing and mail services are faked inside the page (no network).
const fs = require('fs');
const { launch, FILE, OUT, TEST_APP_ID, SIGNED_OUT_SDK } = require('../helpers');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
const SIGN='https://sign.test.invalid', MAIL='https://mail.test.invalid';
const CONFIG={ base44AppId:TEST_APP_ID, base44AppBaseUrl:'https://preview--ci-test.base44.invalid', base44ServerUrl:'https://preview--ci-test.base44.invalid', signServiceUrl:SIGN, mailServiceUrl:'' };
const SIG_PNG='data:image/png;base64,'+Buffer.from('\x89PNG\r\n\x1a\nfake','latin1').toString('base64');

(async()=>{
  const b=await launch({config:CONFIG});
  const ctx=await b.newContext({viewport:{width:1400,height:1000},acceptDownloads:true});
  await ctx.addInitScript(SIGNED_OUT_SDK);
  await ctx.route('https://cdn.jsdelivr.net/npm/html2pdf.js@0.14.0/**',r=>r.fulfill({path:require.resolve('html2pdf.js/dist/html2pdf.bundle.min.js'),contentType:'application/javascript'}));
  const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  const dialogs=[]; p.on('dialog',d=>{dialogs.push(d.message()); d.accept();});

  // fake services
  const docs=new Map(); let n=0; const mails=[];
  await p.exposeFunction('__svc',(url,body,auth)=>{
    const b=JSON.parse(body||'{}');
    if(url===MAIL+'/status') return {status:200,body:{connected:true,sender:'evercraft.pro@gmail.com'}};
    if(url===MAIL+'/send'){ mails.push(b); return {status:200,body:{ok:true,from:'evercraft.pro@gmail.com',to:b.to}}; }
    if(auth!=='Bearer tok-ann') return {status:401,body:{error:'Sign in again.'}};
    if(url===SIGN+'/sign/create'){ n++; const id=String(n).padStart(64,'a'); const d={...b,id,status:'pending',createdAt:new Date().toISOString(),docHash:'f'.repeat(64)}; docs.set(id,d); return {status:200,body:{ok:true,id,url:`https://sign.test.invalid/s/token${n}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,createdAt:d.createdAt,docHash:d.docHash}}; }
    if(url===SIGN+'/sign/status') return {status:200,body:{items:b.ids.filter(i=>docs.has(i)).map(i=>{const d=docs.get(i);return {id:i,type:d.type,title:d.title,status:d.status,viewedAt:d.viewedAt||'',signedAt:d.signedAt||'',signerName:d.signerName||''};})}};
    if(url===SIGN+'/sign/get'){ const d=docs.get(b.id); return d?{status:200,body:d}:{status:404,body:{error:'Document not found.'}}; }
    return {status:404,body:{error:'?'}};
  });
  await p.addInitScript(([SIGN,MAIL])=>{ const real=window.fetch; window.fetch=function(url,opts={}){ url=String(url); if(!url.startsWith(SIGN)&&!url.startsWith(MAIL)) return real.apply(this,arguments);
    return window.__svc(url,opts.body||'',(opts.headers||{}).Authorization||'').then(r=>new Response(JSON.stringify(r.body),{status:r.status,headers:{'Content-Type':'application/json'}})); }; },[SIGN,MAIL]);
  await p.addInitScript(()=>{ window.__opened=[]; const orig=HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click=function(){ if(/^(mailto:|https:\/\/mail\.google\.com\/)/.test(this.href)) window.__opened.push(this.href); else orig.call(this); }; });
  await p.goto(FILE);
  await p.waitForFunction(()=>typeof CLOUD!=='undefined' && CLOUD.state!=='syncing');
  const opened=async()=>{ const l=await p.evaluate(()=>window.__opened.splice(0)); return l.map(u=>decodeURIComponent(u)); };

  // Settings: the three texts are there and editable
  await p.click('#mainNav [data-page=settings]');
  ok((await p.inputValue('#setSignWork')).includes('WORK AUTHORIZATION') && (await p.inputValue('#setSignCompletion')).includes('CERTIFICATE OF COMPLETION') && (await p.inputValue('#setSignEstimate')).includes('ACCEPTANCE'),'Settings shows the three signature document texts');
  await p.fill('#setSignWork',(await p.inputValue('#setSignWork'))+'\n\n6. Our custom clause for {{client}}.');
  await p.click('#signTextsCard button[type=submit]');
  ok((await p.evaluate(()=>loadSettings().signTextWork)).includes('Our custom clause'),'an edited text is saved');

  // estimate
  await p.click('#mainNav [data-page=builder]');
  ok(await p.isVisible('#btnSign'),'Estimate Builder has "Send for Signature"');
  await p.fill('#clientName','Ann Lee'); await p.fill('#clientEmail','ann@x.com'); await p.fill('#projectAddress','1 Main St');
  await p.click('[data-action=add-service][data-category=painting]');
  await p.locator('#items-painting select').selectOption({label:'Interior Painting'});
  await p.locator('#items-painting [data-field=quantity]').fill('1000'); await p.locator('#items-painting [data-field=price]').fill('3');
  await p.click('#btnSign'); await p.waitForTimeout(300);
  ok(dialogs.at(-1).includes('Sign in to the shared CRM'),'signed out: asks to sign in first');
  await p.evaluate(()=>{ CLOUD.role='member'; localStorage.setItem(CLOUD_TOKEN_KEY,'tok-ann'); });
  await p.click('#btnSign');
  await p.waitForFunction(()=>window.__opened.length===1,null,{timeout:10000});
  const estNo=await p.evaluate(()=>getEstimateData().estimateNumber);
  let d=[...docs.values()][0]||{};
  ok(dialogs.at(-1).includes('saved first') && d.type==='estimate' && d.clientEmail==='ann@x.com','the estimate is saved first, then a signing request is created');
  ok(d.html.includes('ESTIMATE') && d.html.includes('Interior Painting') && d.html.includes('ACCEPTANCE OF ESTIMATE') && d.html.includes(`Estimate ${estNo}`) && d.html.includes('$3,000.00') && !d.html.includes('{{'),'the signed document is the estimate plus the acceptance text, filled in');
  ok(/\.pv-doc/.test(d.css) && !/\.kcard/.test(d.css),'the print styles go with it (and nothing else)');
  ok(d.html.includes('<img class="pv-logo" src="data:image/png;base64,') && /\.pv-logo/.test(d.css) && d.html.length<600*1024,'the company logo goes with the document (embedded, within the size limit)');
  let o=await opened();
  ok(o.length===1 && o[0].includes('ann@x.com') && o[0].includes('Please sign') && o[0].includes('https://sign.test.invalid/s/token1'),'the client is emailed the signing link (Gmail, while the CRM does not send email itself)');
  let est=await p.evaluate(()=>loadEstimates()[0]);
  ok(est.signatures.length===1 && est.signatures[0].status==='pending' && est.signatures[0].url.endsWith('token1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'),'the request is kept on the estimate');

  // CRM: Start the Project → Work Authorization
  await p.click('#mainNav [data-page=estimates]');
  await p.locator('#estimatesBody tr').first().locator('[data-action=crm]').click();
  await p.waitForTimeout(300); if(await p.isVisible('#projectModal')) await p.click('#projectModal [data-close=projectModal]');
  await p.click('#mainNav [data-page=crm]'); await p.waitForTimeout(200);
  const card=()=>p.locator('.kcard',{hasText:'Ann Lee'});
  ok((await card().locator('.sign-badge').textContent()).includes('Estimate: sent'),'the card shows the estimate is sent for signature (not opened yet)');
  // Sending it for signature made the estimate Sent, so its CRM project starts in Prospects.
  ok(await p.evaluate(()=>loadEstimates()[0].status)==='sent' && await p.evaluate(()=>loadProjects()[0].stage)==='prospect','the estimate sent for signature is Sent, and its CRM project starts in Prospects');
  await card().locator('[data-action=to-job]').click();
  await p.evaluate(()=>{ const pr=loadProjects()[0]; updateProject(pr.id,{scheduledDate:'2026-11-02',assignedTechnician:'Bob'}); renderCrmBoard(); });
  const before=docs.size;
  await card().locator('[data-action=to-started]').click();
  await p.waitForFunction(n=>window.__opened.length===1,before,{timeout:10000});
  d=[...docs.values()].at(-1);
  ok(dialogs.at(-1).includes('Send the Work Authorization to Ann Lee') && d.type==='work_authorization','moving to Start the Project offers the Work Authorization');
  ok(d.html.includes('class="pv-logo"'),'the Work Authorization has the company logo too');
  ok(d.html.includes('WORK AUTHORIZATION') && d.html.includes('1 Main St') && d.html.includes('$3,000.00') && d.html.includes('Nov 2, 2026') && d.html.includes('Our custom clause for Ann Lee') && !d.html.includes('{{'),'Work Authorization: client, address, total, start date and the edited text');
  o=await opened(); ok(o[0].includes('Work Authorization') && o[0].includes('/s/token2'),'the Work Authorization link is emailed');
  ok((await card().locator('.sign-badge').allTextContents()).join('|').includes('Work Auth.: sent'),'the card shows the Work Authorization is sent, not opened yet');

  // the client signs → status refresh → signed PDF
  await p.evaluate(()=>{});
  for(const v of docs.values()) if(v.type==='work_authorization'){ Object.assign(v,{status:'signed',signedAt:new Date().toISOString(),signerName:'Ann Lee',signature:'SIGPNG',ip:'203.0.113.7',userAgent:'Test',consent:'I agree to sign electronically.'}); }
  await p.evaluate(()=>refreshSignatures(true)); await p.waitForTimeout(300);
  ok((await card().locator('.sign-badge').allTextContents()).join('|').includes('Work Auth.: signed ✓') && (await p.innerText('.toast')).includes('Ann Lee signed'),'when the client signs, the card shows it and the team is told');
  ok(await p.evaluate(()=>loadProjects()[0].signatures.find(s=>s.type==='work_authorization').signerName)==='Ann Lee','the signed status is saved on the project (and syncs to everyone)');
  for(const v of docs.values()) if(v.signature==='SIGPNG') v.signature=await p.evaluate(()=>{ const c=document.createElement('canvas'); c.width=200;c.height=60; const x=c.getContext('2d'); x.beginPath(); x.moveTo(10,40); x.lineTo(190,20); x.stroke(); return c.toDataURL('image/png'); });
  const dl=p.waitForEvent('download',{timeout:30000});
  await card().locator('.sign-done').click();
  const f=await dl; const pdf=fs.readFileSync(await f.path());
  ok(f.suggestedFilename().startsWith('Work Authorization') && f.suggestedFilename().endsWith('- signed.pdf') && pdf.slice(0,5).toString()==='%PDF-','clicking "signed ✓" downloads the signed PDF ('+f.suggestedFilename()+')');
  ok(await p.evaluate(()=>document.getElementById('printView').innerHTML.includes('ELECTRONIC SIGNATURE') && document.getElementById('printView').innerHTML.includes('203.0.113.7')),'the signed PDF has the signature and the audit trail');
  fs.writeFileSync(OUT+'/signed-work-authorization.pdf',pdf);
  await card().screenshot({path:OUT+'/sign-card.png'});

  // Signatures page: the buttons on the right
  await p.click('#mainNav [data-page=signatures]');
  const doneRow=p.locator('#signBody tr',{hasText:'signed ✓'}).first(), waitRow=p.locator('#signBody tr',{hasText:'not opened yet'}).first();
  const dlPage=p.waitForEvent('download',{timeout:30000});
  await doneRow.getByText('Download signed PDF').click();
  ok((await dlPage).suggestedFilename().endsWith('- signed.pdf') && await doneRow.getByText('Download signed PDF').isEnabled(),'Signatures page: Download signed PDF');
  await p.evaluate(()=>{ window.__copied=''; copyText=async t=>{ window.__copied=t; return true; }; });
  await waitRow.getByText('Copy link').click(); await p.waitForTimeout(150);
  const link=await waitRow.getByText('Open signing page').getAttribute('href');
  ok(link.includes('/s/token') && await p.evaluate(()=>window.__copied)===link && (await p.innerText('.toast')).includes('link copied'),'Signatures page: Copy link copies the signing link; Open signing page opens the same link');
  ok(await doneRow.getByText('View online').getAttribute('target')==='_blank','Signatures page: View online opens in a new tab');
  await p.click('#mainNav [data-page=crm]');

  // invoice email with the Certificate of Completion (CRM sends email itself)
  await p.evaluate(()=>{ window.EVERCRAFT_CONFIG.mailServiceUrl='https://mail.test.invalid'; });
  await card().locator('[data-action=to-completed]').click(); await p.waitForTimeout(200);
  // An invoice is made from a signed / accepted estimate (the client agreed in person here).
  await p.evaluate(()=>setEstimateStatus(loadEstimates()[0].id,'accepted'));
  await card().locator('[data-action=invoice]').click();
  await p.click('#invoiceModal [data-inv=email]');
  await p.waitForFunction(()=>document.getElementById('sendMailModal').classList.contains('open'));
  ok(await p.isVisible('#smSignRow') && await p.isChecked('#smSign') && (await p.textContent('#smSignLabel')).includes('Certificate of Completion'),'the invoice Send window offers the Certificate of Completion');
  await p.click('#smSend');
  await p.waitForFunction(()=>!document.getElementById('sendMailModal').classList.contains('open'),null,{timeout:20000});
  d=[...docs.values()].at(-1); const invNo=await p.evaluate(()=>loadInvoices()[0].invoiceNumber);
  ok(d.type==='completion' && d.html.includes('CERTIFICATE OF COMPLETION') && d.html.includes(invNo) && d.html.includes('$3,000.00') && !d.html.includes('{{'),'Certificate of Completion: invoice number and balance filled in');
  ok(mails.length===1 && mails[0].text.includes('BALANCE DUE') && mails[0].text.includes('Certificate of Completion') && mails[0].text.includes('/s/token3'),'the invoice email carries the completion signing link');
  ok((await card().locator('.sign-badge').allTextContents()).join('|').includes('Completion: sent'),'the card shows the completion certificate is sent');

  // the estimate gets signed too → Saved Estimates, Builder and the Signatures page show it
  for(const v of docs.values()) if(v.type==='estimate'){ Object.assign(v,{status:'signed',signedAt:new Date().toISOString(),signerName:'Ann Lee',signature:[...docs.values()].find(x=>x.type==='work_authorization').signature,ip:'198.51.100.2',userAgent:'Test',consent:'I agree.'}); }
  await p.evaluate(()=>refreshSignatures(true)); await p.waitForTimeout(300);
  if(await p.isVisible('#invoiceModal')) await p.click('#invoiceModal [data-close=invoiceModal]');
  await p.click('#mainNav [data-page=estimates]');
  const estRow=p.locator('#estimatesBody tr').first();
  ok((await estRow.locator('.doc-state').textContent()).includes('Signed ✓') && (await estRow.locator('.doc-signer').textContent()).includes('Ann Lee'),'Saved Estimates: the row shows the estimate is Signed, by whom and when');
  ok((await estRow.getByText('View signed').getAttribute('href')).includes('/s/token1') && await estRow.getByText('View signed').getAttribute('target')==='_blank','Saved Estimates: "View signed" opens the signed document');
  let dl2=p.waitForEvent('download',{timeout:30000});
  await estRow.locator('.doc-actions [data-action=sign-doc]').click();
  ok((await dl2).suggestedFilename().endsWith('- signed.pdf'),'Saved Estimates: clicking it downloads the signed PDF');
  await p.locator('#estimatesBody tr').first().locator('[data-action=open]').click();
  ok((await p.textContent('#builderMeta')).includes('Signature: signed ✓'),'Estimate Builder shows the signature status of the open estimate');
  await p.click('#mainNav [data-page=signatures]');
  const srows=await p.locator('#signBody tr').allTextContents();
  ok(srows.length===3 && srows.some(t=>t.includes('Estimate') && t.includes('signed ✓')) && srows.some(t=>t.includes('Work Authorization') && t.includes('signed ✓')) && srows.some(t=>t.includes('Certificate of Completion') && t.includes('sent')),'Signatures page lists all three documents with their status');
  ok((await p.textContent('#signSummary')).includes('2 signed · 1 waiting'),'Signatures page summary: 2 signed, 1 waiting');
  await p.selectOption('#signFilter','pending');
  ok(await p.locator('#signBody tr').count()===1,'filter: waiting for the client');
  await p.selectOption('#signFilter','all');
  dl2=p.waitForEvent('download',{timeout:30000});
  await p.locator('#signBody tr',{hasText:'Work Authorization'}).locator('text=Download signed PDF').click();
  ok((await dl2).suggestedFilename().startsWith('Work Authorization'),'Signatures page: Download signed PDF');
  await p.screenshot({path:OUT+'/signatures-page.png'});

  // A single estimate: the client opens it (Viewed), then signs it → Signed and Accepted everywhere
  const SIG2='b'.repeat(64), URL2='https://sign.test.invalid/s/tokenBxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
  const prj2=await p.evaluate(([SIG2,URL2])=>{
    const now=new Date().toISOString();
    const e=normalizeEstimate({id:'est-sig2',estimateNumber:'EST-2026-9001',date:'2026-12-01',clientName:'Bo Chen',clientEmail:'bo@x.com',address:'9 Oak St',
      status:'sent',sentAt:now,customerTotal:500,items:[],crmProjectId:'crm-sig2',createdAt:now,updatedAt:now,
      signatures:[{id:SIG2,type:'estimate',title:'Estimate EST-2026-9001 - 9 Oak St',status:'pending',url:URL2,sentTo:'bo@x.com',createdAt:now}]});
    saveEstimates([...loadEstimates(),e]);
    const pr=newProjectRecord({id:'crm-sig2',clientName:'Bo Chen',clientEmail:'bo@x.com',address:'9 Oak St',estimateId:'est-sig2',estimateNumber:'EST-2026-9001',stage:'prospect',prospectStatus:'quote_sent'});
    saveProjects([...loadProjects(),pr]);
    return pr.id;
  },[SIG2,URL2]);
  docs.set(SIG2,{type:'estimate',title:'Estimate EST-2026-9001 - 9 Oak St',status:'pending',viewedAt:'2026-12-28T17:00:00.000Z'});
  await p.evaluate(()=>refreshSignatures(true)); await p.waitForTimeout(200);
  await p.click('#mainNav [data-page=estimates]');
  let row2=p.locator('#estimatesBody tr',{hasText:'EST-2026-9001'});
  ok((await row2.locator('.doc-state').textContent()).includes('Viewed') && (await row2.textContent()).includes('opened'),'the client opened the estimate: the row shows Viewed and when');
  let docsHtml=await p.evaluate(id=>projectDocumentsHtml(getProject(id)),prj2);
  ok(docsHtml.includes('Estimate EST-2026-9001') && docsHtml.includes('Viewed') && docsHtml.includes('Contract (Work Authorization)') && docsHtml.includes('Not sent'),'project profile: each document with its own status (estimate Viewed, contract not sent)');
  ok(await p.evaluate(id=>getProject(id).prospectStatus,prj2)==='quote_sent' && await p.evaluate(()=>getEstimate('est-sig2').status)==='sent','viewing alone changes no status');
  Object.assign(docs.get(SIG2),{status:'signed',signedAt:'2026-12-28T17:05:00.000Z',signerName:'Bo Chen'});
  await p.evaluate(()=>refreshSignatures(true)); await p.waitForTimeout(300);
  ok(await p.evaluate(()=>getEstimate('est-sig2').status)==='accepted','a single estimate the client signed becomes Accepted by itself');
  ok(await p.evaluate(id=>getProject(id).prospectStatus,prj2)==='quote_accepted','its CRM project follows: Quote accepted');
  row2=p.locator('#estimatesBody tr',{hasText:'EST-2026-9001'});
  ok((await row2.locator('.doc-state').textContent()).includes('Signed') && (await row2.locator('.doc-signer').textContent()).includes('Bo Chen') && await row2.locator('select[data-action=status]').inputValue()==='accepted','Saved Estimates (without reopening the page): Signed by Bo Chen, status Accepted');
  docsHtml=await p.evaluate(id=>projectDocumentsHtml(getProject(id)),prj2);
  ok(docsHtml.includes('Signed ✓') && docsHtml.includes('Bo Chen') && docsHtml.includes(URL2),'project profile: signed, by whom, when, with a link to the signed document');
  ok((await p.innerText('.toast')).includes('Bo Chen signed'),'the team is told when a client signs');
  const hist=await p.evaluate(id=>loadActivity().filter(a=>a.projectId===id).map(a=>a.kind),prj2);
  ok(hist.includes('viewed') && hist.includes('signed'),'the lead history records "opened by the client" and "signed by the client"');
  // A status chosen by hand after signing stays (the change happens once, when the signature arrives)
  await p.evaluate(()=>setEstimateStatus('est-sig2','completed'));
  await p.evaluate(()=>refreshSignatures(true)); await p.waitForTimeout(150);
  ok(await p.evaluate(()=>getEstimate('est-sig2').status)==='completed','a status set by hand later is not overwritten');

  // Repair of old data: estimates signed before this change, still Sent, become Accepted once
  const fixed=await p.evaluate(()=>{
    const now=new Date().toISOString();
    const sig=(id,st)=>({id:id.repeat(64),type:'estimate',title:'x',status:st,url:'https://sign.test.invalid/s/x',createdAt:now,signedAt:st==='signed'?now:'',signerName:st==='signed'?'Old Client':''});
    saveEstimates([...loadEstimates(),
      normalizeEstimate({id:'est-old1',estimateNumber:'EST-2026-9002',status:'sent',items:[],signatures:[sig('c','pending'),sig('d','signed')],createdAt:now,updatedAt:now}),
      normalizeEstimate({id:'est-old2',estimateNumber:'EST-2026-9003',status:'rejected',items:[],signatures:[sig('e','signed')],createdAt:now,updatedAt:now}),
      normalizeEstimate({id:'est-old3',estimateNumber:'EST-2026-9004',status:'sent',items:[],signatures:[sig('f','pending')],createdAt:now,updatedAt:now})]);
    localStorage.removeItem(SIGNED_BACKFILL_KEY);
    return [backfillSignedEstimates(),backfillSignedEstimates(),getEstimate('est-old1').status,getEstimate('est-old2').status,getEstimate('est-old3').status];
  });
  ok(fixed[0]===1 && fixed[1]===0 && fixed[2]==='accepted' && fixed[3]==='rejected' && fixed[4]==='sent','one-time repair: a signed estimate still Sent becomes Accepted; Rejected by hand and unsigned ones stay; runs once '+JSON.stringify(fixed));

  // a card button sends it again; the estimate badge still waits
  ok(await card().locator('[data-action=sign-completion]').count()===1,'Project Completed cards have a "Completion Certificate" button');
  ok(errs.length===0,'no console errors '+JSON.stringify(errs));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
