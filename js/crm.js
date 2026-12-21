"use strict";

/* Construction CRM: Kanban pipeline
   Leads / Clients → Prospects → Client / Job → Start the Project → Project Completed → Follow-up
   The linked estimate stays the source of truth for pricing. */

const CRM_STAGES = [
  {key:"lead", label:"Leads / Clients"},
  {key:"prospect", label:"Prospects"},
  {key:"job", label:"Client / Job"},
  {key:"started", label:"Start the Project"},
  {key:"completed", label:"Project Completed"},
  {key:"followup", label:"Follow-up"}
];
const CRM_STAGE_KEYS = CRM_STAGES.map(s=>s.key);

// Folders keep groups of leads apart on the board (e.g. leads imported from the old CRM).
const CRM_FOLDERS = [
  {key:"", label:"Current leads"},
  {key:"old-crm", label:"Old CRM leads"}
];
const CRM_FOLDER_KEYS = CRM_FOLDERS.map(f=>f.key);

// Where a lead came from. A project can have several (e.g. a Google lead that is also a rework).
// "B" (returning customer, 2+ projects with us) is also shown on its own when the customer has
// 2+ projects in the CRM, without being ticked.
const LEAD_SOURCES = [
  {key:"G", label:"Google"},
  {key:"Y", label:"Yelp"},
  {key:"R", label:"Referral"},
  {key:"T", label:"Thumbtack"},
  {key:"A", label:"AI source"},
  {key:"B", label:"2+ projects with us"},
  {key:"Re", label:"Rework"}
];
const LEAD_SOURCE_KEYS = LEAD_SOURCES.map(s=>s.key);

// Only present when the project has a source, so older projects keep exactly their shape.
function leadSourcesField(v){
  const set=new Set(Array.isArray(v) ? v.map(String) : []);
  const list=LEAD_SOURCE_KEYS.filter(k=>set.has(k));
  return list.length ? {leadSources:list} : {};
}
function leadSourceLabel(key){ return (LEAD_SOURCES.find(s=>s.key===key) || {}).label || key; }

/* The month a project counts in ("2026-11"), chosen by hand on the CRM card or in the project
   window. The 💰 Financials page → By month puts the project's money in that month, whatever its
   stage (js/financials.js). Only present when set, so other projects keep exactly their shape. */
const WORK_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
function workMonthField(v){
  const m=String(v ?? "").trim();
  return WORK_MONTH_RE.test(m) ? {workMonth:m} : {};
}
// "November 2026"
function workMonthLabel(key){
  if(!WORK_MONTH_RE.test(String(key || ""))) return "";
  const [y,m]=key.split("-").map(Number);
  return new Date(Date.UTC(y,m-1,15)).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
}
// The months offered: a year back and a year ahead of this month (plus the project's own, if older).
function workMonthChoices(current){
  const now=localISODate().slice(0,7);
  const [y,m]=now.split("-").map(Number);
  const out=[];
  for(let i=-12;i<=12;i++) out.push(new Date(Date.UTC(y,m-1+i,1)).toISOString().slice(0,7));
  if(current && WORK_MONTH_RE.test(current) && !out.includes(current)) out.push(current);
  return out.sort();
}
function workMonthOptionsHtml(current, empty="Month: not set", prefix=""){
  return `<option value="">${escapeHtml(empty)}</option>`+workMonthChoices(current)
    .map(k=>`<option value="${k}"${k===current?" selected":""}>${prefix}${escapeHtml(workMonthLabel(k))}</option>`).join("");
}

const PROSPECT_STATUSES = [
  {key:"quote_sent", label:"Quote sent"},
  {key:"quote_accepted", label:"Quote accepted"},
  {key:"needs_action", label:"Unconfirmed / needs action"}
];

const FOLLOWUP_TYPES = [
  {key:"client", label:"Client follow-up"},
  {key:"personal", label:"Personal follow-up"}
];

const TASK_GROUPS = [
  {key:"before", label:"Before arrival", stage:"started"},
  {key:"project", label:"Project", stage:"started"},
  {key:"completion", label:"Close-out", stage:"completed"}
];

const TASK_TEMPLATE = [
  {key:"checkTechnician", group:"before", label:"Check technician"},
  {key:"checkWO", group:"before", label:"Check WO"},
  {key:"checkClient", group:"before", label:"Check client"},
  {key:"photosReports", group:"project", label:"Photos / reports"},
  {key:"techReports", group:"project", label:"Tech's reports"},
  {key:"salariesExpenses", group:"project", label:"Salaries / expenses"},
  {key:"backOffice", group:"project", label:"Back office"},
  {key:"clientPayments", group:"project", label:"Payments from client"},
  {key:"acceptanceForm", group:"completion", label:"Acceptance form"},
  {key:"invoice", group:"completion", label:"Invoice"},
  {key:"askReview", group:"completion", label:"Ask for review"}
];

const PAYMENT_STATUSES = [
  {key:"not_paid", label:"Not paid"},
  {key:"deposit", label:"Deposit paid"},
  {key:"partial", label:"Partially paid"},
  {key:"paid", label:"Paid in full"}
];

let EDITING_PROJECT_ID = null;

function stageLabel(key){ return (CRM_STAGES.find(s=>s.key===key)||{}).label || ""; }
function prospectLabel(key){ return (PROSPECT_STATUSES.find(s=>s.key===key)||{}).label || ""; }
function paymentLabel(key){ return (PAYMENT_STATUSES.find(s=>s.key===key)||PAYMENT_STATUSES[0]).label; }
function followUpTypeLabel(key){ return (FOLLOWUP_TYPES.find(s=>s.key===key)||{}).label || ""; }

/* ---------- Storage ---------- */

