"use strict";

/* Electronic signatures through the CRM signing service (worker/src/sign.js):
   - Estimate: "Send for Signature" in the Estimate Builder (the estimate + an acceptance text).
   - Work Authorization: offered when a job moves to "Start the Project" (and a card button).
   - Certificate of Completion: included with the invoice email (and a card button).
   The client gets a link, reads the document, draws a signature and signs. The CRM keeps each
   request in the estimate's / project's "signatures" list, checks its status and downloads the
   signed PDF (document + signature + audit trail). Off while config signServiceUrl is empty. */

const SIGN_TYPES = {
  estimate:{label:"Estimate", short:"Estimate"},
  work_authorization:{label:"Work Authorization", short:"Work Auth."},
  completion:{label:"Certificate of Completion", short:"Completion"}
};
const SIGN_REFRESH_MS = 60000;
// The regular check asks only for documents signed lately (one storage read in the service). A full
// check reads every waiting document: twice a day per browser, and with "Check now".
const SIGN_FULL_MS = 12*3600000;
const SIGN_FULL_KEY = storageKey("evercraftSignFullCheck");
let SIGN_LAST_REFRESH = 0;
let SIGN_REFRESHING = false;
let SIGN_ERROR = ""; // why the last check failed

function signServiceUrl(){
  return String((window.EVERCRAFT_CONFIG || {}).signServiceUrl || "").trim().replace(/\/+$/,"");
}

function canSign(){
  return !!(signServiceUrl() && cloudConfig().appId && CLOUD.role && cloudSignInToken());
}

function normalizeSignatures(list){
  if(!Array.isArray(list)) return [];
  return list.filter(s=>s && /^[0-9a-f]{64}$/.test(String(s.id)) && SIGN_TYPES[s.type]).slice(-20).map(s=>({
    id:String(s.id), type:s.type, title:String(s.title ?? ""),
    status:["pending","signed","cancelled"].includes(s.status) ? s.status : "pending",
    url:String(s.url ?? ""), sentTo:String(s.sentTo ?? ""),
    createdAt:String(s.createdAt ?? ""), viewedAt:String(s.viewedAt ?? ""), signedAt:String(s.signedAt ?? ""), signerName:String(s.signerName ?? ""),
    ...(s.chosenOption ? {chosenOption:String(s.chosenOption)} : {})
  }));
}

// The newest request of a type (signed ones win over later withdrawn ones).
function latestSignature(list, type){
  const of=(list || []).filter(s=>s.type===type && s.status!=="cancelled");
  return of.find(s=>s.status==="signed") || of[of.length-1] || null;
}

/* ---------- Documents ---------- */

function signValues({estimate, project, invoice}){
  const e=estimate || {}, p=project || {}, inv=invoice || {};
  const totals=invoice ? computeInvoice(invoice) : null;
  return {
    client:inv.clientName || e.clientName || p.clientName || "",
    address:inv.address || e.address || p.address || "",
    company:companyName(),
    license:SETTINGS.licenseNumber || "",
    phone:SETTINGS.companyPhone || "",
    email:SETTINGS.companyEmail || "",
    estimateNumber:e.estimateNumber || p.estimateNumber || inv.estimateNumber || "",
    estimateDate:e.date ? formatDate(e.date) : "",
    total:e.customerTotal!==undefined ? money(e.customerTotal) : (p.estimateTotal ? money(p.estimateTotal) : ""),
    startDate:p.scheduledDate ? formatDate(p.scheduledDate) : "as scheduled",
    invoiceNumber:inv.invoiceNumber || "",
    balance:totals ? money(totals.balance) : "",
    date:formatDate(localISODate())
  };
}

function fillSignText(text, values){
  return String(text || "").replace(/\{\{(\w+)\}\}/g,(m,k)=>k in values ? (values[k] || "—") : m);
}

// Plain text → document HTML: blank lines separate paragraphs; an all-capitals first line is the heading.
function signTextHtml(text){
  return String(text).trim().split(/\n\s*\n/).map((para,i)=>{
    const t=para.trim();
    if(i===0 && t===t.toUpperCase() && /[A-Z]/.test(t) && !t.includes("\n")) return `<h3>${escapeHtml(t)}</h3>`;
    return `<p>${escapeHtml(t).replace(/\n/g,"<br>")}</p>`;
  }).join("");
}

