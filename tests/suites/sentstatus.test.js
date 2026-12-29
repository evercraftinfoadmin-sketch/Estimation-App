// An estimate becomes "Sent" when it is sent: by email from the CRM, handed to Gmail, or sent for
// signature (markEstimateSent). A failed send leaves it Draft; Accepted (signed) and other later
// statuses are never changed; the status shows at once and after a reload; the dropdown still works;
// the one-time repair sets old sent-but-Draft estimates to Sent. Services are faked in the page.
const { launch, FILE, TEST_APP_ID, SIGNED_OUT_SDK } = require('../helpers');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
const SIGN='https://sign.test.invalid', MAIL='https://mail.test.invalid';
const CONFIG={ base44AppId:TEST_APP_ID, base44AppBaseUrl:'https://preview--ci-test.base44.invalid', base44ServerUrl:'https://preview--ci-test.base44.invalid', signServiceUrl:SIGN, mailServiceUrl:MAIL };

(async()=>{
  const b=await launch({config:CONFIG});
  const ctx=await b.newContext({viewport:{width:1400,height:1000}});
  await ctx.addInitScript(SIGNED_OUT_SDK);
  await ctx.route('https://cdn.jsdelivr.net/npm/html2pdf.js@0.14.0/**',r=>r.fulfill({path:require.resolve('html2pdf.js/dist/html2pdf.bundle.min.js'),contentType:'application/javascript'}));
  const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  p.on('dialog',d=>d.accept());

  // fake mail + signing services
  const svc={mailFails:false, mails:[], docs:0};
  await p.exposeFunction('__svc',(url,body)=>{
    const q=JSON.parse(body||'{}');
    if(url===MAIL+'/status') return {status:200,body:{connected:true,sender:'evercraft.pro@gmail.com'}};
    if(url===MAIL+'/send'){
      if(svc.mailFails) return {status:500,body:{error:'Gmail refused the message.'}};
      svc.mails.push(q); return {status:200,body:{ok:true,from:'evercraft.pro@gmail.com',to:q.to}};
    }
    if(url===SIGN+'/sign/create'){ svc.docs++; const id=String(svc.docs).padStart(64,'b'); return {status:200,body:{ok:true,id,url:`https://sign.test.invalid/s/tok${svc.docs}`,createdAt:new Date().toISOString()}}; }
    if(url===SIGN+'/sign/status') return {status:200,body:{items:[]}};
    return {status:404,body:{error:'?'}};
  });
  await p.addInitScript(([SIGN,MAIL])=>{ const real=window.fetch; window.fetch=function(url,opts={}){ url=String(url); if(!url.startsWith(SIGN)&&!url.startsWith(MAIL)) return real.apply(this,arguments);
    return window.__svc(url,opts.body||'').then(r=>new Response(JSON.stringify(r.body),{status:r.status,headers:{'Content-Type':'application/json'}})); }; },[SIGN,MAIL]);
  await p.addInitScript(()=>{ window.__opened=[]; const orig=HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click=function(){ if(/^(mailto:|https:\/\/mail\.google\.com\/)/.test(this.href)) window.__opened.push(this.href); else orig.call(this); }; });
  await p.goto(FILE);
  await p.waitForFunction(()=>typeof CLOUD!=='undefined' && CLOUD.state!=='syncing');
  await p.evaluate(()=>{ CLOUD.role='member'; localStorage.setItem(CLOUD_TOKEN_KEY,'tok-ann'); });

  const makeEstimate=async(name)=>{
    await p.click('#mainNav [data-page=builder]');
    await p.evaluate(()=>newEstimate());
    await p.fill('#clientName',name); await p.fill('#clientEmail','client@x.com'); await p.fill('#projectAddress','1 Main St');
    await p.click('[data-action=add-service][data-category=painting]');
    await p.locator('#items-painting select').selectOption({label:'Interior Painting'});
    await p.locator('#items-painting [data-field=quantity]').fill('100'); await p.locator('#items-painting [data-field=price]').fill('3');
    await p.click('#btnSaveEstimate');
    return p.evaluate(()=>BUILDER.id);
  };
  const status=id=>p.evaluate(id=>getEstimate(id).status,id);
  const rowSelect=async id=>{ await p.click('#mainNav [data-page=estimates]'); return p.locator(`#estimatesBody tr[data-id="${id}"] [data-action=status]`); };
  const sendEmail=async()=>{
    await p.click('#mainNav [data-page=builder]');
    await p.click('#btnEmail');
    await p.waitForFunction(()=>$('smFrom').textContent.includes('evercraft.pro@gmail.com'));
    await p.click('#smSend');
  };
  const sentLogs=id=>p.evaluate(id=>{ const e=getEstimate(id); return loadActivity().filter(a=>a.title===`${estimateDocLabel(e)} sent to the client`).length; },id);

  // 1. a new estimate is Draft
  const a=await makeEstimate('Ann Lee');
  ok(await status(a)==='draft' && (await p.textContent('#builderBadge'))==='Draft','a new estimate is Draft');
  ok(await (await rowSelect(a)).inputValue()==='draft','the Saved Estimates dropdown shows Draft');
  // a CRM project, so the lead's history can be checked
  await p.evaluate(id=>createOrOpenCrmFromEstimate(id),a); await p.waitForTimeout(200);
  if(await p.isVisible('#projectModal')) await p.click('#projectModal [data-close=projectModal]');
  await p.evaluate(id=>openEstimate(id),a);

  // 2. a failed email leaves it Draft
  svc.mailFails=true;
  await sendEmail();
  await p.waitForFunction(()=>$('smStatus').textContent.includes('Gmail refused'),null,{timeout:30000});
  ok(await status(a)==='draft' && (await p.textContent('#builderBadge'))==='Draft','when the email fails, the estimate stays Draft');
  await p.click('[data-close=sendMailModal]');
  svc.mailFails=false;

  // 3. a successful email makes it Sent at once (no reload)
  const before=await p.evaluate(id=>getEstimate(id).updatedAt,a);
  await sendEmail();
  await p.waitForFunction(()=>!document.getElementById('sendMailModal').classList.contains('open'),null,{timeout:30000});
  const e1=await p.evaluate(id=>getEstimate(id),a);
  ok(e1.status==='sent' && e1.sentVia==='email' && !!e1.sentAt && e1.updatedAt>=before,'after the email is sent the estimate is Sent (how and when are saved, Updated is set)');
  ok((await p.textContent('#builderBadge'))==='Sent','the builder shows Sent right away');
  ok(await (await rowSelect(a)).inputValue()==='sent','the Saved Estimates dropdown shows Sent without a reload');
  ok(await sentLogs(a)===1,'the lead\'s history says the estimate was sent to the client ("Sent via email")');
  ok(await p.evaluate(id=>{ const e=getEstimate(id); return loadActivity().find(x=>x.title===`${estimateDocLabel(e)} sent to the client`).details.startsWith('Sent via email'); },a),'the history entry says how it was sent');

  // 4. sending twice: no error, no second log, status and send date unchanged
  await p.evaluate(id=>openEstimate(id),a);
  await sendEmail();
  await p.waitForFunction(()=>!document.getElementById('sendMailModal').classList.contains('open'),null,{timeout:30000});
  const e2=await p.evaluate(id=>getEstimate(id),a);
  ok(e2.status==='sent' && e2.sentAt===e1.sentAt && await sentLogs(a)===1,'sending again changes nothing and adds no second "sent" entry');
  ok(await p.evaluate(id=>markEstimateSent(id,'email'),a)===false,'markEstimateSent on a Sent estimate is a no-op');

  // 5. a signature request on a Draft estimate makes it Sent
  const s=await makeEstimate('Sam Ray');
  ok(await status(s)==='draft','second estimate starts as Draft');
  await p.click('#btnSign');
  await p.waitForFunction(id=>getEstimate(id).signatures.length===1,s,{timeout:10000});
  const es=await p.evaluate(id=>getEstimate(id),s);
  ok(es.status==='sent' && es.sentVia==='signature request','after the signature request is sent the estimate is Sent');
  if(await p.isVisible('#sendMailModal')) await p.click('[data-close=sendMailModal]');
  ok(await (await rowSelect(s)).inputValue()==='sent' && (await p.locator(`#estimatesBody tr[data-id="${s}"]`).innerText()).includes('not opened yet'),'the list shows Sent together with the signing request (sent, not opened yet)');

  // 6. re-sending a signed (Accepted) estimate keeps its status
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),s);
  await p.evaluate(id=>openEstimate(id),s);
  await sendEmail();
  await p.waitForFunction(()=>!document.getElementById('sendMailModal').classList.contains('open'),null,{timeout:30000});
  ok(await status(s)==='accepted','re-sending a signed (Accepted) estimate by email keeps it Accepted');
  await p.evaluate(id=>openEstimate(id),s);
  await p.click('#btnSign');
  await p.waitForFunction(id=>getEstimate(id).signatures.length===2,s,{timeout:10000});
  if(await p.isVisible('#sendMailModal')) await p.click('[data-close=sendMailModal]');
  ok(await status(s)==='accepted','sending it for signature again keeps it Accepted');
  ok(await p.evaluate(id=>['rejected','completed'].every(st=>{ setEstimateStatus(id,st); markEstimateSent(id,'email'); return getEstimate(id).status===st; }),s),'Rejected and Completed are never overwritten either');
  await p.evaluate(id=>setEstimateStatus(id,'accepted'),s);

  // 7. Gmail fallback ("Open in Gmail instead"): handed to Gmail counts as sent
  const g=await makeEstimate('Gia Fox');
  await p.click('#btnEmail');
  await p.waitForFunction(()=>$('smFrom').textContent.includes('evercraft'));
  await p.click('#smGmail');
  await p.waitForTimeout(300);
  ok(await status(g)==='sent' && await p.evaluate(id=>getEstimate(id).sentVia,g)==='Gmail','"Open in Gmail instead" marks a Draft estimate Sent (via Gmail)');

  // 8. the manual dropdown still works
  const sel=await rowSelect(g);
  await sel.selectOption('draft');
  ok(await status(g)==='draft' && await (await rowSelect(g)).inputValue()==='draft','the status dropdown still changes the status by hand (Sent → Draft)');
  await (await rowSelect(g)).selectOption('sent');
  ok(await status(g)==='sent','and back to Sent');

  // 9. the status persists after a reload
  await p.waitForTimeout(500); // let the browser store the changes before reloading
  await p.reload();
  await p.waitForFunction(()=>typeof CLOUD!=='undefined' && CLOUD.state!=='syncing');
  ok(await status(a)==='sent' && await status(s)==='accepted' && await status(g)==='sent','after a reload the saved statuses are kept');
  ok(await (await rowSelect(a)).inputValue()==='sent' && await (await rowSelect(s)).inputValue()==='accepted','after a reload the dropdowns read the saved status');
  ok(!errs.length,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  await ctx.close();

  // 10. one-time repair of estimates already sent but still Draft (browser-only data)
  const lb=await launch({config:{base44AppId:''}});
  const lp=await lb.newPage();
  const lerrs=[]; lp.on('pageerror',e=>lerrs.push(e.message));
  const sig=(n,st='pending')=>({id:String(n).padStart(64,'c'),type:'estimate',title:'x',status:st,url:'https://sign.test.invalid/s/x',sentTo:'c@x.com',createdAt:'2026-11-20T10:00:00.000Z'});
  const est=(id,num,extra={})=>({id,estimateNumber:num,date:'2026-11-20',clientName:'C '+num,items:[],customerTotal:100,status:'draft',signatures:[],createdAt:'2026-11-20T09:00:00.000Z',updatedAt:'2026-11-20T09:00:00.000Z',...extra});
  const seed=[est('e45','EST-2026-1345',{signatures:[sig(1)]}), est('e43','EST-2026-1343',{signatures:[sig(2)]}),
    est('e40','EST-2026-1340'), est('e34','EST-2026-134'), est('e41','EST-2026-1341',{signatures:[sig(3,'signed')],status:'accepted'}),
    est('e39','EST-2026-1339',{signatures:[sig(4)],status:'rejected'})];
  const acts=[{id:'act1',projectId:'p1',kind:'email',title:'Estimate EST-2026-1340 emailed to the client',details:'To c@x.com',at:'2026-11-21T10:00:00.000Z'}];
  // Old data, written once (the repair has not run on it yet), then the app is opened again.
  await lp.goto(FILE);
  await lp.waitForLoadState('load');
  await lp.evaluate(([seed,acts])=>{ localStorage.setItem('constructionEstimatorSavedEstimates',JSON.stringify(seed)); localStorage.setItem('evercraftActivity',JSON.stringify(acts)); localStorage.removeItem(SENT_BACKFILL_KEY); },[seed,acts]);
  await lp.waitForTimeout(500); // let the browser store it before reloading
  await lp.reload();
  await lp.waitForLoadState('load');
  const st=await lp.evaluate(()=>Object.fromEntries(loadEstimates().map(e=>[e.estimateNumber,e.status])));
  ok(st['EST-2026-1345']==='sent' && st['EST-2026-1343']==='sent','repair: EST-2026-1345 and EST-2026-1343 (Draft with a signature request) become Sent');
  ok(st['EST-2026-1340']==='sent','repair: a Draft estimate the history records as emailed becomes Sent');
  ok(st['EST-2026-134']==='draft','repair: a Draft estimate never sent stays Draft (EST-2026-134 is not mistaken for EST-2026-1340)');
  ok(st['EST-2026-1341']==='accepted' && st['EST-2026-1339']==='rejected','repair: Accepted and Rejected estimates are left alone');
  ok(await lp.evaluate(()=>{ const e=getEstimate('e45'); return e.sentVia==='signature request' && e.sentAt==='2026-11-20T10:00:00.000Z'; }),'repair: the send date and how it was sent come from the signature request');
  await lp.click('#mainNav [data-page=estimates]');
  ok(await lp.locator('#estimatesBody tr[data-id="e45"] [data-action=status]').inputValue()==='sent','repair: the list shows Sent');
  // it runs once: a later manual change back to Draft is respected
  await lp.evaluate(()=>setEstimateStatus('e45','draft'));
  await lp.waitForTimeout(500); // let the browser store the change before reloading
  await lp.reload();
  await lp.waitForLoadState('load');
  const again=await lp.evaluate(()=>[getEstimate('e45').status,backfillSentEstimates()]);
  ok(again[0]==='draft' && again[1]===0,'repair runs only once (a later manual change to Draft stays) '+again);
  ok(!lerrs.length,'no page errors in the repair'+(lerrs.length?': '+lerrs.join(' | '):''));
  await lb.close();

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); console.log(`\n${pass} passed, ${fail+1} failed`); process.exit(1); });