function normalizeProject(p){
  const stored=Array.isArray(p.tasks) ? p.tasks : [];
  return {
    id:String(p.id),
    clientName:String(p.clientName ?? ""),
    clientEmail:String(p.clientEmail ?? ""),
    clientPhone:String(p.clientPhone ?? ""),
    address:String(p.address ?? ""),
    ...normalizeAddressFields(p),
    // The client and the property (address) of this job (js/clients.js). The client details and
    // the address above stay on the project too, so everything that reads them keeps working.
    client_id:String(p.client_id ?? ""),
    propertyId:String(p.propertyId ?? ""),
    // One customer can have several projects (js/projects.js): each has its own name and description.
    projectName:String(p.projectName ?? "").slice(0,200),
    projectDescription:String(p.projectDescription ?? "").slice(0,4000),
    estimateId:p.estimateId || null,
    estimateNumber:String(p.estimateNumber ?? ""),
    estimateTotal:round2(amount(p.estimateTotal)),
    stage:CRM_STAGE_KEYS.includes(p.stage) ? p.stage : "lead",
    folder:CRM_FOLDER_KEYS.includes(p.folder) ? p.folder : "",
    prospectStatus:PROSPECT_STATUSES.some(s=>s.key===p.prospectStatus) ? p.prospectStatus : "needs_action",
    scheduledDate:String(p.scheduledDate ?? ""),
    scheduledTime:/^([01]\d|2[0-3]):[0-5]\d$/.test(p.scheduledTime) ? p.scheduledTime : "",
    // An end date needs a start date on or before it.
    scheduledEndDate:p.scheduledDate && p.scheduledEndDate && String(p.scheduledEndDate)>=String(p.scheduledDate) ? String(p.scheduledEndDate) : "",
    estimateVisitDate:/^\d{4}-\d{2}-\d{2}$/.test(p.estimateVisitDate) ? p.estimateVisitDate : "",
    estimateVisitTime:/^([01]\d|2[0-3]):[0-5]\d$/.test(p.estimateVisitTime) ? p.estimateVisitTime : "",
    canceled:!!p.canceled,
    calendar:normalizeCalendarState(p.calendar),
    calendarEstimate:normalizeCalendarState(p.calendarEstimate),
    assignedTechnician:String(p.assignedTechnician ?? ""),
    notes:String(p.notes ?? ""),
    tasks:TASK_TEMPLATE.map(t=>({...t,done:!!(stored.find(x=>x && x.key===t.key)||{}).done})),
    followUpDate:String(p.followUpDate ?? ""),
    followUpType:FOLLOWUP_TYPES.some(t=>t.key===p.followUpType) ? p.followUpType : "client",
    followUpNotes:String(p.followUpNotes ?? ""),
    followUpCompleted:!!p.followUpCompleted,
    signatures:normalizeSignatures(p.signatures),
    paymentStatus:PAYMENT_STATUSES.some(s=>s.key===p.paymentStatus) ? p.paymentStatus : "not_paid",
    materials:normalizeMaterials(p.materials),
    // The Financial Dashboard's records (js/finance.js). Only present when the project has some,
    // so projects without financial data keep exactly the shape they had (no needless cloud upload).
    ...financeField(p.finance),
    ...completedAtField(p),
    ...leadSourcesField(p.leadSources),
    ...workMonthField(p.workMonth),
    createdAt:isoTime(p.createdAt) || nowISO(),
    updatedAt:isoTime(p.updatedAt) || isoTime(p.createdAt) || nowISO()
  };
}

// When the job reached Project Completed (or Follow-up): for the monthly numbers (js/financials.js).
// Only on finished projects that have it, so other projects keep exactly their shape.
const CRM_DONE_STAGES = ["completed","followup"];
function completedAtField(p){
  const at=CRM_DONE_STAGES.includes(p.stage) ? isoTime(p.completedAt) : "";
  return at ? {completedAt:at} : {};
}

// Before saving: a project that has just moved into Project Completed / Follow-up gets today's
// completion time; one moved back before Project Completed loses it. A finished project that was
// already finished, or is new (e.g. imported), is left alone: "now" would be the wrong month.
function stampCompletion(before, list){
  const prev=new Map((Array.isArray(before) ? before : []).filter(p=>p && p.id).map(p=>[String(p.id),p.stage]));
  for(const p of list){
    if(!p || !p.id) continue;
    const done=CRM_DONE_STAGES.includes(p.stage);
    if(!done){ if(p.completedAt) delete p.completedAt; continue; }
    if(!p.completedAt && prev.has(String(p.id)) && !CRM_DONE_STAGES.includes(prev.get(String(p.id)))) p.completedAt=nowISO();
  }
}

// A stored time as an ISO string ("" when missing or unreadable). Old or imported data can hold
// a number (milliseconds) instead, which the board would otherwise fail to show.
function isoTime(v){
  if(typeof v==="string") return v;
  if(typeof v==="number" && Number.isFinite(v)){ const d=new Date(v); if(!isNaN(d)) return d.toISOString(); }
  return "";
}

// Materials bought for a job: item, store, quantity and price per unit. The Financial Dashboard
// (js/finance.js) adds unit, purchase date, notes and "not paid yet"; those keys are only stored
// when they are set, so older materials keep exactly the shape they had.
function normalizeMaterials(list){
  return (Array.isArray(list) ? list : []).filter(m=>m && typeof m==="object").map(m=>{
    const out={
      id:String(m.id || uid("mat")),
      name:String(m.name ?? ""),
      store:String(m.store ?? ""),
      qty:round2(amount(m.qty)),
      unitPrice:round2(amount(m.unitPrice))
    };
    const unit=String(m.unit ?? "").trim();
    if(unit) out.unit=unit;
    if(/^\d{4}-\d{2}-\d{2}$/.test(m.date)) out.date=m.date;
    const notes=String(m.notes ?? "").trim();
    if(notes) out.notes=notes;
    if(m.unpaid) out.unpaid=true;
    if(m.createdAt) out.createdAt=String(m.createdAt);
    if(m.updatedAt) out.updatedAt=String(m.updatedAt);
    return out;
  }).filter(m=>m.name || m.qty || m.unitPrice);
}

function materialLineTotal(m){ return round2(amount(m.qty)*amount(m.unitPrice)); }
function materialsTotal(list){ return round2(list.reduce((t,m)=>t+materialLineTotal(m),0)); }

function loadProjects(){
  const list=readStore(STORAGE_KEYS.crm,[]);
  return Array.isArray(list) ? list.filter(p=>p && p.id).map(normalizeProject) : [];
}

function saveProjects(list){
  const before=readStore(STORAGE_KEYS.crm,[]);
  stampCompletion(before,list);
  const ok=writeStore(STORAGE_KEYS.crm,list);
  if(ok){
    recordListChanges("projects",before,list); // the lead's activity history (js/activity.js)
    scheduleCalendarScan(); // the Google Calendar follows the CRM
  }
  return ok;
}

function getProject(id){
  return id ? loadProjects().find(p=>p.id===id) || null : null;
}

function updateProject(id, changes){
  const list=loadProjects();
  const p=list.find(x=>x.id===id);
  if(!p) return null;
  Object.assign(p,changes,{updatedAt:nowISO()});
  if(Array.isArray(p.leadSources) && !p.leadSources.length) delete p.leadSources;
  return saveProjects(list) ? p : null;
}

function newProjectRecord(data){
  const now=nowISO();
  return normalizeProject({...data,id:uid("crm"),createdAt:now,updatedAt:now});
}

function taskProgress(project, stage){
  const groups=TASK_GROUPS.filter(g=>g.stage===stage).map(g=>g.key);
  const tasks=project.tasks.filter(t=>groups.includes(t.group));
  return {done:tasks.filter(t=>t.done).length,total:tasks.length};
}