function signDocHtml(docTitle, values, metaRows, text){
  const contact=companyContactParts().map(escapeHtml).join(" · ");
  return `<div class="pv pv-signdoc">
    <header class="pv-header">
      ${docBrandHtml(contact)}
      <div class="pv-title"><div class="pv-doc">${escapeHtml(docTitle.toUpperCase())}</div>
        <table class="pv-meta">${metaRows.filter(r=>r[1]).map(([k,v])=>`<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join("")}</table></div>
    </header>
    <div class="pv-parties">
      <div><h4>Client</h4><div><b>${escapeHtml(values.client || "—")}</b></div></div>
      <div><h4>Project Address</h4><div>${escapeHtml(values.address || "—")}</div></div>
    </div>
    <section class="pv-sign-text">${signTextHtml(fillSignText(text,values))}</section>
  </div>`;
}

function estimateSignHtml(d, est){
  renderPrintView(d);
  // A change order: the client approves the change and the new contract total.
  if(d.changeOrderOf) return $("printView").innerHTML+`<section class="pv pv-sign-text">${signTextHtml(fillSignText(CHANGE_ORDER_SIGN_TEXT,changeOrderSignValues(d)))}</section>`;
  const v=signValues({estimate:{...est, customerTotal:d.grandTotal, date:d.date, estimateNumber:d.estimateNumber, address:d.address, clientName:d.clientName}});
  return $("printView").innerHTML+`<section class="pv pv-sign-text">${signTextHtml(fillSignText(SETTINGS.signTextEstimate,v))}</section>`;
}

function workAuthorizationHtml(p){
  const est=getEstimate(p.estimateId);
  const v=signValues({estimate:est, project:p});
  return signDocHtml("Work Authorization",v,[["Estimate #",v.estimateNumber],["Total",v.total],["Start",p.scheduledDate?formatDate(p.scheduledDate):""],["Date",v.date]],SETTINGS.signTextWork);
}

function completionHtml(p, inv){
  const est=getEstimate((inv && inv.estimateId) || (p && p.estimateId));
  const v=signValues({estimate:est, project:p, invoice:inv});
  return signDocHtml("Certificate of Completion",v,[["Invoice #",v.invoiceNumber],["Estimate #",v.estimateNumber],["Balance due",v.balance],["Date",v.date]],SETTINGS.signTextCompletion);
}

// The document-layout styles the signing page needs (js/docstyles.js).
function signDocCss(){ return DOC_CSS; }

/* ---------- Service calls ---------- */

async function signCall(path, payload){
  try{
    const r=await fetch(signServiceUrl()+path,{method:"POST",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+cloudSignInToken()},
      body:JSON.stringify({appId:cloudConfig().appId,...payload})});
    const res=await r.json().catch(()=>({}));
    return r.ok ? res : {error:res.error || `The signing service answered ${r.status}.`};
  }catch(e){
    return {error:"The signing service could not be reached. Check the internet connection."};
  }
}

// Creates a signing request and records it on the estimate or project. {url, entry} or {error}.
async function createSignRequest({type, title, html, clientName, clientEmail, ref, estimateId, projectId, group, option}){
  const res=await signCall("/sign/create",{type,title,html,css:signDocCss(),clientName,clientEmail,company:companyName(),ref,group,option});
  if(res.error) return res;
  const entry={id:res.id,type,title,status:"pending",url:res.url,sentTo:clientEmail||"",createdAt:res.createdAt,viewedAt:"",signedAt:"",signerName:""};
  if(estimateId){
    const e=getEstimate(estimateId);
    if(e && updateEstimate(estimateId,{signatures:[...e.signatures,entry],updatedAt:nowISO()})) markEstimateSent(estimateId,"signature request");
  }
  if(projectId){ const p=getProject(projectId); if(p) updateProject(projectId,{signatures:[...p.signatures,entry]}); }
  return {url:res.url, entry};
}

function signEmailText(name, docLabel, url){
  return `Hello ${name || "there"},\n\nPlease review and sign the ${docLabel} from ${companyName()} here:\n${url}\n\n`+
    `Open the link, check the details, draw your signature and press "Sign document". It takes about a minute, on a phone or a computer. `+
    `You will receive a copy of the signed document.\n\nBest regards,\n${[SETTINGS.companyName,...companyContactParts()].join("\n")}`;
}

function signLinkLine(docLabel, url){
  return `\n\nPlease also review and sign the ${docLabel}:\n${url}\n`;
}

// Emails a signing link: Send window when the CRM sends email itself, otherwise Gmail / the mail app.
function sendSignLink({to, subject, text, title, pdfName, render, activity}){
  const viaGmail=(t=to,s=subject)=>{ openMailto(t,s,text); downloadPdfsForGmail([{filename:pdfName,render}]); };
  if(canSendFromCrm()){
    openSendMail({title, to, subject, text, filename:pdfName, render, activity, fallback:({to:t,subject:s})=>viaGmail(t,s)});
  }else{
    viaGmail();
  }
}

/* ---------- The three flows ---------- */

function signNotReadyMessage(){
  if(!signServiceUrl()) return "Electronic signatures are not switched on yet.";
  return "Sign in to the shared CRM (☁ button) to send documents for signature.";
}

// Several options sent together: one signing link per option. Each option is signed on its own:
// the client may sign one, several or all of them, and signing one never closes the others.
async function sendOptionsForSignature(ds){
  if(!confirmResign(ds)) return;
  showToast(`Preparing ${ds.length} options for signature…`);
  const links=[];
  for(const d of ds){
    const title=`Estimate ${d.estimateNumber} - ${d.optionLabel}${d.address?` - ${d.address}`:""}`;
    const res=await createSignRequest({type:"estimate",title,html:estimateSignHtml(d,d),clientName:d.clientName,clientEmail:d.clientEmail,
      ref:{estimateId:d.id,estimateNumber:d.estimateNumber,projectId:d.crmProjectId||"",option:d.optionLabel},estimateId:d.id,
      group:d.optionGroup,option:d.optionLabel});
    if(res.error){ alert(res.error); return; }
    links.push({d,url:res.url});
  }
  ds.forEach(d=>issueEstimateNumber(d.estimateNumber));
  const first=ds[0];
  const text=[`Hello ${first.clientName || "there"},`,"",
    `Thank you for asking ${companyName()} to quote your project${first.address ? ` at ${first.address}` : ""}. We prepared ${ds.length} options for you. `+
    `Each option has its own link: sign the ones you want, one or several, now or later:`,"",
    ...links.flatMap(({d,url})=>[optionLine(d),`Review & sign ${d.optionLabel}: ${url}`,""]),
    `All prices include taxes. The full details of each option are in the attached PDFs. Signing one option does not close the others. `+
    `Signing takes about a minute, on a phone or a computer, and you will receive a copy of each signed document.`,"",
    "Best regards,",...[SETTINGS.companyName,...companyContactParts()]].join("\n");
  const subject=`Please review and sign: ${companyName()} Estimate - ${ds.length} options`;
  const files=ds.map(d=>({filename:estimatePdfName(d),render:()=>renderPrintView(d)}));
  const viaGmail=(t=first.clientEmail,s=subject)=>{ openMailto(t,s,text); downloadPdfsForGmail(files); };
  if(canSendFromCrm()){
    openSendMail({title:`Send ${ds.length} options for signature`, to:first.clientEmail, subject, text,
      attachments:files, activity:{projectId:activityProjectFor(first,loadProjects()),what:`Estimate options ${ds.map(d=>d.optionLabel).join(", ")} for signature`},
      fallback:({to:t,subject:s})=>viaGmail(t,s)});
  }else{
    viaGmail();
  }
  renderCrmBoard();
}

async function sendEstimateForSignature(){
  if(!canSign()){ alert(signNotReadyMessage()); return; }
  const d0=getEstimateData();
  if(!d0.clientEmail){ alert("Please enter the client's email address."); showPage("builder"); $("clientEmail").focus(); return; }
  const options=builderOptionsForSending("sent for signature");
  if(options===false) return;
  if(options){
    // All the options to choose from, or only some of them (one = a normal single estimate).
    const chosen=await pickOptionsToSend(options,"send for signature");
    if(!chosen) return;
    if(chosen.length>1) return sendOptionsForSignature(chosen);
    return signOneEstimate(chosen[0],getEstimate(chosen[0].id));
  }
  if(!BUILDER.id || hasUnsavedChanges()){
    if(!confirm("The estimate is saved first, so the client signs exactly what is saved. Save now?")) return;
    if(!saveEstimate()) return;
  }
  return signOneEstimate(getEstimateData(),getEstimate(BUILDER.id));
}

// One saved estimate (or one option of an offer) for signature. An option keeps its offer name
// for its label; it is signed independently of the other options.
async function signOneEstimate(d, est){
  if(!est) return;
  if(!confirmResign([{...d,id:est.id,signatures:est.signatures}])) return;
  showToast("Preparing the estimate for signature…");
  const option=est.optionGroup && d.optionLabel ? d.optionLabel : "";
  const kind=est.changeOrderOf ? "Change Order" : "Estimate";
  const title=`${kind} ${d.estimateNumber}${option?` - ${option}`:""}${d.address?` - ${d.address}`:""}`;
  const res=await createSignRequest({type:"estimate",title,html:estimateSignHtml(d,est),clientName:d.clientName,clientEmail:d.clientEmail,
    ref:{estimateId:est.id,estimateNumber:d.estimateNumber,projectId:est.crmProjectId||"",...(option?{option}:{})},estimateId:est.id,
    ...(option?{group:est.optionGroup,option}:{})});
  if(res.error){ alert(res.error); return; }
  issueEstimateNumber(d.estimateNumber);
  sendSignLink({to:d.clientEmail,subject:`Please sign: ${companyName()} ${kind} ${d.estimateNumber}`,
    text:signEmailText(d.clientName,`${kind.toLowerCase()} ${d.estimateNumber}`,res.url),title:`Send ${kind.toLowerCase()} ${d.estimateNumber} for signature`,
    pdfName:estimatePdfName(d),render:()=>renderPrintView(d),
    activity:{projectId:activityProjectFor(est,loadProjects()),what:`${estimateDocLabel(est)} signing link`}});
  renderCrmBoard();
}

async function sendProjectDocument(projectId, type){
  if(!canSign()){ alert(signNotReadyMessage()); return; }
  const p=getProject(projectId);
  if(!p) return;
  const inv=invoicesForProject(p.id)[0] || null;
  const email=p.clientEmail || (getEstimate(p.estimateId)||{}).clientEmail || (inv||{}).clientEmail || "";
  if(!email){ alert("Add the client's email address to this lead first (Edit)."); return; }
  if(type==="completion" && !inv && !confirm("There is no invoice for this job yet. Send the Certificate of Completion without an invoice number?")) return;
  showToast(`Preparing the ${SIGN_TYPES[type].label}…`);
  const html=type==="work_authorization" ? workAuthorizationHtml(p) : completionHtml(p,inv);
  const title=`${SIGN_TYPES[type].label}${p.estimateNumber?` - ${p.estimateNumber}`:""}${p.address?` - ${p.address}`:""}`;
  const res=await createSignRequest({type,title,html,clientName:p.clientName,clientEmail:email,
    ref:{projectId:p.id,estimateNumber:p.estimateNumber,invoiceNumber:(inv||{}).invoiceNumber||""},projectId:p.id});
  if(res.error){ alert(res.error); return; }
  sendSignLink({to:email,subject:`Please sign: ${SIGN_TYPES[type].label} - ${companyName()}`,
    text:signEmailText(p.clientName,SIGN_TYPES[type].label,res.url),title:`Send ${SIGN_TYPES[type].label} for signature`,
    pdfName:"",render:null,activity:{projectId:p.id,what:`${signDocLabel(type)} signing link`}});
  renderCrmBoard();
}

// Offered right after a job moves to "Start the Project".
function offerWorkAuthorization(projectId){
  const p=getProject(projectId);
  if(!p || !canSign()) return;
  const prior=latestSignature(p.signatures,"work_authorization");
  if(prior && prior.status==="signed") return;
  if(confirm(`Send the Work Authorization to ${p.clientName || "the client"} for signature now?`)) sendProjectDocument(projectId,"work_authorization");
}

// Sending an option that is already signed again (re-signing or an amendment) needs an owner or
// admin, and is asked about. Returns false when it must not be sent.
function confirmResign(ds){
  const signed=ds.filter(d=>{ const s=latestSignature((getEstimate(d.id) || d).signatures,"estimate"); return s && s.status==="signed"; });
  if(!signed.length) return true;
  const names=signed.map(d=>d.optionLabel || `estimate ${d.estimateNumber}`).join(", ");
  if(typeof cloudActive==="function" && cloudActive() && !cloudIsAdmin()){
    alert(`${names} ${signed.length===1?"is":"are"} already signed. Only an owner or admin can send a signed option for signature again (re-signing or an amendment).`);
    return false;
  }
  return confirm(`${names} ${signed.length===1?"is":"are"} already signed by the client.\n\nSend for signature again as a re-signing or amendment? The earlier signed copy is kept in the history.`);
}

// For the invoice Send window: adds the Certificate of Completion link to the email.
function completionSignOption(inv){
  const p=getProject(inv && inv.crmProjectId);
  if(!p || !canSign()) return null;
  const prior=latestSignature(p.signatures,"completion");
  if(prior && prior.status==="signed") return null;
  return {
    label:"Include the Certificate of Completion for signature",
    create:async()=>{
      const title=`Certificate of Completion - ${inv.invoiceNumber}${p.address?` - ${p.address}`:""}`;
      return createSignRequest({type:"completion",title,html:completionHtml(p,inv),clientName:inv.clientName||p.clientName,
        clientEmail:inv.clientEmail||p.clientEmail,ref:{projectId:p.id,invoiceNumber:inv.invoiceNumber,estimateNumber:p.estimateNumber},projectId:p.id});
    },
    text:url=>signLinkLine("Certificate of Completion (it confirms the work is finished)",url)
  };
}

/* ---------- Status and signed copies ---------- */

// Checks pending requests with the service (at most once a minute) and saves any change.
// An option of an offer was signed: it is Accepted, and the CRM project shows it (with several
// signed options, all of them and their total). Options are independent: nothing else changes.
// (Options closed by the old one-option-only rule, before this change, still show as Rejected.)
// The newest estimate signature, including one closed because another option was chosen.
function lastOptionSignature(signatures){
  const of=(signatures || []).filter(s=>s.type==="estimate");
  return of.find(s=>s.status==="signed") || of[of.length-1] || null;
}

function settleOption(est, signatures){
  if(!est.optionGroup) return;
  const s=lastOptionSignature(signatures);
  if(!s) return;
  if(s.status==="signed"){
    updateEstimate(est.id,{status:"accepted",updatedAt:nowISO()});
    const p=est.crmProjectId && getProject(est.crmProjectId);
    if(p){
      // The project keeps the option it shows if that one is signed too; its total covers all signed options.
      const shown=getEstimate(p.estimateId);
      const primary=shown && shown.optionGroup===est.optionGroup && shown.status==="accepted" ? shown : getEstimate(est.id);
      linkProjectToEstimate(p.id,primary);
      syncProjectFromEstimateStatus(primary);
    }
  }else if(s.status==="cancelled" && s.chosenOption){
    updateEstimate(est.id,{status:"rejected",updatedAt:nowISO()});
  }
}

// A single estimate (not an option of an offer, not a change order) that the client signed is
// Accepted, and its CRM project follows ("Quote accepted"). Only a Draft or Sent estimate changes:
// one already Accepted, Rejected or Completed by hand is left as it is.
function settleSignedEstimate(est, signatures){
  if(est.optionGroup || isChangeOrder(est)) return;
  const s=latestSignature(signatures,"estimate");
  if(!s || s.status!=="signed" || !["draft","sent"].includes(est.status)) return;
  const saved=updateEstimate(est.id,{status:"accepted",updatedAt:nowISO()});
  if(!saved) return;
  if(BUILDER.id===est.id) BUILDER.status="accepted";
  syncProjectFromEstimateStatus(saved);
}

// Every way a signature settles an estimate (single, option of an offer, change order).
function settleSignedDocument(est, signatures){
  settleOption(est,signatures);
  settleChangeOrder(est,signatures);
  settleSignedEstimate(est,signatures);
}

// One-time repair: estimates the client signed before signing changed the status are still
// Draft or Sent. Runs once per browser and data copy, when the data is complete (like the
// "Sent" repair in estimates.js). → how many changed.
const SIGNED_BACKFILL_KEY = storageKey("evercraftEstimateSignedBackfill1");
function backfillSignedEstimates(){
  if(readStore(SIGNED_BACKFILL_KEY,false)) return 0;
  let n=0;
  for(const e of loadEstimates()){
    if(!["draft","sent"].includes(e.status)) continue;
    const s=e.optionGroup ? lastOptionSignature(e.signatures) : latestSignature(e.signatures,"estimate");
    if(!s || s.status!=="signed") continue;
    settleSignedDocument(e,e.signatures);
    if((getEstimate(e.id) || e).status!==e.status) n++;
  }
  writeStore(SIGNED_BACKFILL_KEY,true);
  return n;
}

async function refreshSignatures(force){
  if(!canSign() || SIGN_REFRESHING || (!force && Date.now()-SIGN_LAST_REFRESH<SIGN_REFRESH_MS)) return false;
  const pending=[];
  loadProjects().forEach(p=>p.signatures.forEach(s=>{ if(s.status==="pending") pending.push(s.id); }));
  loadEstimates().forEach(e=>e.signatures.forEach(s=>{ if(s.status==="pending") pending.push(s.id); }));
  SIGN_LAST_REFRESH=Date.now();
  if(!pending.length) return false;
  SIGN_REFRESHING=true;
  try{
    const full=!!force || Date.now()-num(readStore(SIGN_FULL_KEY,0))>SIGN_FULL_MS;
    const res=await signCall("/sign/status",{ids:[...new Set(pending)],...(full?{full:true}:{})});
    if(res.error || !Array.isArray(res.items)){ SIGN_ERROR=res.error || "The signing service did not answer correctly."; return false; }
    SIGN_ERROR="";
    if(full) writeStore(SIGN_FULL_KEY,Date.now());
    // News: signed or withdrawn, or (still waiting) opened by the client for the first time.
    const byId=new Map(res.items.filter(i=>i.status!=="pending" || i.viewedAt).map(i=>[i.id,i]));
    if(!byId.size) return false;
    const apply=list=>{ let changed=false; const out=list.map(s=>{
      const i=byId.get(s.id);
      if(!i || s.status!=="pending") return s;
      if(i.status==="pending"){
        if(s.viewedAt || !i.viewedAt) return s;
        changed=true; return {...s,viewedAt:i.viewedAt};
      }
      changed=true;
      return {...s,status:i.status,viewedAt:i.viewedAt||s.viewedAt||"",signedAt:i.signedAt||"",signerName:i.signerName||"",chosenOption:i.chosenOption||""};
    }); return changed ? out : null; };
    let any=false;
    loadProjects().forEach(p=>{ const n=apply(p.signatures); if(n){ updateProject(p.id,{signatures:n}); any=true; } });
    loadEstimates().forEach(e=>{
      const n=apply(e.signatures);
      if(!n) return;
      updateEstimate(e.id,{signatures:n,updatedAt:nowISO()}); any=true;
      // Signed or withdrawn just now (not only opened): the estimate's status follows.
      if(n.some((s,i)=>s.status!==e.signatures[i].status)) settleSignedDocument(getEstimate(e.id) || e,n);
    });
    if(any){
      const signed=[...byId.values()].filter(i=>i.status==="signed");
      if(signed.length) showToast(signed.map(i=>`✍ ${i.signerName} signed ${i.title}`).join(" · "));
      if(!$("page-crm").hidden) renderCrmBoard();
      if(!$("page-estimates").hidden) renderSavedEstimates();
      if(!$("page-signatures").hidden) renderSignaturesPage();
      if(!$("page-builder").hidden) updateBuilderMeta();
      if(typeof EDITING_PROJECT_ID!=="undefined" && EDITING_PROJECT_ID && typeof renderProjectHistory==="function") renderProjectHistory(EDITING_PROJECT_ID);
      if(typeof renderLeadPage==="function") renderLeadPage();
    }
    return any;
  }finally{
    SIGN_REFRESHING=false;
  }
}

function signedCopyHtml(rec){
  const when=new Date(rec.signedAt);
  return `${rec.html}
    <section class="pv pv-signature">
      <h3>ELECTRONIC SIGNATURE</h3>
      <img src="${escapeHtml(rec.signature)}" alt="Signature">
      <div><b>${escapeHtml(rec.signerName)}</b> · signed ${escapeHtml(formatDateTime(when))} (${escapeHtml(when.toUTCString())})</div>
      <table class="pv-audit">
        <tr><td>Document</td><td>${escapeHtml(rec.title)}</td></tr>
        <tr><td>Fingerprint (SHA-256)</td><td>${escapeHtml(rec.docHash)}</td></tr>
        <tr><td>IP address</td><td>${escapeHtml(rec.ip || "")}</td></tr>
        <tr><td>Browser</td><td>${escapeHtml(rec.userAgent || "")}</td></tr>
        <tr><td>Sent to</td><td>${escapeHtml(rec.clientEmail || "")} · ${escapeHtml(new Date(rec.createdAt).toUTCString())}</td></tr>
        <tr><td>Agreement</td><td>${escapeHtml(rec.consent || "")}</td></tr>
      </table>
    </section>`;
}

async function downloadSignedPdf(id){
  const rec=await signCall("/sign/get",{id});
  if(rec.error){ alert(rec.error); return; }
  if(rec.status!=="signed"){ alert("This document is not signed yet."); return; }
  const name=`${rec.title} - signed.pdf`.replace(/[\\/:*?"<>|]+/g,"-");
  return downloadPdf(()=>{ $("printView").innerHTML=signedCopyHtml(rec); },name);
}

function signBadgeHtml(s, label){
  if(!s) return "";
  if(s.status==="cancelled") return `<span class="sign-badge sign-off" title="This signing link was closed.">✍ ${escapeHtml(label)}: ${s.chosenOption?`not chosen (client signed ${escapeHtml(s.chosenOption)})`:"withdrawn"}</span>`;
  const signed=s.status==="signed";
  return `<button type="button" class="sign-badge ${signed?"sign-done":"sign-wait"}" data-action="sign-doc" data-signed="${signed?1:0}" data-sign-id="${escapeHtml(s.id)}" data-sign-url="${escapeHtml(s.url)}"
    title="${escapeHtml(signed?`Signed by ${s.signerName}. Click to download the signed PDF.`:s.viewedAt?`Opened by the client ${formatDateTime(s.viewedAt)}, not signed yet. Click to copy the link.`:"Sent, not opened by the client yet. Click to copy the link.")}">✍ ${escapeHtml(label)}: ${signed?`signed ✓${s.signedAt?` ${escapeHtml(formatDate(s.signedAt.slice(0,10)))}`:""}`:s.viewedAt?"viewed 👁":"sent"}</button>`;
}

/* ---------- Document status: Draft / Sent / Viewed / Signed ---------- */

const DOC_STATES = {
  draft:{label:"Draft", cls:"doc-draft"},
  sent:{label:"Sent", cls:"doc-sent"},
  viewed:{label:"Viewed", cls:"doc-viewed"},
  signed:{label:"Signed", cls:"doc-signed"},
  withdrawn:{label:"Withdrawn", cls:"doc-off"}
};

// The state of a document from its newest signing request. sent: it went to the client another
// way (email without a signing link), so it is Sent, not Draft.
function docSignState(s, sent){
  if(s){
    if(s.status==="signed") return "signed";
    if(s.status==="cancelled") return "withdrawn";
    return s.viewedAt ? "viewed" : "sent";
  }
  return sent ? "sent" : "draft";
}

function docStateHtml(state){
  const d=DOC_STATES[state] || DOC_STATES.draft;
  return `<span class="doc-state ${d.cls}">${escapeHtml(d.label)}${state==="signed"?" ✓":""}</span>`;
}

// When and by whom, and the buttons to open the signed copy (or copy the link while waiting).
function docSignDetailHtml(s, sentAt){
  if(!s) return sentAt ? `<div class="small">Sent ${escapeHtml(formatDateTime(sentAt))}</div>` : "";
  if(s.status==="signed"){
    return `<div class="small doc-signer">✍ <b>${escapeHtml(s.signerName || "Client")}</b> · ${escapeHtml(formatDateTime(s.signedAt))}</div>
      <div class="doc-actions">
        <a class="btn btn-light btn-sm" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">View signed</a>
        <button type="button" class="btn btn-light btn-sm" data-action="sign-doc" data-signed="1" data-sign-id="${escapeHtml(s.id)}" data-sign-url="${escapeHtml(s.url)}">PDF</button>
      </div>`;
  }
  if(s.status==="cancelled") return `<div class="small">${s.chosenOption ? `not chosen (client signed ${escapeHtml(s.chosenOption)})` : "Signing link withdrawn"}</div>`;
  return `<div class="small">Sent ${escapeHtml(formatDateTime(s.createdAt))}${s.viewedAt ? ` · opened ${escapeHtml(formatDateTime(s.viewedAt))}` : " · not opened yet"}</div>
    <div class="doc-actions"><button type="button" class="btn btn-light btn-sm" data-action="sign-doc" data-signed="0" data-sign-id="${escapeHtml(s.id)}" data-sign-url="${escapeHtml(s.url)}">Copy link</button></div>`;
}

// An estimate's signature: the newest request, or the one that closed it ("not chosen").
function estimateSignature(e){
  const s=latestSignature(e.signatures,"estimate");
  if(s) return s;
  const other=e.optionGroup ? lastOptionSignature(e.signatures) : null;
  return other && other.chosenOption ? other : null;
}

// Status, signer and time of an estimate (Saved Estimates row, project profile).
function estimateDocStatusHtml(e){
  if(!e) return "";
  const s=estimateSignature(e);
  // Without a signing link the status dropdown already says Draft / Sent: only the date is added.
  if(!s) return e.status!=="draft" && e.sentAt ? `<div class="doc-status">${docSignDetailHtml(null,e.sentAt)}</div>` : "";
  return `<div class="doc-status">${docStateHtml(docSignState(s,true))}${docSignDetailHtml(s,e.sentAt)}</div>`;
}

// The project profile: every document of the job with its own status. Estimates (each option and
// change order on its own) and the contract (Work Authorization) are tracked separately.
function projectDocumentsHtml(p){
  const ests=loadEstimates().filter(e=>e.crmProjectId===p.id || e.id===p.estimateId)
    .sort((a,b)=>(isChangeOrder(a)-isChangeOrder(b)) || String(a.estimateNumber).localeCompare(String(b.estimateNumber)));
  const rows=ests.map(e=>{
    const name=isChangeOrder(e) ? `${changeOrderLabel(e)} ${e.estimateNumber}` : `Estimate ${e.estimateNumber}${e.optionLabel ? ` · ${e.optionLabel}` : ""}`;
    const s=estimateSignature(e);
    return [name, docSignState(s,e.status!=="draft"), docSignDetailHtml(s,e.sentAt)];
  });
  for(const type of ["work_authorization","completion"]){
    const s=latestSignature(p.signatures,type);
    rows.push([type==="work_authorization" ? "Contract (Work Authorization)" : SIGN_TYPES.completion.label, docSignState(s,false), docSignDetailHtml(s,"")]);
  }
  return `<div class="doc-list" aria-label="Documents">
    <h4>Documents</h4>
    ${rows.map(([name,state,detail])=>`<div class="doc-row"><div class="doc-name">${escapeHtml(name)}</div><div>${docStateHtml(state)}</div><div class="doc-detail">${detail || `<span class="small muted">Not sent</span>`}</div></div>`).join("")}
  </div>`;
}

// Badges on a CRM card: the estimate (each option of an offer on its own), Work Authorization,
// Certificate of Completion.
function signBadgesHtml(p){
  const est=getEstimate(p.estimateId);
  const estRows=est && est.optionGroup
    ? estimateOptions(est).map(o=>signBadgeHtml(latestSignature(o.signatures,"estimate"),o.optionLabel || SIGN_TYPES.estimate.short)).join("")
    : signBadgeHtml(latestSignature(est ? est.signatures : [],"estimate"),SIGN_TYPES.estimate.short);
  const rows=estRows+[["work_authorization",p.signatures],["completion",p.signatures]]
    .map(([type,list])=>signBadgeHtml(latestSignature(list,type),SIGN_TYPES[type].short)).join("");
  return rows ? `<div class="kcard-signs">${rows}</div>` : "";
}

// Badge for a saved estimate (Estimate Builder).
function estimateSignBadgeHtml(e){
  if(!e) return "";
  return signBadgeHtml(estimateSignature(e),"Signature");
}

async function handleSignBadge(btn){
  const id=btn.dataset.signId;
  if(btn.dataset.signed==="1"){
    if(btn.disabled) return;
    btn.disabled=true; // one download per click
    showToast("Preparing the signed PDF…");
    try{ await downloadSignedPdf(id); }
    catch(e){ console.warn("Signed PDF:",e); alert("The signed PDF could not be made. Try again, or use \"View online\" on the Signatures page."); }
    finally{ btn.disabled=false; }
    return;
  }
  const url=btn.dataset.signUrl;
  if(await copyText(url)) showToast("Signing link copied. Paste it in a message to the client if they did not get the email.");
  else prompt("Copy the signing link:",url);
  refreshSignatures();
}

/* ---------- Signatures page ---------- */

// Every document sent for signature (from estimates and CRM projects), newest first.
function allSignatureRows(){
  const rows=new Map();
  loadEstimates().forEach(e=>e.signatures.forEach(s=>rows.set(s.id,{...s,client:e.clientName,address:e.address,estimateId:e.id,projectId:e.crmProjectId||""})));
  loadProjects().forEach(p=>p.signatures.forEach(s=>{ if(!rows.has(s.id)) rows.set(s.id,{...s,client:p.clientName,address:p.address,estimateId:p.estimateId||"",projectId:p.id}); }));
  return [...rows.values()].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}

function renderSignaturesPage(){
  refreshSignatures();
  const filter=$("signFilter").value, q=$("signSearch").value.trim().toLowerCase();
  const all=allSignatureRows();
  const list=all.filter(r=>filter==="all" || (filter==="viewed" ? r.status==="pending" && r.viewedAt : r.status===filter))
    .filter(r=>!q || [r.title,r.client,r.address,r.sentTo,r.signerName].some(v=>String(v||"").toLowerCase().includes(q)));
  const signed=all.filter(r=>r.status==="signed").length, waiting=all.filter(r=>r.status==="pending").length;
  $("signSummary").textContent=all.length ? `${signed} signed · ${waiting} waiting for the client` : "";
  $("signBody").innerHTML=list.map(r=>`
    <tr data-sign-row="${escapeHtml(r.id)}">
      <td data-label="Document"><b>${escapeHtml(SIGN_TYPES[r.type].label)}</b><div class="small">${escapeHtml(r.title)}</div></td>
      <td data-label="Client">${escapeHtml(r.client||"—")}<div class="small">${escapeHtml(r.sentTo)}</div></td>
      <td data-label="Sent" class="small nowrap">${escapeHtml(formatDateTime(r.createdAt))}</td>
      <td data-label="Status">${r.status==="signed"
        ? `<span class="sign-badge sign-done">signed ✓</span><div class="small">${escapeHtml(r.signerName)} · ${escapeHtml(formatDateTime(r.signedAt))}</div>`
        : r.status==="cancelled" ? `<span class="small">withdrawn</span>` : r.viewedAt ? `<span class="sign-badge sign-wait">viewed 👁</span><div class="small">opened ${escapeHtml(formatDateTime(r.viewedAt))}</div>` : `<span class="sign-badge sign-wait">sent</span><div class="small">not opened yet</div>`}</td>
      <td data-label="Actions"><div class="row-actions">
        ${r.status==="signed"?`<button class="btn btn-primary btn-sm" data-action="sign-doc" data-signed="1" data-sign-id="${escapeHtml(r.id)}" data-sign-url="${escapeHtml(r.url)}">Download signed PDF</button>`:""}
        <a class="btn btn-light btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${r.status==="signed"?"View online":"Open signing page"}</a>
        ${r.status==="pending"?`<button class="btn btn-light btn-sm" data-action="sign-doc" data-signed="0" data-sign-id="${escapeHtml(r.id)}" data-sign-url="${escapeHtml(r.url)}">Copy link</button>`:""}
      </div></td>
    </tr>`).join("");
  const empty=$("signEmpty");
  empty.hidden=list.length>0;
  empty.textContent=all.length ? "No documents match." : "No documents sent for signature yet. Use \"✍ Send for Signature\" in the Estimate Builder, or move a job to Start the Project.";
}

function wireSignEvents(){
  // Badges and buttons with data-action="sign-doc" anywhere in the app.
  document.addEventListener("click",e=>{
    const btn=e.target.closest('[data-action="sign-doc"]');
    if(btn){ e.preventDefault(); handleSignBadge(btn); }
  });
  $("signFilter").addEventListener("change",renderSignaturesPage);
  $("signSearch").addEventListener("input",renderSignaturesPage);
  $("btnSignRefresh").addEventListener("click",async()=>{ SIGN_ERROR=""; await refreshSignatures(true); renderSignaturesPage(); if(SIGN_ERROR) alert(SIGN_ERROR); else showToast("Signatures checked."); });
  if(signServiceUrl()) setInterval(()=>{ if(!document.hidden) refreshSignatures(); },SIGN_REFRESH_MS);
}