/* ---------- Estimate ↔ CRM ---------- */

// For an estimate with options, the furthest option counts (one signed option = quote accepted).
function prospectStatusForEstimate(est){
  if(!est) return "needs_action";
  const statuses=(est.optionGroup ? estimateOptions(est) : [est]).map(e=>e.status);
  if(statuses.includes("accepted")) return "quote_accepted";
  if(statuses.includes("sent")) return "quote_sent";
  return "needs_action";
}

// Called when a linked estimate is saved: the project takes its number and total.
// The project's total for its estimate. Options of one offer are signed independently: when the
// client signed several, the project's total is the sum of the signed options.
// Accepted change orders (js/changeorders.js) are added to it.
function projectTotalFor(est){
  const s=contractSummary(est);
  return s ? s.contract : baseContractTotal(est);
}

// The agreed estimate alone, without change orders.
function baseContractTotal(est){
  if(!est.optionGroup || est.status!=="accepted") return est.customerTotal;
  const signed=estimateOptions(est).filter(o=>o.status==="accepted");
  return signed.length>1 ? round2(signed.reduce((t,o)=>t+amount(o.customerTotal),0)) : est.customerTotal;
}

function linkProjectToEstimate(projectId, est){
  const list=loadProjects();
  const p=list.find(x=>x.id===projectId);
  if(!p) return false;
  // One project per estimate: any other project pointing at it is unlinked.
  list.forEach(other=>{
    if(other.id!==p.id && other.estimateId===est.id) Object.assign(other,{estimateId:null,estimateNumber:"",estimateTotal:0});
  });
  Object.assign(p,{
    estimateId:est.id,
    estimateNumber:est.estimateNumber,
    estimateTotal:projectTotalFor(est),
    clientName:p.clientName || est.clientName,
    clientEmail:p.clientEmail || est.clientEmail,
    clientPhone:p.clientPhone || est.clientPhone,
    updatedAt:nowISO()
  });
  // The address saved last is copied over (see addressSyncUpdate for the rule).
  const addr=addressSyncUpdate(est,p);
  const blocked=!!(addr && addr.blocked);
  if(addr && !addr.blocked) Object.assign(p,addr);
  return saveProjects(list) ? {saved:true,addressBlocked:blocked} : false;
}

// After a CRM project is saved: copy its address to the linked estimate (same rule).
function syncAddressToEstimate(project){
  if(!project || !project.estimateId) return;
  const est=getEstimate(project.estimateId);
  if(!est) return;
  const addr=addressSyncUpdate(project,est);
  if(!addr) return;
  if(addr.blocked){
    showToast("The linked estimate keeps its verified address. Verify this address to update both.");
    return;
  }
  updateEstimate(est.id,{...addr,updatedAt:nowISO()});
  if(BUILDER.id===est.id){
    if(hasUnsavedChanges()){
      showToast("Address saved. The estimate open in the builder has unsaved changes, so its address was not refreshed there.");
    }else{
      BUILDER_ADDRESS.setData(addr);
      markClean();
    }
  }
}

function unlinkEstimateFromProjects(estimateId){
  const list=loadProjects();
  let changed=false;
  const touched=[];
  list.forEach(p=>{
    if(p.estimateId===estimateId){
      Object.assign(p,{estimateId:null,estimateNumber:"",estimateTotal:0,updatedAt:nowISO()});
      changed=true;
      touched.push(p.id);
    }
  });
  if(changed && saveProjects(list)) touched.forEach(promoteNextEstimate); // another estimate of the project takes over
}

// After an estimate's status changes, its CRM project follows:
// - a lead whose estimate is sent or accepted becomes a prospect ("Quote sent" / "Quote accepted");
// - a prospect's quote status follows the estimate (back to Draft or declined: "needs action").
// Projects further on (Client / Job and later) are never moved back.
function syncProjectFromEstimateStatus(est){
  if(isChangeOrder(est)) return;
  let p=loadProjects().find(x=>x.id===est.crmProjectId || x.estimateId===est.id);
  if(!p) return;
  // Another estimate of the project was accepted while the main one is not: it becomes the main one.
  if(est.status==="accepted" && !isMainEstimate(p,est)){
    const main=getEstimate(p.estimateId);
    if(!main || !estimateIsAgreed(main)){ makeMainEstimate(p.id,est.id); p=getProject(p.id); }
  }
  // The project's quote status: the furthest of this estimate and the main one.
  const rank=["needs_action","quote_sent","quote_accepted"];
  const main=p.estimateId && p.estimateId!==est.id ? getEstimate(p.estimateId) : null;
  const prospectStatus=[prospectStatusForEstimate(est), main ? prospectStatusForEstimate(main) : "needs_action"]
    .sort((a,b)=>rank.indexOf(b)-rank.indexOf(a))[0];
  if(p.stage==="lead" && prospectStatus!=="needs_action") updateProject(p.id,{stage:"prospect",prospectStatus});
  else if(p.stage==="prospect" && p.prospectStatus!==prospectStatus) updateProject(p.id,{prospectStatus});
}

// From a saved estimate: opens its CRM project, or creates one. Never creates duplicates.
function createOrOpenCrmFromEstimate(estimateId){
  const est=getEstimate(estimateId);
  if(!est) return;
  // A change order opens the project of its original estimate (it never becomes the project's estimate).
  if(isChangeOrder(est)){
    const parent=changeOrderParent(est);
    const project=getProject(est.crmProjectId) || projectForEstimate(parent);
    if(project){ showPage("crm"); openProjectModal(project.id); return; }
    if(parent) return createOrOpenCrmFromEstimate(parent.id);
    alert("This change order has no CRM project: its original estimate was deleted.");
    return;
  }
  const list=loadProjects();
  let project=list.find(p=>p.id===est.crmProjectId) || list.find(p=>p.estimateId===est.id);
  let created=false;

  if(!project){
    const quoted=est.status==="sent" || est.status==="accepted";
    project=newProjectRecord({
      clientName:est.clientName,
      clientEmail:est.clientEmail,
      clientPhone:est.clientPhone,
      ...normalizeAddressFields(est),
      estimateId:est.id,
      estimateNumber:est.estimateNumber,
      estimateTotal:projectTotalFor(est), // with its approved change orders
      stage:quoted ? "prospect" : "lead",
      prospectStatus:prospectStatusForEstimate(est)
    });
    list.push(project);
    if(!saveProjects(list)) return;
    created=true;
  }else if(project.estimateId!==est.id){
    linkProjectToEstimate(project.id,est);
  }

  if(est.crmProjectId!==project.id) updateEstimate(est.id,{crmProjectId:project.id});
  if(BUILDER.id===est.id) BUILDER.crmProjectId=project.id;

  updateBuilderMeta();
  renderSavedEstimates();
  showPage("crm");
  openProjectModal(project.id);
  if(created) showToast(`CRM project created in ${stageLabel(project.stage)}.`);
}

// From a CRM project: opens its estimate, or starts a new one pre-filled with the client.
// {fresh:true} (Projects tab, "+ Another estimate"): always a new estimate for this project; the
// project's main estimate stays as it is.
function createEstimateFromProject(projectId, opts={}){
  const p=getProject(projectId);
  if(!p) return;
  if(!opts.fresh && p.estimateId && getEstimate(p.estimateId)){
    openProjectEstimate(projectId);
    return;
  }
  if(!confirmDiscardChanges()) return;
  closeModal("projectModal");
  newEstimate({
    clientName:p.clientName,
    clientEmail:p.clientEmail,
    clientPhone:p.clientPhone,
    address:p.address,
    addressFields:normalizeAddressFields(p),
    crmProjectId:p.id
  });
  showPage("builder");
  showToast(opts.fresh && p.estimateId ? `New estimate for project "${projectTitle(p)}". The main estimate (${p.estimateNumber}) is kept.`
    : "New estimate for this CRM project. Add services and press Save Estimate.");
}

function openProjectEstimate(projectId){
  const p=getProject(projectId);
  if(p && p.estimateId && getEstimate(p.estimateId)){
    closeModal("projectModal");
    openEstimate(p.estimateId);
  }
}

/* ---------- Moving through the pipeline ---------- */

function moveProject(id, stage){
  const p=getProject(id);
  if(!p || !CRM_STAGE_KEYS.includes(stage)) return;
  const changes={stage};

  if(stage==="prospect" && p.stage==="lead"){
    changes.prospectStatus=prospectStatusForEstimate(getEstimate(p.estimateId));
  }
  if(stage==="started" && (!p.scheduledDate || !p.assignedTechnician)){
    if(!confirm("This job has no scheduled date or assigned technician yet. Start the project anyway?")) return;
  }
  if(stage==="completed"){
    const pr=taskProgress(p,"started");
    if(pr.done<pr.total && !confirm(`Only ${pr.done} of ${pr.total} project tasks are completed. Move to Project Completed anyway?`)) return;
  }
  if(stage==="followup"){
    const pr=taskProgress(p,"completed");
    if(pr.done<pr.total && !confirm(`Only ${pr.done} of ${pr.total} completion tasks are done. Move to Follow-up anyway?`)) return;
  }

  updateProject(id,changes);
  renderCrmBoard();
  updateBuilderMeta();
  showToast(`Moved to ${stageLabel(stage)}.`);
  if(stage==="started") setTimeout(()=>offerWorkAuthorization(id),50);
  // The estimate visit goes into the calendar: ask for its date and time.
  if(stage==="prospect" && !p.estimateVisitDate && SETTINGS.calendarEnabled==="on") setTimeout(()=>openEstimateVisitModal(id),50);
}

function setTask(id, key, done){
  const p=getProject(id);
  if(!p) return;
  const tasks=p.tasks.map(t=>t.key===key ? {...t,done} : t);
  const updated=updateProject(id,{tasks});
  renderCrmBoard();
  if(updated && updated.stage==="completed"){
    const pr=taskProgress(updated,"completed");
    if(pr.done===pr.total) showToast("All completion tasks done. Ready to move to Follow-up.");
  }
}

function setFollowUpCompleted(id, completed){
  updateProject(id,{followUpCompleted:completed});
  renderCrmBoard();
  showToast(completed ? "Follow-up completed." : "Follow-up reopened.");
}

function deleteProject(id){
  const p=getProject(id);
  if(!p) return false;
  if(typeof cloudDeleteRefused==="function" && cloudDeleteRefused()) return false;
  if(!confirm(`Delete CRM project for ${p.clientName || p.address || "this client"}? The linked estimate is kept.`)) return false;
  if(!saveProjects(loadProjects().filter(x=>x.id!==id))) return false;
  queueCalendarRemoval(p);
  // With shared cloud data the project can come back (e.g. changed by someone else meanwhile),
  // so its photos stay on this device; without a cloud they are deleted with the project.
  if(!(typeof cloudActive==="function" && cloudActive())){
    deleteOwnerPhotos("project",id);
    deleteFinanceAttachmentsOfProject(id).catch(()=>{});
  }

  const estimates=loadEstimates();
  let changed=false;
  estimates.forEach(e=>{ if(e.crmProjectId===id){ e.crmProjectId=null; changed=true; } });
  if(changed) saveEstimates(estimates);
  if(BUILDER.crmProjectId===id) BUILDER.crmProjectId=null;

  closeModal("projectModal");
  updateBuilderMeta();
  renderCrmBoard();
  renderSavedEstimates();
  showToast("CRM project deleted.");
  return true;
}

/* ---------- Board ---------- */

function renderChecklist(p, stage, context){
  const groups=TASK_GROUPS.filter(g=>g.stage===stage);
  return groups.map(g=>`
    <div class="checklist-group">
      <div class="checklist-title">${escapeHtml(g.label)}</div>
      ${p.tasks.filter(t=>t.group===g.key).map(t=>`
        <label class="check">
          <input type="checkbox" data-action="${context}" data-task="${t.key}" ${t.done?"checked":""}>
          <span>${escapeHtml(t.label)}</span>
        </label>`).join("")}
    </div>`).join("");
}

function progressBar(pr){
  const pct=pr.total ? Math.round(pr.done/pr.total*100) : 0;
  return `<div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
    <div class="progress-text"><b>${pr.done} / ${pr.total}</b> completed</div>`;
}

function renderCard(p){
  const btn=(action,label,cls="btn-light")=>`<button class="btn ${cls} btn-sm" data-action="${action}">${label}</button>`;
  const hasEstimate=p.estimateId && getEstimate(p.estimateId);
  const estimateLine=hasEstimate
    ? `<button class="kcard-estimate" data-action="open-estimate">📄 ${escapeHtml(p.estimateNumber)} · <b>${money(p.estimateTotal)}</b></button>`+changeOrdersCardLine(hasEstimate)
    : `<div class="kcard-line muted">No estimate yet</div>`;
  const coBtn=hasEstimate ? btn("change-order","+ Change Order") : "";
  const photoBadge=`<button type="button" class="kcard-photos" data-action="photos" data-photo-badge hidden></button>`;

  let body="", actions="";
  const inv=projectInvoice(p);
  const invoiceBtn=btn("invoice",inv ? `🧾 ${escapeHtml(inv.invoiceNumber)} · ${escapeHtml(invoicePaymentStatus(inv).label)}` : "Make Invoice");
  switch(p.stage){
    case "lead":
      body=`${p.clientEmail?`<div class="kcard-line">✉ ${escapeHtml(p.clientEmail)}</div>`:""}
        ${p.clientPhone?`<div class="kcard-line">☎ ${escapeHtml(p.clientPhone)}</div>`:""}
        <div class="kcard-line muted">Created ${escapeHtml(formatDate(p.createdAt.slice(0,10)))}</div>`;
      actions=btn("open","Open")+btn("edit","Edit")+btn("estimate",hasEstimate?"Open Estimate":"Create Estimate")
        +btn("to-prospect","Move to Prospect","btn-primary");
      break;
    case "prospect":
      body=`<div class="kcard-line">📋 Estimate visit: ${p.estimateVisitDate?escapeHtml(estimateVisitText(p)):`<span class="muted">not set</span>`} ${calendarBadgeHtml(p,"estimate")}</div>
        <select class="kcard-select" data-action="prospect-status" aria-label="Prospect status">
          ${PROSPECT_STATUSES.map(s=>`<option value="${s.key}" ${s.key===p.prospectStatus?"selected":""}>${s.label}</option>`).join("")}
        </select>`;
      actions=btn("open","Open")+btn("edit","Edit")+btn("to-job","Move to Client / Job","btn-primary");
      break;
    case "job":
      body=`<div class="kcard-line">📅 ${p.scheduledDate?escapeHtml(projectStartText(p)):`<span class="muted">Not scheduled</span>`} ${calendarBadgeHtml(p)}</div>
        <div class="kcard-line">👷 ${p.assignedTechnician?escapeHtml(p.assignedTechnician):`<span class="muted">No technician</span>`}</div>
        ${p.notes?`<div class="kcard-notes">${escapeHtml(p.notes)}</div>`:""}`;
      actions=btn("schedule","Schedule Job")+btn("assign","Assign Technician")+btn("open","Open")+coBtn
        +btn("to-started","Move to Start Project","btn-primary");
      break;
    case "started":
      body=progressBar(taskProgress(p,"started"))+renderChecklist(p,"started","task");
      actions=btn("open","Open")+(signServiceUrl()?btn("sign-wa","✍ Work Authorization"):"")+coBtn+btn("to-completed","Move to Completed","btn-primary");
      break;
    case "completed": {
      const pr=taskProgress(p,"completed");
      body=progressBar(pr)+renderChecklist(p,"completed","task");
      actions=invoiceBtn+(signServiceUrl()?btn("sign-completion","✍ Completion Certificate"):"")+btn("open","Open")+btn("to-followup","Move to Follow-up",pr.done===pr.total?"btn-primary":"btn-light");
      break;
    }
    case "followup":
      body=`<div class="kcard-line">📅 ${p.followUpDate?escapeHtml(formatDate(p.followUpDate)):`<span class="muted">No follow-up date</span>`}</div>
        <div class="kcard-line">${escapeHtml(followUpTypeLabel(p.followUpType))}</div>
        ${p.followUpNotes?`<div class="kcard-notes">${escapeHtml(p.followUpNotes)}</div>`:""}
        <span class="status-badge ${p.followUpCompleted?"status-completed":"status-draft"}">${p.followUpCompleted?"Completed":"Open"}</span>`;
      actions=(p.followUpCompleted ? btn("reopen-followup","Reopen") : btn("complete-followup","Complete Follow-up","btn-primary"))
        +btn("open","Open")+invoiceBtn;
      break;
  }

  return `
    <article class="kcard ${p.stage==="followup"&&p.followUpCompleted?"kcard-done":""} ${p.canceled?"kcard-canceled":""}" data-id="${escapeHtml(p.id)}">
      <div class="kcard-top">
        <div class="kcard-title">${escapeHtml(p.clientName || p.address || "Unnamed client")}${leadSourceBadgesHtml(p)}</div>
        <button type="button" class="kcard-delete" data-action="delete" title="Delete" aria-label="Delete ${escapeHtml(p.clientName || p.address || "project")}">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z"/></svg>
        </button>
      </div>
      ${p.projectName ? `<div class="kcard-project">📁 ${escapeHtml(p.projectName)}</div>` : ""}
      ${(CRM_CLIENT_COUNTS[p.client_id] || 0)>1 ? `<button type="button" class="kcard-projects" data-action="projects" title="All projects of this customer">👤 ${CRM_CLIENT_COUNTS[p.client_id]} projects of this customer</button>` : ""}
      ${p.canceled ? `<div class="kcard-line"><span class="status-badge status-rejected">Canceled</span></div>` : ""}
      ${p.address && p.clientName ? `<div class="kcard-line muted">${escapeHtml(p.address)}</div>` : ""}
      <div class="kcard-address">${addressBadgeHtml(p)}${hasCoordinates(p)?`<button type="button" class="btn-link" data-action="map">Open in Google Maps</button>`:""}</div>
      ${estimateLine}
      ${photoBadge}
      ${signBadgesHtml(p)}
      <div class="kcard-pay">
        <select class="kcard-select pay-${p.paymentStatus}" data-action="payment-status" aria-label="Payment status">
          ${PAYMENT_STATUSES.map(s=>`<option value="${s.key}" ${s.key===p.paymentStatus?"selected":""}>💵 ${s.label}</option>`).join("")}
        </select>
        <select class="kcard-select kcard-month${p.workMonth?" month-set":""}" data-action="work-month" aria-label="Month this project counts in" title="The month this project counts in on the Financials page">
          ${workMonthOptionsHtml(p.workMonth || "","📅 Month: not set","📅 ")}
        </select>
      </div>
      ${p.materials.length ? `<button type="button" class="kcard-materials" data-action="materials">🧱 Materials <b>${money(materialsTotal(p.materials))}</b>${p.estimateTotal?` · left ${money(p.estimateTotal-materialsTotal(p.materials))}`:""}</button>` : ""}
      ${financeCardLine(p)}
      ${body}
      <div class="kcard-actions">${actions}</div>
    </article>`;
}

// Shows "📷 N" on cards that have photos (filled in after the board is drawn).
async function fillCrmPhotoCounts(){
  let counts={};
  try{ counts=await photoCountsByOwner(); }catch(e){ return; }
  document.querySelectorAll("#crmBoard .kcard").forEach(card=>{
    const n=counts[photoOwner("project",card.dataset.id)]||0;
    const badge=card.querySelector("[data-photo-badge]");
    if(!badge) return;
    badge.hidden=!n;
    badge.textContent=`📷 ${n} photo${n===1?"":"s"}`;
  });
}

// The lead's sources: the ticked ones, plus "B" when the customer has 2+ projects in the CRM.
function projectLeadSources(p){
  const set=new Set(p.leadSources || []);
  if((CRM_CLIENT_COUNTS[p.client_id] || 0)>1) set.add("B");
  return LEAD_SOURCE_KEYS.filter(k=>set.has(k));
}
function leadSourceBadgesHtml(p){
  const list=projectLeadSources(p);
  if(!list.length) return "";
  return ` <span class="lead-sources">${list.map(k=>`<span class="lead-src lead-src-${k.toLowerCase()}" title="${escapeHtml(leadSourceLabel(k))}">${escapeHtml(k)}</span>`).join("")}</span>`;
}

// The source filter above the board: all, one source, or leads with no source yet.
function sourceFilterOptions(all, current){
  const n=k=>all.filter(p=>k==="none" ? !projectLeadSources(p).length : projectLeadSources(p).includes(k)).length;
  return `<option value="all">All sources</option>`
    +LEAD_SOURCES.map(s=>`<option value="${s.key}"${s.key===current?" selected":""}>${s.key} · ${escapeHtml(s.label)} (${n(s.key)})</option>`).join("")
    +`<option value="none"${current==="none"?" selected":""}>No source (${n("none")})</option>`;
}
// The month filter above the board: all, one month, or projects with no month yet.
function monthFilterOptions(all, current){
  const used=[...new Set(all.map(p=>p.workMonth).filter(Boolean))].sort().reverse();
  if(current && WORK_MONTH_RE.test(current) && !used.includes(current)) used.unshift(current);
  const n=k=>all.filter(p=>k==="none" ? !p.workMonth : p.workMonth===k).length;
  return `<option value="all">All months</option>`
    +used.map(k=>`<option value="${k}"${k===current?" selected":""}>📅 ${escapeHtml(workMonthLabel(k))} (${n(k)})</option>`).join("")
    +`<option value="none"${current==="none"?" selected":""}>No month (${n("none")})</option>`;
}
function matchesMonthFilter(p, filter){
  if(!filter || filter==="all") return true;
  return filter==="none" ? !p.workMonth : p.workMonth===filter;
}

function matchesSourceFilter(p, filter){
  if(!filter || filter==="all") return true;
  const list=projectLeadSources(p);
  return filter==="none" ? !list.length : list.includes(filter);
}

// Projects per customer (client_id), for "👤 N projects of this customer" on the cards.
let CRM_CLIENT_COUNTS = {};

// The stage shown on phones (one column at a time). Kept while the board re-renders.
let CRM_MOBILE_STAGE = "lead";

function selectCrmMobileStage(stage){
  if(!CRM_STAGE_KEYS.includes(stage)) return;
  CRM_MOBILE_STAGE=stage;
  document.querySelectorAll("#crmStageTabs .kanban-tab").forEach(t=>t.setAttribute("aria-selected",String(t.dataset.stage===stage)));
  document.querySelectorAll("#crmBoard .kanban-col").forEach(c=>c.classList.toggle("mobile-active",c.dataset.stage===stage));
  const tab=document.querySelector(`#crmStageTabs .kanban-tab[data-stage="${stage}"]`);
  const bar=$("crmStageTabs");
  if(tab && bar.scrollWidth>bar.clientWidth){
    const box=bar.getBoundingClientRect(), t=tab.getBoundingClientRect();
    bar.scrollLeft+=(t.left-box.left)-(box.width-t.width)/2;
  }
}

function renderCrmBoard(){
  refreshSignatures();
  const query=$("crmSearch").value.trim().toLowerCase();
  const all=loadProjects();
  CRM_CLIENT_COUNTS={};
  for(const p of all) if(p.client_id) CRM_CLIENT_COUNTS[p.client_id]=(CRM_CLIENT_COUNTS[p.client_id] || 0)+1;
  const addressFilter=$("crmAddressFilter").value;
  $("crmAddressFilter").innerHTML=addressFilterOptions(all,addressFilter);
  const folder=$("crmFolder").value || "";
  const sourceFilter=$("crmSourceFilter").value || "all";
  $("crmSourceFilter").innerHTML=sourceFilterOptions(all.filter(p=>folder==="all" || p.folder===folder),sourceFilter);
  const monthFilter=$("crmMonthFilter").value || "all";
  $("crmMonthFilter").innerHTML=monthFilterOptions(all.filter(p=>folder==="all" || p.folder===folder),monthFilter);
  $("crmFolder").innerHTML=CRM_FOLDERS.map(f=>`<option value="${f.key}"${f.key===folder?" selected":""}>${escapeHtml(f.label)} (${all.filter(p=>p.folder===f.key).length})</option>`).join("")+
    `<option value="all"${folder==="all"?" selected":""}>All leads (${all.length})</option>`;
  const projects=all
    .filter(p=>folder==="all" || p.folder===folder)
    .filter(p=>matchesAddressFilter(p,addressFilter))
    .filter(p=>matchesSourceFilter(p,sourceFilter))
    .filter(p=>matchesMonthFilter(p,monthFilter))
    .filter(p=>!query || [p.clientName,p.clientEmail,p.clientPhone,p.address,p.estimateNumber,p.projectName].some(v=>v.toLowerCase().includes(query)))
    .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));

  // Phones show one stage at a time, picked with the stage tabs (see .kanban-tabs in styles.css).
  if(!CRM_STAGE_KEYS.includes(CRM_MOBILE_STAGE)) CRM_MOBILE_STAGE=CRM_STAGES[0].key;
  $("crmStageTabs").innerHTML=CRM_STAGES.map(st=>{
    const n=projects.filter(p=>p.stage===st.key).length;
    const on=st.key===CRM_MOBILE_STAGE;
    return `<button type="button" role="tab" class="kanban-tab" data-stage="${st.key}" aria-selected="${on}">${escapeHtml(st.label)} <span class="kanban-tab-count">${n}</span></button>`;
  }).join("");
  $("crmBoard").innerHTML=CRM_STAGES.map(st=>{
    const cards=projects.filter(p=>p.stage===st.key);
    return `
      <div class="kanban-col${st.key===CRM_MOBILE_STAGE?" mobile-active":""}" data-stage="${st.key}">
        <div class="kanban-head"><span>${st.label}</span><span class="kanban-count">${cards.length}</span></div>
        <div class="kanban-cards">${cards.map(renderCard).join("") || `<div class="kanban-empty">No projects</div>`}</div>
      </div>`;
  }).join("");
  fillCrmPhotoCounts();
  renderLeadPage(); // a lead opened by its link shows the change too
}

function handleCrmBoard(event){
  const el=event.target.closest("[data-action]");
  const id=el?.closest(".kcard")?.dataset.id;
  if(!id) return;
  const action=el.dataset.action;

  if(event.type==="change"){
    if(action==="prospect-status"){ updateProject(id,{prospectStatus:el.value}); renderCrmBoard(); }
    else if(action==="payment-status"){ updateProject(id,{paymentStatus:el.value}); renderCrmBoard(); }
    else if(action==="work-month"){ updateProject(id,{workMonth:el.value}); renderCrmBoard(); showToast(el.value ? `Counted in ${workMonthLabel(el.value)} on the Financials page.` : "Month removed."); }
    else if(action==="task") setTask(id,el.dataset.task,el.checked);
    return;
  }
  if(action==="prospect-status" || action==="payment-status" || action==="work-month" || action==="task") return;

  ({
    open:()=>openProjectModal(id),
    map:()=>openAddressMap(getProject(id)),
    photos:()=>{ openProjectModal(id); $("pmPhotos").scrollIntoView({block:"center"}); },
    materials:()=>openProjectModal(id,"finance:materials"),
    finance:()=>openProjectModal(id,"finance"),
    projects:()=>openProjectModal(id,"projects"),
    edit:()=>openProjectModal(id,"pmClientName"),
    estimate:()=>createEstimateFromProject(id),
    "open-estimate":()=>openProjectEstimate(id),
    invoice:()=>createOrOpenInvoiceForProject(id),
    "change-order":()=>{ const p=getProject(id); if(p && p.estimateId) createChangeOrder(p.estimateId); },
    "to-prospect":()=>moveProject(id,"prospect"),
    "to-job":()=>moveProject(id,"job"),
    "to-started":()=>moveProject(id,"started"),
    "to-completed":()=>moveProject(id,"completed"),
    "to-followup":()=>moveProject(id,"followup"),
    "sign-wa":()=>sendProjectDocument(id,"work_authorization"),
    "sign-completion":()=>sendProjectDocument(id,"completion"),
    schedule:()=>openProjectModal(id,"pmScheduledDate"),
    assign:()=>openProjectModal(id,"pmTechnician"),
    "complete-followup":()=>setFollowUpCompleted(id,true),
    "reopen-followup":()=>setFollowUpCompleted(id,false),
    delete:()=>deleteProject(id)
  })[action]?.();
}

/* ---------- Project modal (open / edit / new lead) ---------- */

// prefill (new project only): {clientId, propertyId} when started from a client's property.
function openProjectModal(id, focusField, prefill){
  const p=id ? getProject(id) : newProjectRecord({stage:"lead"});
  if(!p) return;
  EDITING_PROJECT_ID=id ? p.id : null;

  $("projectModalTitle").textContent=id ? (p.clientName || p.address || "CRM Project")+(p.projectName ? ` · ${p.projectName}` : "") : "New Lead";
  $("pmClientName").value=p.clientName;
  $("pmProjectName").value=p.projectName;
  $("pmProjectDesc").value=p.projectDescription;
  const siblings=id ? customerProjects(p).length : 1;
  $("pmTabProjects").textContent=`📁 Projects${id ? ` (${siblings})` : ""}`;
  $("pmOtherProjects").innerHTML=id ? (siblings>1
    ? `This customer has ${siblings} projects. <button type="button" class="btn-link" data-pm-action="projects">See all projects</button>`
    : `<button type="button" class="btn-link" data-pm-action="projects">+ Add another project for this customer</button>`) : "";
  $("pmClientEmail").value=p.clientEmail;
  $("pmClientPhone").value=p.clientPhone;
  PROJECT_ADDRESS.setData(p);
  $("pmStage").value=p.stage;
  $("pmFolder").value=p.folder;
  LEAD_SOURCE_KEYS.forEach(k=>{ $("pmSrc_"+k).checked=(p.leadSources || []).includes(k); });
  $("pmProspectStatus").value=p.prospectStatus;
  $("pmPaymentStatus").value=p.paymentStatus;
  $("pmWorkMonth").innerHTML=workMonthOptionsHtml(p.workMonth || "","Not set");
  PM_JOB_TOTAL=p.estimateTotal;
  updateMaterialTotals(p.materials);
  $("pmScheduledDate").value=p.scheduledDate;
  $("pmScheduledTime").value=p.scheduledTime;
  $("pmScheduledEnd").value=p.scheduledEndDate;
  $("pmTechnician").value=p.assignedTechnician;
  $("pmCanceled").checked=p.canceled;
  $("pmVisitDate").value=p.estimateVisitDate;
  $("pmVisitTime").value=p.estimateVisitTime;
  $("pmCalendar").innerHTML=calendarStatusHtml(p);
  $("pmNotes").value=p.notes;
  $("pmFollowUpDate").value=p.followUpDate;
  $("pmFollowUpType").value=p.followUpType;
  $("pmFollowUpNotes").value=p.followUpNotes;
  $("pmFollowUpCompleted").checked=p.followUpCompleted;

  const started=taskProgress(p,"started"), completed=taskProgress(p,"completed");
  $("pmStartedProgress").textContent=`${started.done} / ${started.total} completed`;
  $("pmCompletedProgress").textContent=`${completed.done} / ${completed.total} completed`;
  $("pmStartedTasks").innerHTML=renderChecklist(p,"started","pm-task");
  $("pmCompletedTasks").innerHTML=renderChecklist(p,"completed","pm-task");

  const est=p.estimateId ? getEstimate(p.estimateId) : null;
  const pInvoices=id ? invoicesForProject(p.id) : [];
  const more=id ? projectEstimates(p).list.filter(e=>!isMainEstimate(p,e)).length : 0;
  $("pmEstimate").innerHTML=(est
    ? projectEstimateHtml(p,est,!est.legacy)
      +(!invoiceForEstimate(est.id) && !est.legacy ? `<div class="btn-row"><button class="btn btn-light btn-sm" data-pm-action="make-invoice">🧾 Make Invoice</button></div>` : "")
    : `<div class="muted">No estimate linked.</div>
       ${id?`<button class="btn btn-light btn-sm" data-pm-action="create-estimate">Create Estimate</button>`:`<div class="small">Save the lead first, then create an estimate.</div>`}`)
    +(id && (est || more) ? `<div class="pm-more-est small">${more ? `${more} more estimate${more===1?"":"s"} in this project. <button type="button" class="btn-link" data-pm-action="projects">See all</button> · ` : ""}<button type="button" class="btn-link" data-pm-action="create-estimate-new">+ Create another estimate</button></div>` : "")
    +(pInvoices.length ? `<div class="pm-invoices"><div class="small"><b>Invoices</b></div>${invoiceRowsHtml(pInvoices,"data-pm-invoice")}</div>` : "");
  $("pmDelete").hidden=!id;
  preparePmClient(p,id ? null : prefill);
  setPhotoGalleryOwner($("pmPhotos"),"project",id ? p.id : "","Save the lead first, then add photos.");
  renderProjectHistory(id ? p.id : "");

  openModal("projectModal");
  PM_SNAPSHOT=pmFormSnapshot(); // to warn about unsaved changes before switching to another project
  // "finance" / "finance:<section>" opens the Financial Dashboard tab (at that section).
  if(focusField && String(focusField).startsWith("finance")){
    showProjectTab("finance",String(focusField).split(":")[1] || "");
    return;
  }
  if(focusField==="projects"){ showProjectTab("projects"); return; }
  showProjectTab("details");
  (focusField ? $(focusField) : $("pmClientName")).focus();
}

/* ---------- Materials (project modal) ----------
   Materials are added, edited and deleted in the Financial Dashboard tab (js/finance.js), which
   saves each purchase right away. The Project tab shows their summary. */

let PM_JOB_TOTAL = 0;

function updateMaterialTotals(list){
  const total=materialsTotal(list || []);
  $("pmMaterialsTotal").textContent=money(total);
  $("pmMaterialsCount").textContent=`${(list || []).length} purchase${(list || []).length===1?"":"s"}`;
  $("pmMaterialsJob").textContent=PM_JOB_TOTAL ? money(PM_JOB_TOTAL) : "No estimate";
  $("pmMaterialsLeft").textContent=PM_JOB_TOTAL ? money(PM_JOB_TOTAL-total) : "—";
}

function readProjectChecklist(){
  const done=new Set([...document.querySelectorAll('#projectModal input[data-action="pm-task"]:checked')].map(el=>el.dataset.task));
  return TASK_TEMPLATE.map(t=>({...t,done:done.has(t.key)}));
}

function saveProjectForm(){
  const data={
    clientName:$("pmClientName").value.trim(),
    clientEmail:$("pmClientEmail").value.trim(),
    clientPhone:$("pmClientPhone").value.trim(),
    projectName:$("pmProjectName").value.trim(),
    projectDescription:$("pmProjectDesc").value.trim(),
    ...PROJECT_ADDRESS.getData(),
    stage:$("pmStage").value,
    folder:$("pmFolder").value,
    leadSources:LEAD_SOURCE_KEYS.filter(k=>$("pmSrc_"+k).checked),
    prospectStatus:$("pmProspectStatus").value,
    paymentStatus:$("pmPaymentStatus").value,
    workMonth:$("pmWorkMonth").value,
    scheduledDate:$("pmScheduledDate").value,
    scheduledTime:$("pmScheduledTime").value,
    scheduledEndDate:$("pmScheduledEnd").value,
    canceled:$("pmCanceled").checked,
    estimateVisitDate:$("pmVisitDate").value,
    estimateVisitTime:$("pmVisitTime").value,
    assignedTechnician:$("pmTechnician").value.trim(),
    notes:$("pmNotes").value.trim(),
    tasks:readProjectChecklist(),
    followUpDate:$("pmFollowUpDate").value,
    followUpType:$("pmFollowUpType").value,
    followUpNotes:$("pmFollowUpNotes").value.trim(),
    followUpCompleted:$("pmFollowUpCompleted").checked
  };
  if(data.scheduledEndDate && !data.scheduledDate){
    alert("Please enter the scheduled start date, or clear the end date.");
    $("pmScheduledDate").focus();
    return;
  }
  if(data.scheduledEndDate && data.scheduledEndDate<data.scheduledDate){
    alert("The end date is before the scheduled start date.");
    $("pmScheduledEnd").focus();
    return;
  }
  if(!data.clientName && !data.address){
    alert("Please enter at least a Client Name or an Address.");
    $("pmClientName").focus();
    return;
  }
  // Client → property: the project is saved with both (a new client / address is created once).
  const links=projectLinksFromForm(data);
  if(links.error){ alert(links.error); return; }
  data.client_id=links.client_id;
  data.propertyId=links.propertyId;

  // Lead → Prospect in the stage list: the quote status comes from the estimate, as with the
  // card's "Move to Prospect" button, unless it was changed in the form.
  const current=EDITING_PROJECT_ID ? getProject(EDITING_PROJECT_ID) : null;
  if(current && current.stage==="lead" && data.stage==="prospect" && data.prospectStatus===current.prospectStatus){
    data.prospectStatus=prospectStatusForEstimate(getEstimate(current.estimateId));
  }

  let saved;
  if(EDITING_PROJECT_ID){
    saved=updateProject(EDITING_PROJECT_ID,data);
    if(!saved) return;
  }else{
    saved=newProjectRecord(data);
    const list=loadProjects();
    list.push(saved);
    if(!saveProjects(list)) return;
  }
  syncAddressToEstimate(saved);
  closeModal("projectModal");
  renderCrmBoard();
  updateBuilderMeta();
  showToast(EDITING_PROJECT_ID ? "CRM project saved." : "Lead added.");
}

function handleProjectModalClick(event){
  const invBtn=event.target.closest("[data-pm-invoice]");
  if(invBtn){ closeModal("projectModal"); openInvoiceEditor(invBtn.dataset.pmInvoice); return; }
  const el=event.target.closest("[data-pm-action]");
  if(!el || !EDITING_PROJECT_ID) return;
  if(el.dataset.pmAction==="open-estimate") openProjectEstimate(EDITING_PROJECT_ID);
  else if(el.dataset.pmAction==="create-estimate") createEstimateFromProject(EDITING_PROJECT_ID);
  else if(el.dataset.pmAction==="create-estimate-new"){ if(confirmLeavePmForm()) createEstimateFromProject(EDITING_PROJECT_ID,{fresh:true}); }
  else if(el.dataset.pmAction==="projects") showProjectTab("projects");
  else if(el.dataset.pmAction==="create-co"){ const p=getProject(EDITING_PROJECT_ID); if(p && p.estimateId) createChangeOrder(p.estimateId); }
  else if(el.dataset.pmAction==="make-invoice"){ const p=getProject(EDITING_PROJECT_ID); if(p && p.estimateId){ closeModal("projectModal"); if(!makeInvoiceForEstimate(p.estimateId)) openProjectModal(p.id); } }
  else if(el.dataset.pmAction==="open-co"){ closeModal("projectModal"); openEstimate(el.dataset.id); }
  else if(el.dataset.pmAction==="calendar-sync") syncProjectCalendarNow(EDITING_PROJECT_ID);
  else if(el.dataset.pmAction==="open-materials") showProjectTab("finance","materials");
}

function handleProjectModalChange(event){
  if(event.target.dataset.action!=="pm-task") return;
  const tasks=readProjectChecklist();
  const count=group=>{
    const keys=TASK_GROUPS.filter(g=>g.stage===group).map(g=>g.key);
    const list=tasks.filter(t=>keys.includes(t.group));
    return `${list.filter(t=>t.done).length} / ${list.length} completed`;
  };
  $("pmStartedProgress").textContent=count("started");
  $("pmCompletedProgress").textContent=count("completed");
}
