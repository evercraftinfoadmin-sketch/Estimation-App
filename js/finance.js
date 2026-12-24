"use strict";

/* Project Financial Dashboard: the "💰 Financial Dashboard" tab of a CRM project window.

   Where the data lives (no second copy of anything that already exists):
   - Original contract value: the project's linked estimate (signed options: their sum). A job
     without an estimate can have the value entered by hand (finance.contractValue).
   - Change orders: the job's change orders (js/changeorders.js). Accepted ones are approved
     additional work automatically; they are never typed in again.
   - Invoices and client payments: the project's invoices (js/invoices.js), read-only here.
   - Materials: the project's existing materials list (project.materials), now with unit,
     purchase date, notes and "not paid yet".
   - Everything else is stored on the CRM project itself, in project.finance:
       plan        planned budget {materials, labor, basic, unexpected, rework}
       contractValue  only for a job without an estimate
       overrides   totals typed by hand on the dashboard {contract, additional, materials, labor, basic,
                     unexpected, rework}: {value, at}. The typed total is used instead of the one
                     computed from the records, which stay as they are.
       labor       [{id, worker, description, date, mode:"hourly"|"fixed", hours, rate, fixedAmount,
                     payments:[{id, date, amount, note}], notes}]
       basic       [{id, category, description, amount, date, unpaid, notes}]
       unexpected  [{id, description, reason, amount, date, responsible, unpaid, notes}]
       rework      [{id, description, reason, responsible, laborCost, materialCost, date, unpaid, notes}]
       additional  [{id, description, price, materialCost, laborCost, status, approvalDate,
                     payStatus, received, changeOrderId, date, notes}]
     Every record has createdAt / updatedAt. Empty values are not stored, and a project with no
     financial data has no "finance" key at all, so existing projects keep exactly their shape.
     With the shared cloud data, "finance" travels in the CrmProject record's "extra" field (no
     Base44 table change).
   - Attachments (receipts, invoices, photos, documents) are kept in this browser's IndexedDB,
     like the project photos (js/photos.js), with owner "fin:<projectId>:<recordId>".

   Formulas (financeSummary):
     Total Revenue  = Original Contract Value + Approved Additional Work
     Total Costs    = Materials + Labor + Basic Expenses + Unexpected Expenses + Rework
     Net Profit     = Total Revenue − Total Costs
     Profit Margin  = Net Profit / Total Revenue × 100 %
   Labor counts what was earned (accrued), whether or not it was paid yet, and never less than what
   was actually paid: a payment without hours or a fixed amount is still a cost. Proposed additional
   work never counts as revenue until it is approved. */

const FIN_SECTIONS = {
  materials:{label:"Materials", one:"Material purchase", icon:"🧱"},
  labor:{label:"Labor & Payroll", one:"Labor entry", icon:"👷"},
  basic:{label:"Basic Expenses", one:"Expense", icon:"🚚"},
  unexpected:{label:"Unexpected Expenses", one:"Unexpected expense", icon:"⚠️"},
  rework:{label:"Rework", one:"Rework", icon:"🔁"},
  additional:{label:"Additional Work", one:"Additional work", icon:"➕"}
};
const FIN_TYPES = Object.keys(FIN_SECTIONS);
const FIN_COST_TYPES = ["materials","labor","basic","unexpected","rework"];
const FIN_BASIC_CATEGORIES = [
  {key:"transportation", label:"Transportation"},
  {key:"fuel", label:"Fuel"},
  {key:"equipment", label:"Equipment rental"},
  {key:"parking", label:"Parking"},
  {key:"delivery", label:"Delivery"},
  {key:"disposal", label:"Disposal / Trash removal"},
  {key:"permits", label:"Permits"},
  {key:"other", label:"Other expenses"}
];
const FIN_ADD_STATUSES = [
  {key:"proposed", label:"Proposed"},
  {key:"approved", label:"Approved"},
  {key:"completed", label:"Completed"},
  {key:"paid", label:"Paid"}
];
const FIN_PAY_STATES = [
  {key:"unpaid", label:"Unpaid"},
  {key:"partial", label:"Partially Paid"},
  {key:"paid", label:"Paid"}
];
const FIN_ATTACH_MAX_BYTES = 15*1024*1024;
const FIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const finStr = v=>String(v ?? "").trim();
const finDate = v=>FIN_DATE_RE.test(String(v ?? "")) ? String(v) : "";
const finMoney = v=>round2(amount(v));
const finLabel = (list,key)=>(list.find(x=>x.key===key) || {}).label || "";
// Sets a key only when it has a value (keeps records small and older records unchanged).
function finSet(out, k, v){ if(v!=="" && v!==0 && v!==false && v!==null && v!==undefined) out[k]=v; }
function finStamp(out, r){
  if(r.createdAt) out.createdAt=String(r.createdAt);
  if(r.updatedAt) out.updatedAt=String(r.updatedAt);
  return out;
}

/* ---------- Data ---------- */

function normalizeFinLabor(r){
  const out={id:String(r.id || uid("fin"))};
  finSet(out,"worker",finStr(r.worker));
  finSet(out,"description",finStr(r.description));
  finSet(out,"date",finDate(r.date));
  out.mode=r.mode==="fixed" ? "fixed" : "hourly";
  finSet(out,"hours",finMoney(r.hours));
  finSet(out,"rate",finMoney(r.rate));
  finSet(out,"fixedAmount",finMoney(r.fixedAmount));
  const pays=(Array.isArray(r.payments) ? r.payments : []).filter(x=>x && typeof x==="object").map(x=>{
    const o={id:String(x.id || uid("pp")), amount:finMoney(x.amount)};
    finSet(o,"date",finDate(x.date));
    finSet(o,"note",finStr(x.note));
    return o;
  }).filter(x=>x.amount>0);
  if(pays.length) out.payments=pays;
  finSet(out,"notes",finStr(r.notes));
  finStamp(out,r);
  return out.worker || out.description || laborTotal(out) ? out : null;
}

function normalizeFinBasic(r){
  const out={id:String(r.id || uid("fin"))};
  out.category=FIN_BASIC_CATEGORIES.some(c=>c.key===r.category) ? r.category : "other";
  finSet(out,"description",finStr(r.description));
  finSet(out,"amount",finMoney(r.amount));
  finSet(out,"date",finDate(r.date));
  if(r.unpaid) out.unpaid=true;
  finSet(out,"notes",finStr(r.notes));
  finStamp(out,r);
  return out.description || out.amount ? out : null;
}

function normalizeFinUnexpected(r){
  const out={id:String(r.id || uid("fin"))};
  finSet(out,"description",finStr(r.description));
  finSet(out,"reason",finStr(r.reason));
  finSet(out,"amount",finMoney(r.amount));
  finSet(out,"date",finDate(r.date));
  finSet(out,"responsible",finStr(r.responsible));
  if(r.unpaid) out.unpaid=true;
  finSet(out,"notes",finStr(r.notes));
  finStamp(out,r);
  return out.description || out.amount ? out : null;
}

function normalizeFinRework(r){
  const out={id:String(r.id || uid("fin"))};
  finSet(out,"description",finStr(r.description));
  finSet(out,"reason",finStr(r.reason));
  finSet(out,"responsible",finStr(r.responsible));
  finSet(out,"laborCost",finMoney(r.laborCost));
  finSet(out,"materialCost",finMoney(r.materialCost));
  finSet(out,"date",finDate(r.date));
  if(r.unpaid) out.unpaid=true;
  finSet(out,"notes",finStr(r.notes));
  finStamp(out,r);
  return out.description || out.laborCost || out.materialCost ? out : null;
}

function normalizeFinAdditional(r){
  const out={id:String(r.id || uid("fin"))};
  finSet(out,"description",finStr(r.description));
  finSet(out,"price",finMoney(r.price));
  finSet(out,"materialCost",finMoney(r.materialCost));
  finSet(out,"laborCost",finMoney(r.laborCost));
  out.status=FIN_ADD_STATUSES.some(s=>s.key===r.status) ? r.status : "proposed";
  finSet(out,"approvalDate",finDate(r.approvalDate));
  out.payStatus=out.status==="paid" ? "paid" : FIN_PAY_STATES.some(s=>s.key===r.payStatus) ? r.payStatus : "unpaid";
  if(out.payStatus==="partial") finSet(out,"received",finMoney(r.received));
  finSet(out,"changeOrderId",finStr(r.changeOrderId));
  finSet(out,"date",finDate(r.date));
  finSet(out,"notes",finStr(r.notes));
  finStamp(out,r);
  return out.description || out.price ? out : null;
}

// Money received from the client that is not on an invoice yet (e.g. a deposit before the invoice
// is made). Payments on an invoice are stored on the invoice itself (js/invoices.js), never here.
function normalizeFinClientPayment(r){
  const out={id:String(r.id || uid("cp")), amount:finMoney(r.amount)};
  finSet(out,"date",finDate(r.date));
  out.method=typeof INVOICE_PAYMENT_METHODS!=="undefined" && INVOICE_PAYMENT_METHODS.includes(r.method) ? r.method : "Other";
  finSet(out,"note",finStr(r.note));
  finStamp(out,r);
  return out.amount>0 ? out : null;
}

const FIN_NORMALIZERS = {labor:normalizeFinLabor, basic:normalizeFinBasic, unexpected:normalizeFinUnexpected,
  rework:normalizeFinRework, additional:normalizeFinAdditional, clientPayments:normalizeFinClientPayment};
const FIN_PLAN_KEYS = ["materials","labor","basic","unexpected","rework"];
// Figures that can be typed by hand (click the number on the dashboard).
const FIN_TOTALS = {contract:"Original contract value", additional:"Approved additional work", materials:"Total material costs",
  labor:"Total labor costs", basic:"Basic expenses", unexpected:"Unexpected expenses", rework:"Rework costs"};

function normalizeFinOverrides(raw){
  const out={};
  for(const k of Object.keys(FIN_TOTALS)){
    const o=raw && raw[k];
    // 0 is a real value here ("this job had no labor cost").
    if(o && typeof o==="object" && Number.isFinite(Number(o.value ?? NaN)) && Number(o.value)>=0) out[k]={value:finMoney(o.value), at:String(o.at || "")};
  }
  return out;
}
// The total typed by hand for a figure, or null when it follows the records.
function finOverride(p, key){
  const o=p.finance && p.finance.overrides && p.finance.overrides[key];
  return o ? finMoney(o.value) : null;
}

// The project's financial data, or null when it has none.
function normalizeFinance(f){
  if(!f || typeof f!=="object") return null;
  const out={};
  const plan={};
  FIN_PLAN_KEYS.forEach(k=>finSet(plan,k,finMoney(f.plan && f.plan[k])));
  if(Object.keys(plan).length) out.plan=plan;
  finSet(out,"contractValue",finMoney(f.contractValue));
  const overrides=normalizeFinOverrides(f.overrides);
  if(Object.keys(overrides).length) out.overrides=overrides;
  for(const [k,norm] of Object.entries(FIN_NORMALIZERS)){
    const ids=new Set();
    const list=(Array.isArray(f[k]) ? f[k] : []).filter(r=>r && typeof r==="object").map(norm)
      .filter(r=>r && !ids.has(r.id) && ids.add(r.id)); // one record per id: never duplicated
    if(list.length) out[k]=list;
  }
  return Object.keys(out).length ? out : null;
}

// For normalizeProject: {finance} when the project has financial data, otherwise nothing.
function financeField(raw){
  const f=normalizeFinance(raw);
  return f ? {finance:f} : {};
}

// What the hours × rate (or the fixed payment) come to.
function laborEarned(r){
  return r.mode==="fixed" ? finMoney(r.fixedAmount) : round2(amount(r.hours)*amount(r.rate));
}
function laborPaid(r){ return round2((r.payments || []).reduce((t,x)=>t+amount(x.amount),0)); }
// What the entry costs the project: what was earned, or what was paid when that is more.
function laborTotal(r){ return Math.max(laborEarned(r),laborPaid(r)); }
function laborPayState(r){
  const total=laborTotal(r), paid=laborPaid(r);
  if(paid>0 && paid>=total) return "paid";
  if(paid>0) return "partial";
  return total>0 ? "unpaid" : "paid";
}
function laborLastPaymentDate(r){
  return (r.payments || []).map(x=>x.date || "").filter(Boolean).sort().pop() || "";
}
function reworkTotal(r){ return round2(amount(r.laborCost)+amount(r.materialCost)); }
function additionalExpectedProfit(r){ return round2(amount(r.price)-amount(r.materialCost)-amount(r.laborCost)); }
function additionalApproved(r){ return ["approved","completed","paid"].includes(r.status); }
function additionalReceived(r){
  if(r.payStatus==="paid") return finMoney(r.price);
  if(r.payStatus==="partial") return round2(Math.min(amount(r.received),amount(r.price)));
  return 0;
}

// What a cost record adds to the project's costs.
function finRecordCost(type, r){
  if(type==="materials") return materialLineTotal(r);
  if(type==="labor") return laborTotal(r);
  if(type==="rework") return reworkTotal(r);
  if(type==="basic" || type==="unexpected") return finMoney(r.amount);
  return 0;
}

function finRecords(p, type){
  if(type==="materials") return p.materials || [];
  return (p.finance && p.finance[type]) || [];
}

// The project's change orders (with their totals), oldest first.
function finChangeOrders(p){
  const est=p && p.estimateId ? getEstimate(p.estimateId) : null;
  const s=est ? contractSummary(est) : null;
  return s ? s.changeOrders.map(co=>({co, total:changeOrderTotal(co), approved:changeOrderApproved(co)})) : [];
}

function coStatusLabel(co){
  if(co.status==="accepted") return "Approved";
  if(co.status==="completed") return "Completed";
  if(co.status==="rejected") return "Rejected";
  return "Proposed";
}

// The project's invoices: made for the project, or from its estimate (any option of the offer).
function finProjectInvoices(p){
  const est=p.estimateId ? getEstimate(p.estimateId) : null;
  const estIds=new Set(est ? estimateOptions(est).map(e=>e.id) : []);
  return loadInvoices().filter(i=>i.status!=="void" && (i.crmProjectId===p.id || (i.estimateId && estIds.has(i.estimateId))))
    .map(computeInvoice);
}

/* Every figure of the dashboard, computed from the stored records. Nothing here is saved:
   it is recalculated each time, so it always follows the latest data. */
function financeSummary(p){
  const f=p.finance || {};
  const est=p.estimateId ? getEstimate(p.estimateId) : null;
  const cs=est ? contractSummary(est) : null;
  const contractRecorded=cs ? cs.original : est ? round2(amount(baseContractTotal(est))) : finMoney(f.contractValue);
  // Without an estimate the contract value is itself typed in, so there is nothing to override.
  const originalContract=est ? finOverride(p,"contract") ?? contractRecorded : contractRecorded;
  const cos=finChangeOrders(p);
  const coIds=new Set(cos.map(c=>c.co.id));
  const coApproved=round2(cos.filter(c=>c.approved).reduce((t,c)=>t+c.total,0));
  const coProposed=round2(cos.filter(c=>!c.approved && c.co.status!=="rejected").reduce((t,c)=>t+c.total,0));
  // A manual entry linked to a change order is the same work: its revenue comes from the change order.
  const manual=(f.additional || []).filter(a=>!(a.changeOrderId && coIds.has(a.changeOrderId)));
  const manualApproved=round2(manual.filter(additionalApproved).reduce((t,a)=>t+amount(a.price),0));
  const manualProposed=round2(manual.filter(a=>!additionalApproved(a)).reduce((t,a)=>t+amount(a.price),0));
  const additionalRecorded=round2(coApproved+manualApproved);
  const approvedAdditional=finOverride(p,"additional") ?? additionalRecorded;
  const totalRevenue=round2(originalContract+approvedAdditional);

  const sum=(list,fn)=>round2(list.reduce((t,r)=>t+fn(r),0));
  const labor=f.labor || [];
  const recorded={contract:contractRecorded, additional:additionalRecorded}; // the totals of the records alone
  const costs={}, unpaid={};
  for(const k of FIN_COST_TYPES){
    const list=finRecords(p,k);
    recorded[k]=k==="materials" ? materialsTotal(list) : sum(list,r=>finRecordCost(k,r));
    costs[k]=finOverride(p,k) ?? recorded[k];
    // Payroll is unpaid until its payments; other costs only when marked "not paid yet". Never more
    // than the total itself: what a total typed by hand adds or removes counts as paid.
    unpaid[k]=Math.min(costs[k],k==="labor" ? sum(labor,r=>Math.max(0,laborTotal(r)-laborPaid(r)))
      : sum(list.filter(r=>r.unpaid),r=>finRecordCost(k,r)));
  }
  const laborAccrued=costs.labor;
  const unpaidPayroll=unpaid.labor;
  const laborPaidTotal=round2(laborAccrued-unpaidPayroll);
  const totalCosts=round2(FIN_COST_TYPES.reduce((t,k)=>t+costs[k],0));
  const netProfit=round2(totalRevenue-totalCosts);
  const margin=totalRevenue ? round2(netProfit/totalRevenue*100) : null;

  const unpaidExpenses=round2(FIN_COST_TYPES.reduce((t,k)=>t+unpaid[k],0));
  const paidExpenses=round2(totalCosts-unpaidExpenses);

  const invoices=finProjectInvoices(p);
  const invoiced=sum(invoices,i=>i.total);
  const invoicePayments=sum(invoices,i=>i.paid);
  const receivables=sum(invoices,i=>Math.max(0,i.balance));
  const additionalCash=sum(manual.filter(additionalApproved),additionalReceived);
  const projectPayments=sum(f.clientPayments || [],r=>amount(r.amount));
  const collected=round2(invoicePayments+additionalCash+projectPayments);
  const clientBalance=round2(totalRevenue-collected);

  const plan=f.plan || {};
  const planned={materials:finMoney(plan.materials), labor:finMoney(plan.labor), basic:finMoney(plan.basic),
    unexpected:finMoney(plan.unexpected), rework:finMoney(plan.rework)};
  const plannedCosts=round2(Object.values(planned).reduce((t,v)=>t+v,0));
  const plannedRevenue=originalContract;
  const plannedProfit=round2(plannedRevenue-plannedCosts);

  return {
    estimate:est, contractSource:est ? "estimate" : "manual",
    recorded, originalContract, approvedAdditional, coApproved, manualApproved,
    proposedAdditional:round2(coProposed+manualProposed), changeOrders:cos,
    totalRevenue, costs, totalCosts, netProfit, margin,
    laborAccrued, laborPaid:laborPaidTotal, unpaidPayroll,
    paidExpenses, unpaidExpenses,
    invoices, invoiced, invoicePayments, receivables, additionalCash, projectPayments, collected, clientBalance,
    planned, plannedCosts, plannedRevenue, plannedProfit, hasPlan:plannedCosts>0,
    breakdown:FIN_COST_TYPES.map(k=>({key:k, label:FIN_SECTIONS[k].label, amount:costs[k],
      pct:totalCosts ? round2(costs[k]/totalCosts*100) : 0}))
  };
}

function hasFinanceData(p){ return !!(p.finance || (p.materials && p.materials.length)); }

// "💰 Profit $X · Y%" on a CRM card (cheap: from the project alone, no estimate lookups).
function financeCardLine(p){
  const f=p.finance || {};
  if(!hasFinanceData(p) && !["job","started","completed","followup"].includes(p.stage)) return "";
  const byHand=f.overrides && (f.overrides.contract || f.overrides.additional);
  const revenue=byHand ? financeSummary(p).totalRevenue : round2((p.estimateId ? p.estimateTotal : finMoney(f.contractValue))
    +(f.additional || []).filter(a=>!a.changeOrderId && additionalApproved(a)).reduce((t,a)=>t+amount(a.price),0));
  const costs=round2(FIN_COST_TYPES.reduce((t,k)=>t+(finOverride(p,k) ?? finRecords(p,k).reduce((a,r)=>a+finRecordCost(k,r),0)),0));
  if(!revenue && !costs) return `<button type="button" class="kcard-finance" data-action="finance">💰 Financials</button>`;
  const profit=round2(revenue-costs);
  const pct=revenue ? ` · ${(Math.round(profit/revenue*1000)/10).toLocaleString("en-US")}%` : "";
  return `<button type="button" class="kcard-finance ${profit<0?"neg":"pos"}" data-action="finance">💰 Profit <b>${money(profit)}</b>${pct}</button>`;
}

/* ---------- Saving ---------- */

// Adds or replaces one record (by id) on the project and saves at once. Returns the project.
function saveFinanceRecord(projectId, type, rec){
  const list=loadProjects();
  const p=list.find(x=>x.id===projectId);
  if(!p) return null;
  const now=nowISO();
  let arr;
  if(type==="materials") arr=p.materials;
  else{
    p.finance=p.finance || {};
    arr=p.finance[type]=p.finance[type] || [];
  }
  const i=arr.findIndex(r=>r.id===rec.id);
  if(i>=0) arr[i]={...rec, createdAt:arr[i].createdAt || rec.createdAt || now, updatedAt:now};
  else arr.push({...rec, createdAt:rec.createdAt || now, updatedAt:now});
  p.updatedAt=now;
  return saveProjects(list) ? normalizeProject(p) : null;
}

function deleteFinanceRecord(projectId, type, recordId){
  const list=loadProjects();
  const p=list.find(x=>x.id===projectId);
  if(!p) return null;
  if(type==="materials") p.materials=p.materials.filter(r=>r.id!==recordId);
  else if(p.finance && p.finance[type]) p.finance[type]=p.finance[type].filter(r=>r.id!==recordId);
  p.updatedAt=nowISO();
  if(!saveProjects(list)) return null;
  // Attachments live only in this browser. With shared cloud data the record can come back
  // (e.g. someone else changed it meanwhile), so they are kept then, like project photos.
  if(!(typeof cloudActive==="function" && cloudActive())) deleteOwnerPhotos("fin",`${projectId}:${recordId}`);
  return normalizeProject(p);
}

function saveFinancePlan(projectId, plan, contractValue){
  const list=loadProjects();
  const p=list.find(x=>x.id===projectId);
  if(!p) return null;
  p.finance=p.finance || {};
  p.finance.plan=plan;
  if(contractValue!==undefined) p.finance.contractValue=contractValue;
  p.updatedAt=nowISO();
  return saveProjects(list) ? normalizeProject(p) : null;
}

// Saves a total typed by hand; value null goes back to the total of the records.
function saveFinanceOverride(projectId, key, value){
  const list=loadProjects();
  const p=list.find(x=>x.id===projectId);
  if(!p) return null;
  const now=nowISO();
  p.finance=p.finance || {};
  if(key==="contract" && !(p.estimateId && getEstimate(p.estimateId))) p.finance.contractValue=value || 0;
  else{
    const o={...(p.finance.overrides || {})};
    if(value===null) delete o[key]; else o[key]={value, at:now};
    p.finance.overrides=o;
  }
  p.updatedAt=now;
  return saveProjects(list) ? normalizeProject(p) : null;
}

/* ---------- Attachments (IndexedDB, js/photos.js) ---------- */

function finAttachOwnerId(projectId, recordId){ return `${projectId}:${recordId}`; }

async function addFinanceAttachments(projectId, recordId, files){
  const records=[];
  let failed=0;
  const base=Date.now();
  for(let i=0;i<files.length;i++){
    const file=files[i];
    if(file.size>FIN_ATTACH_MAX_BYTES){ failed++; continue; }
    let blob=file, type=file.type || "application/octet-stream", width=0, height=0;
    // Photos are made smaller like project photos; documents (PDF, Word, Excel…) are kept as they are.
    if(/^image\/(jpeg|png|webp|gif)$/i.test(file.type)){
      try{ ({blob,width,height}=await resizeImage(file)); type="image/jpeg"; }catch(e){ blob=file; }
    }
    records.push({id:uid("att"), owner:photoOwner("fin",finAttachOwnerId(projectId,recordId)), name:file.name || "Attachment",
      caption:"", blob, type, size:blob.size || 0, width, height, createdAt:new Date(base+i).toISOString()});
  }
  if(records.length) await putPhotos(records);
  return {added:records.length, failed};
}

// {recordId: count} for one project's financial records.
async function financeAttachmentCounts(projectId){
  const out={};
  let counts={};
  try{ counts=await photoCountsByOwner(); }catch(e){ return out; }
  const prefix=photoOwner("fin",projectId+":");
  for(const [owner,n] of Object.entries(counts)) if(owner.startsWith(prefix)) out[owner.slice(prefix.length)]=n;
  return out;
}

async function deleteFinanceAttachmentsOfProject(projectId){
  const counts=await financeAttachmentCounts(projectId);
  for(const recordId of Object.keys(counts)) await deleteOwnerPhotos("fin",finAttachOwnerId(projectId,recordId));
}

/* ---------- Dashboard (the project window's tab) ---------- */

let FIN_FILTER = {projectId:"", from:"", to:"", category:"", person:"", pay:""};
let FIN_EDIT = null; // the record open in the form: {projectId, type, id, isNew, payments}

// The lead window's tabs: 📋 Project (details), 📁 Projects (js/projects.js), 💰 Financial Dashboard.
function showProjectTab(tab, section){
  const id=EDITING_PROJECT_ID;
  const t=id && (tab==="finance" || tab==="projects") ? tab : "details";
  $("pmDetailsPane").hidden=t!=="details";
  $("pmFinancePane").hidden=t!=="finance";
  $("pmProjectsPane").hidden=t!=="projects";
  $("projectForm").classList.toggle("pm-wide",t!=="details");
  document.querySelectorAll("#projectModal [data-pm-tab]").forEach(b=>{
    const on=b.dataset.pmTab===t;
    b.classList.toggle("active",on);
    b.setAttribute("aria-selected",on ? "true" : "false");
  });
  for(const b of [$("pmTabFinance"),$("pmTabProjects")]){
    b.disabled=!id;
    b.title=id ? "" : "Save the lead first.";
  }
  if(t==="finance"){
    renderFinanceDashboard();
    const target=section && $("pmFinancePane").querySelector(`[data-fin-sec="${CSS.escape(section)}"]`);
    if(target) target.scrollIntoView({block:"start"});
  }
  if(t==="projects") renderProjectsPane();
}

// editKey: the figure can be typed by hand (a key of FIN_TOTALS, or "revenue").
function finKpi(label, value, sub="", cls="", editKey=""){
  const val=editKey ? `<button type="button" class="fin-kpi-value fin-kpi-edit" data-fin-total="${editKey}" title="Click to change" aria-label="Change ${escapeHtml(label)}: ${value}">${value}</button>`
    : `<b class="fin-kpi-value">${value}</b>`;
  return `<div class="fin-kpi ${cls}"><span class="fin-kpi-label">${escapeHtml(label)}</span>${val}${sub?`<span class="fin-kpi-sub">${sub}</span>`:""}</div>`;
}

function finPct(v){ return v===null ? "—" : `${v.toLocaleString("en-US",{minimumFractionDigits:1,maximumFractionDigits:1})}%`; }

function finPayBadge(state){
  const label=state==="paid" ? "Paid" : state==="partial" ? "Partially Paid" : "Unpaid";
  return `<span class="fin-badge fin-pay-${state}">${label}</span>`;
}

// One line per money event: the list behind the filters and the transaction history.
//   effect: cost (money owed for the job) · cashout (money paid out) · revenue · cashin (money received) · info
function financeTransactions(p, s){
  const out=[];
  const day=r=>r.date || String(r.createdAt || "").slice(0,10);
  const add=(o)=>out.push({person:"", sub:"", pay:"", ...o});
  for(const r of p.materials || []) add({type:"materials", id:r.id, date:day(r), title:r.name || "Material", person:r.store,
    amount:materialLineTotal(r), effect:"cost", pay:r.unpaid ? "unpaid" : "paid", at:r.createdAt});
  for(const r of (p.finance || {}).labor || []){
    add({type:"labor", id:r.id, date:day(r), title:r.description || "Labor", person:r.worker, amount:laborTotal(r),
      effect:"cost", pay:laborPayState(r), at:r.createdAt});
    for(const x of r.payments || []) add({type:"labor", id:r.id, sub:"payment", date:x.date || day(r), title:`For: ${r.description || "labor"}${x.note?` · ${x.note}`:""}`,
      person:r.worker, amount:x.amount, effect:"cashout", pay:"paid", at:r.createdAt});
  }
  for(const r of (p.finance || {}).basic || []) add({type:"basic", id:r.id, sub:r.category, date:day(r),
    title:`${finLabel(FIN_BASIC_CATEGORIES,r.category)}${r.description?` · ${r.description}`:""}`, amount:amount(r.amount), effect:"cost", pay:r.unpaid ? "unpaid" : "paid", at:r.createdAt});
  for(const r of (p.finance || {}).unexpected || []) add({type:"unexpected", id:r.id, date:day(r), title:r.description || "Unexpected expense",
    person:r.responsible, amount:amount(r.amount), effect:"cost", pay:r.unpaid ? "unpaid" : "paid", at:r.createdAt});
  for(const r of (p.finance || {}).rework || []) add({type:"rework", id:r.id, date:day(r), title:r.description || "Rework",
    person:r.responsible, amount:reworkTotal(r), effect:"cost", pay:r.unpaid ? "unpaid" : "paid", at:r.createdAt});
  const coIds=new Set(s.changeOrders.map(c=>c.co.id));
  for(const r of (p.finance || {}).additional || []){
    const linked=r.changeOrderId && coIds.has(r.changeOrderId);
    const counted=!linked && additionalApproved(r);
    // A linked entry is the same work as its change order (listed below): kept for the filters, not the history.
    add({type:"additional", id:r.id, date:r.approvalDate || day(r), title:r.description || "Additional work",
      amount:amount(r.price), effect:counted ? "revenue" : "info", pay:counted ? r.payStatus : "", at:r.createdAt, linked,
      note:counted ? "" : "Proposed: not counted until approved"});
    if(counted && additionalReceived(r)>0) add({type:"client", id:r.id, date:r.approvalDate || day(r),
      title:`Received for additional work · ${r.description || ""}`.trim(), amount:additionalReceived(r), effect:"cashin", pay:"paid", at:r.createdAt});
  }
  for(const c of s.changeOrders) add({type:"additional", id:c.co.id, sub:"co", date:c.co.date || String(c.co.createdAt || "").slice(0,10),
    title:`Change order ${c.co.estimateNumber}`, amount:c.total, effect:c.approved ? "revenue" : "info", pay:"",
    note:c.approved ? "" : `${coStatusLabel(c.co)}: not counted`, at:c.co.createdAt});
  for(const inv of s.invoices) for(const x of inv.payments) add({type:"client", id:inv.id, payId:x.id, sub:"invoice", date:x.date || inv.date,
    title:`Payment on ${inv.invoiceNumber}${x.method?` · ${x.method}`:""}${x.note?` · ${x.note}`:""}`, amount:x.amount, effect:"cashin", pay:"paid", at:inv.createdAt,
    method:x.method, payNote:x.note, where:inv.invoiceNumber});
  for(const x of (p.finance || {}).clientPayments || []) add({type:"client", id:x.id, payId:x.id, sub:"project", date:x.date || String(x.createdAt || "").slice(0,10),
    title:`Payment received${x.method?` · ${x.method}`:""}${x.note?` · ${x.note}`:""}`, amount:x.amount, effect:"cashin", pay:"paid", at:x.createdAt,
    method:x.method, payNote:x.note, where:"", note:"Not on an invoice yet"});
  return out.sort((a,b)=>String(b.date).localeCompare(String(a.date)) || String(b.at || "").localeCompare(String(a.at || "")));
}

function finFilterActive(){ return !!(FIN_FILTER.from || FIN_FILTER.to || FIN_FILTER.category || FIN_FILTER.person || FIN_FILTER.pay); }

function finMatches(t){
  const F=FIN_FILTER;
  if(F.from && (!t.date || t.date<F.from)) return false;
  if(F.to && (!t.date || t.date>F.to)) return false;
  if(F.category){
    const [cat,sub]=F.category.split(":");
    if(t.type!==cat || (sub && t.sub!==sub)) return false;
  }
  if(F.person && String(t.person || "").trim().toLowerCase()!==F.person) return false;
  if(F.pay && t.pay!==F.pay) return false;
  return true;
}

function financePeople(p){
  const f=p.finance || {};
  const names=[...(f.labor || []).map(r=>r.worker), ...(f.rework || []).map(r=>r.responsible),
    ...(f.unexpected || []).map(r=>r.responsible), ...(p.materials || []).map(r=>r.store)];
  const seen=new Map();
  names.map(n=>String(n || "").trim()).filter(Boolean).forEach(n=>{ if(!seen.has(n.toLowerCase())) seen.set(n.toLowerCase(),n); });
  return [...seen.entries()].sort((a,b)=>a[1].localeCompare(b[1]));
}

function renderFinanceDashboard(){
  const pane=$("pmFinancePane");
  const p=getProject(EDITING_PROJECT_ID);
  if(!p){ pane.innerHTML=""; return; }
  if(FIN_FILTER.projectId!==p.id) FIN_FILTER={projectId:p.id, from:"", to:"", category:"", person:"", pay:""};
  const s=financeSummary(p);
  const tx=financeTransactions(p,s);
  const sign=v=>v<0 ? "neg" : "pos";
  const est=s.estimate;
  const contractSub=est ? `Estimate ${escapeHtml(est.estimateNumber)}${est.status==="accepted"||est.status==="completed" ? "" : ` · <span class="fin-warn">${escapeHtml(capitalize(est.status))}, not signed yet</span>`}`
    : s.originalContract ? "Entered by hand (no estimate)" : `No estimate · <button type="button" class="btn-link" data-fin-action="plan">enter the contract value</button>`;
  const addSub=[s.coApproved ? `Change orders ${money(s.coApproved)}` : "", s.manualApproved ? `Extra work ${money(s.manualApproved)}` : "",
    s.proposedAdditional ? `<span class="muted">Proposed ${money(s.proposedAdditional)} not counted</span>` : ""].filter(Boolean).join(" · ") || "Only after client approval";

  const byHand=k=>finTotalByHand(p,s,k) ? `<span class="fin-by-hand">✎ Set by hand</span> · ${k==="contract" ? "estimate" : "records"} ${money(s.recorded[k])}` : "";
  const total=(label,k,sub="",cls="")=>finKpi(label,money(s.costs[k]),[byHand(k),sub].filter(Boolean).join(" · "),cls,k);
  const kpis=[
    finKpi("Total Project Revenue",money(s.totalRevenue),"Contract + approved additional work","fin-kpi-main","revenue"),
    finKpi("Original Contract Value",money(s.originalContract),[byHand("contract"),contractSub].filter(Boolean).join(" · "),"","contract"),
    finKpi("Approved Additional Work",money(s.approvedAdditional),[byHand("additional"),addSub].filter(Boolean).join(" · "),"","additional"),
    total("Total Material Costs","materials",`${(p.materials || []).length} purchase${(p.materials || []).length===1?"":"s"}`),
    total("Total Labor Costs","labor",`Paid ${money(s.laborPaid)}`),
    total("Basic Expenses","basic"),
    total("Unexpected Expenses","unexpected","Not in the original estimate",s.costs.unexpected ? "fin-kpi-warn" : ""),
    total("Rework Costs","rework","Losses from corrections",s.costs.rework ? "fin-kpi-warn" : ""),
    finKpi("Total Project Costs",money(s.totalCosts),"Incurred (paid or not)","fin-kpi-main"),
    finKpi("Net Profit",money(s.netProfit),"Revenue − costs",`fin-kpi-main fin-kpi-${sign(s.netProfit)}`),
    finKpi("Profit Margin",finPct(s.margin),"Net profit ÷ revenue",`fin-kpi-${s.margin===null ? "" : sign(s.margin)}`),
    finKpi("Outstanding Client Payments",money(s.clientBalance),`Received ${money(s.collected)} of ${money(s.totalRevenue)}`,s.clientBalance>0 ? "fin-kpi-warn" : ""),
    finKpi("Unpaid Payroll",money(s.unpaidPayroll),`Accrued ${money(s.laborAccrued)} · paid ${money(s.laborPaid)}`,s.unpaidPayroll>0 ? "fin-kpi-warn" : "")
  ].join("");

  const row=(label,value,cls="")=>`<div class="fin-line ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const cashflow=`
    <section class="fin-card">
      <h3>Cash flow vs profitability</h3>
      <p class="small">Kept apart on purpose: a contract is not money received, an invoice is not a payment collected, payroll earned is not payroll paid, and an expense incurred is not always paid yet.</p>
      <div class="fin-two">
        <div class="fin-box">
          <h4>💵 Cash flow <span class="small">(money that actually moved)</span></h4>
          ${row("Total invoiced",money(s.invoiced))}
          ${row("Total collected from client",money(s.collected),"fin-good")}
          ${row("Outstanding receivables <span class=\"small\">(invoiced, not collected)</span>",money(s.receivables),s.receivables>0?"fin-bad":"")}
          ${row("Remaining client balance <span class=\"small\">(revenue not collected yet)</span>",money(s.clientBalance),s.clientBalance>0?"fin-bad":"")}
          ${row("Total paid expenses",money(s.paidExpenses))}
          ${row("Net cash position <span class=\"small\">(collected − paid)</span>",money(s.collected-s.paidExpenses),`fin-total fin-${sign(s.collected-s.paidExpenses)}`)}
        </div>
        <div class="fin-box">
          <h4>📈 Profitability <span class="small">(what the job earns)</span></h4>
          ${row("Total revenue",money(s.totalRevenue))}
          ${row("Total accrued expenses",money(s.totalCosts))}
          ${row("of which not paid yet",money(s.unpaidExpenses),s.unpaidExpenses>0?"fin-bad":"")}
          ${row("Unpaid payroll",money(s.unpaidPayroll),s.unpaidPayroll>0?"fin-bad":"")}
          ${row("Accrued vs paid payroll",`${money(s.laborAccrued)} / ${money(s.laborPaid)}`)}
          ${row("Net project profit",`${money(s.netProfit)} <span class="small">(${finPct(s.margin)})</span>`,`fin-total fin-${sign(s.netProfit)}`)}
        </div>
      </div>
    </section>`;

  const diffCell=(planned,actual,goodWhenHigher)=>{
    const d=round2(actual-planned);
    if(!d) return `<td class="num" data-label="Difference">${money(0)} <span class="fin-badge fin-even">On plan</span></td>`;
    const good=goodWhenHigher ? d>0 : d<0;
    const word=goodWhenHigher ? (d>0 ? "Above plan" : "Below plan") : (d>0 ? "Over budget" : "Saved");
    return `<td class="num ${good?"fin-good":"fin-bad"}" data-label="Difference">${d>0?"+":""}${money(d)} <span class="fin-badge ${good?"fin-save":"fin-over"}">${word}</span></td>`;
  };
  const evaRow=(label,planned,actual,higherGood,cls="")=>`<tr class="${cls}"><td data-label="Category">${label}</td><td class="num" data-label="Planned">${money(planned)}</td><td class="num" data-label="Actual">${money(actual)}</td>${diffCell(planned,actual,higherGood)}</tr>`;
  const eva=`
    <section class="fin-card">
      <div class="fin-card-head"><h3>Estimate vs actual</h3><button type="button" class="btn btn-light btn-sm" data-fin-action="plan">✎ Planned budget</button></div>
      ${s.hasPlan ? "" : `<p class="small fin-hint">No planned budget yet. Enter what this job was expected to cost (materials, labor, expenses) to see overruns and savings.</p>`}
      <div class="table-wrap"><table class="table responsive-table fin-table fin-eva">
        <thead><tr><th>Category</th><th class="num">Planned</th><th class="num">Actual</th><th class="num">Difference</th></tr></thead>
        <tbody>
          ${evaRow("Materials",s.planned.materials,s.costs.materials,false)}
          ${evaRow("Labor",s.planned.labor,s.costs.labor,false)}
          ${evaRow("Basic Expenses",s.planned.basic,s.costs.basic,false)}
          ${evaRow("Unexpected Expenses",s.planned.unexpected,s.costs.unexpected,false)}
          ${evaRow("Rework",s.planned.rework,s.costs.rework,false)}
          ${evaRow("<b>Total Costs</b>",s.plannedCosts,s.totalCosts,false,"fin-sum")}
          ${evaRow("<b>Revenue</b>",s.plannedRevenue,s.totalRevenue,true,"fin-sum")}
          ${evaRow("<b>Net Profit</b>",s.plannedProfit,s.netProfit,true,"fin-sum")}
        </tbody>
      </table></div>
      <p class="small">Planned revenue is the original contract; actual revenue adds approved additional work. Planned profit = original contract − planned costs.</p>
    </section>`;

  const breakdown=`
    <section class="fin-card">
      <h3>Expense breakdown</h3>
      ${s.totalCosts ? `<div class="fin-bars">${s.breakdown.map(b=>`
        <div class="fin-bar-row" data-fin-break="${b.key}">
          <span class="fin-bar-label">${FIN_SECTIONS[b.key].icon} ${escapeHtml(b.label)}</span>
          <span class="fin-bar"><span class="fin-bar-fill fin-c-${b.key}" style="width:${Math.max(0,Math.min(100,b.pct))}%"></span></span>
          <span class="fin-bar-val"><b>${money(b.amount)}</b> · ${finPct(b.pct)}</span>
        </div>`).join("")}</div>` : `<p class="muted small">No costs recorded yet.</p>`}
    </section>`;

  // Filters
  const F=FIN_FILTER;
  const people=financePeople(p);
  const opt=(v,l,sel)=>`<option value="${escapeHtml(v)}"${v===sel?" selected":""}>${escapeHtml(l)}</option>`;
  const filters=`
    <section class="fin-card fin-filters" aria-label="Filter records">
      <div class="fin-filter-grid">
        <div class="field"><label for="finFrom">From</label><input id="finFrom" type="date" data-fin-filter="from" value="${escapeHtml(F.from)}"></div>
        <div class="field"><label for="finTo">To</label><input id="finTo" type="date" data-fin-filter="to" value="${escapeHtml(F.to)}"></div>
        <div class="field"><label for="finCat">Category</label><select id="finCat" data-fin-filter="category">
          ${opt("","All categories",F.category)}
          ${FIN_TYPES.map(k=>opt(k,FIN_SECTIONS[k].label,F.category)).join("")}
          ${FIN_BASIC_CATEGORIES.map(c=>opt("basic:"+c.key,"Basic · "+c.label,F.category)).join("")}
          ${opt("client","Client payments",F.category)}
        </select></div>
        <div class="field"><label for="finPerson">Employee / Supplier</label><select id="finPerson" data-fin-filter="person">
          ${opt("","Everyone",F.person)}${people.map(([k,n])=>opt(k,n,F.person)).join("")}
        </select></div>
        <div class="field"><label for="finPay">Payment status</label><select id="finPay" data-fin-filter="pay">
          ${opt("","Any",F.pay)}${FIN_PAY_STATES.map(st=>opt(st.key,st.label,F.pay)).join("")}
        </select></div>
        <div class="field fin-filter-clear"><button type="button" class="btn btn-light btn-sm" data-fin-action="clear-filters" ${finFilterActive()?"":"disabled"}>Clear filters</button></div>
      </div>
      <p class="small" id="finFilterNote">${finFilterActive() ? (()=>{ const m=tx.filter(finMatches); const cost=round2(m.filter(t=>t.effect==="cost").reduce((a,t)=>a+t.amount,0)); return `Filtered: <b>${m.length}</b> of ${tx.length} entries · costs ${money(cost)}. The figures above always show the whole project.`; })() : "Filters apply to the record lists and the transaction history below. The figures above always show the whole project."}</p>
    </section>`;

  const sections=renderFinPaymentsSection(p,s,tx)+FIN_TYPES.map(type=>renderFinSection(p,s,type,tx)).join("");
  const history=renderFinHistory(tx);

  pane.innerHTML=`
    <div class="fin-head">
      <div><b>${escapeHtml(p.clientName || p.address || "Project")}</b>${p.address && p.clientName ? ` <span class="small">${escapeHtml(p.address)}</span>` : ""}</div>
      <div class="small">All amounts in US dollars. Records are saved right away and every figure is recalculated after each change.</div>
    </div>
    <div class="btn-row fin-quick"><button type="button" class="btn btn-primary" data-fin-pay-new>💵 Record client payment</button>
      <button type="button" class="btn btn-light" data-fin-jump="payments">Client payments (${money(s.collected)} received)</button></div>
    <div class="fin-kpis">${kpis}</div>
    ${cashflow}${eva}${breakdown}${filters}${sections}${history}
    <div class="btn-row between fin-foot">
      <span class="small">📎 Receipts and photos are kept in this browser (like project photos).</span>
      <button type="button" class="btn btn-light" data-fin-action="close">Close</button>
    </div>`;
  fillFinanceAttachmentBadges(p.id);
}

function finActions(type, id){
  return `<div class="row-actions"><button type="button" class="btn btn-light btn-sm" data-fin-edit="${type}" data-id="${escapeHtml(id)}">Edit</button><button type="button" class="btn btn-light btn-sm fin-del" data-fin-delete="${type}" data-id="${escapeHtml(id)}" aria-label="Delete">✕</button></div>`;
}
const finNote=v=>v ? `<div class="small fin-note">${escapeHtml(v)}</div>` : "";
const finAttach=id=>`<span class="fin-attach" data-fin-attach="${escapeHtml(id)}" hidden></span>`;
const finDateCell=d=>escapeHtml(d ? formatDate(d) : "—");

function renderFinSection(p, s, type, tx){
  const F=FIN_FILTER;
  if(F.category && F.category.split(":")[0]!==type) return "";
  const meta=FIN_SECTIONS[type];
  const visible=new Set(tx.filter(t=>t.type===type && t.sub!=="payment" && finMatches(t)).map(t=>t.id));
  // A payroll entry is also shown when one of its payments matches the filters.
  if(type==="labor") tx.filter(t=>t.type==="labor" && finMatches(t)).forEach(t=>visible.add(t.id));
  const all=type==="additional" ? null : finRecords(p,type);
  const list=all ? all.filter(r=>visible.has(r.id)) : null;
  const shownNote=(n,total)=>finFilterActive() && n!==total ? `<span class="small"> · showing ${n} of ${total}</span>` : "";
  let head="", body="", summary="", hint="";

  if(type==="materials"){
    head=`<th>Material</th><th>Store / Supplier</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Total</th><th>Purchased</th><th>Status</th><th></th>`;
    body=list.map(r=>`<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Material"><b>${escapeHtml(r.name || "—")}</b> ${finAttach(r.id)}${finNote(r.notes)}</td>
      <td data-label="Store / Supplier">${escapeHtml(r.store || "—")}</td>
      <td class="num" data-label="Qty">${formatQty(r.qty)}${r.unit?` ${escapeHtml(r.unit)}`:""}</td>
      <td class="num" data-label="Unit price">${money(r.unitPrice)}</td>
      <td class="num" data-label="Total"><b>${money(materialLineTotal(r))}</b></td>
      <td data-label="Purchased">${finDateCell(r.date)}</td>
      <td data-label="Status">${finPayBadge(r.unpaid?"unpaid":"paid")}</td>
      <td>${finActions(type,r.id)}</td></tr>`).join("");
    summary=`Total materials <b>${money(s.costs.materials)}</b>${shownNote(list.length,all.length)}`;
  }else if(type==="labor"){
    head=`<th>Employee / Contractor</th><th>Work</th><th>Date</th><th class="num">Hours / fixed</th><th class="num">Total</th><th class="num">Paid</th><th>Status</th><th></th>`;
    body=list.map(r=>{ const st=laborPayState(r); const last=laborLastPaymentDate(r); return `<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Employee"><b>${escapeHtml(r.worker || "—")}</b> ${finAttach(r.id)}</td>
      <td data-label="Work">${escapeHtml(r.description || "—")}${finNote(r.notes)}</td>
      <td data-label="Date">${finDateCell(r.date)}</td>
      <td class="num" data-label="Hours / fixed">${!laborEarned(r) ? "—" : r.mode==="fixed" ? "Fixed" : `${formatQty(r.hours)} h × ${money(r.rate)}`}</td>
      <td class="num" data-label="Total"><b>${money(laborTotal(r))}</b></td>
      <td class="num" data-label="Paid">${money(laborPaid(r))}${last?`<div class="small">${escapeHtml(formatDate(last))}</div>`:""}</td>
      <td data-label="Status">${finPayBadge(st)}</td>
      <td>${finActions(type,r.id)}</td></tr>`; }).join("");
    summary=`Accrued <b>${money(s.laborAccrued)}</b> · Paid <b>${money(s.laborPaid)}</b> · Unpaid <b class="${s.unpaidPayroll>0?"fin-bad":""}">${money(s.unpaidPayroll)}</b>${shownNote(list.length,all.length)}`;
  }else if(type==="basic"){
    head=`<th>Category</th><th>Description</th><th>Date</th><th class="num">Amount</th><th>Status</th><th></th>`;
    body=list.map(r=>`<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Category"><b>${escapeHtml(finLabel(FIN_BASIC_CATEGORIES,r.category))}</b> ${finAttach(r.id)}</td>
      <td data-label="Description">${escapeHtml(r.description || "—")}${finNote(r.notes)}</td>
      <td data-label="Date">${finDateCell(r.date)}</td>
      <td class="num" data-label="Amount"><b>${money(r.amount)}</b></td>
      <td data-label="Status">${finPayBadge(r.unpaid?"unpaid":"paid")}</td>
      <td>${finActions(type,r.id)}</td></tr>`).join("");
    const byCat=FIN_BASIC_CATEGORIES.map(c=>[c.label,round2(all.filter(r=>r.category===c.key).reduce((t,r)=>t+amount(r.amount),0))]).filter(([,v])=>v);
    summary=`Total <b>${money(s.costs.basic)}</b>${byCat.length?` <span class="small">(${byCat.map(([l,v])=>`${escapeHtml(l)} ${money(v)}`).join(" · ")})</span>`:""}${shownNote(list.length,all.length)}`;
  }else if(type==="unexpected"){
    head=`<th>Expense</th><th>Reason</th><th>Responsible</th><th>Date</th><th class="num">Amount</th><th>Status</th><th></th>`;
    body=list.map(r=>`<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Expense"><b>${escapeHtml(r.description || "—")}</b> ${finAttach(r.id)}${finNote(r.notes)}</td>
      <td data-label="Reason">${escapeHtml(r.reason || "—")}</td>
      <td data-label="Responsible">${escapeHtml(r.responsible || "—")}</td>
      <td data-label="Date">${finDateCell(r.date)}</td>
      <td class="num" data-label="Amount"><b>${money(r.amount)}</b></td>
      <td data-label="Status">${finPayBadge(r.unpaid?"unpaid":"paid")}</td>
      <td>${finActions(type,r.id)}</td></tr>`).join("");
    summary=`Total <b>${money(s.costs.unexpected)}</b>${s.totalCosts?` · ${finPct(round2(s.costs.unexpected/s.totalCosts*100))} of costs`:""}${shownNote(list.length,all.length)}`;
    hint="Costs that were not in the original estimate. Shown separately so they can be priced in next time.";
  }else if(type==="rework"){
    head=`<th>Rework</th><th>Reason</th><th>Responsible</th><th>Date</th><th class="num">Labor</th><th class="num">Material</th><th class="num">Total</th><th></th>`;
    body=list.map(r=>`<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Rework"><b>${escapeHtml(r.description || "—")}</b> ${finAttach(r.id)}${finNote(r.notes)}</td>
      <td data-label="Reason">${escapeHtml(r.reason || "—")}</td>
      <td data-label="Responsible">${escapeHtml(r.responsible || "—")}</td>
      <td data-label="Date">${finDateCell(r.date)}</td>
      <td class="num" data-label="Labor">${money(r.laborCost)}</td>
      <td class="num" data-label="Material">${money(r.materialCost)}</td>
      <td class="num" data-label="Total"><b>${money(reworkTotal(r))}</b>${r.unpaid?` ${finPayBadge("unpaid")}`:""}</td>
      <td>${finActions(type,r.id)}</td></tr>`).join("");
    summary=`Total loss from rework <b class="${s.costs.rework?"fin-bad":""}">${money(s.costs.rework)}</b>${shownNote(list.length,all.length)}`;
    hint="Corrections and redone work, kept apart from regular labor and materials. Enter rework hours and materials here only (not again under Labor or Materials).";
  }else if(type==="additional"){
    const coIds=new Set(s.changeOrders.map(c=>c.co.id));
    const linkedCos=new Set((p.finance && p.finance.additional || []).map(r=>r.changeOrderId).filter(id=>coIds.has(id)));
    const manualAll=(p.finance && p.finance.additional) || [];
    const manual=manualAll.filter(r=>visible.has(r.id));
    const cos=s.changeOrders.filter(c=>!linkedCos.has(c.co.id) && visible.has(c.co.id));
    head=`<th>Work</th><th>Status</th><th>Approved</th><th class="num">Price</th><th class="num">Exp. materials / labor</th><th class="num">Exp. profit</th><th>Payment</th><th></th>`;
    const coRow=c=>`<tr data-fin-co="${escapeHtml(c.co.id)}" class="fin-co-row">
      <td data-label="Work"><b>🔁 Change order ${escapeHtml(c.co.estimateNumber)}</b><div class="small">From Estimates · revenue counted ${c.approved?"(approved)":"after approval"}</div></td>
      <td data-label="Status"><span class="fin-badge fin-st-${c.approved?"approved":c.co.status==="rejected"?"rejected":"proposed"}">${escapeHtml(coStatusLabel(c.co))}</span></td>
      <td data-label="Approved">—</td>
      <td class="num" data-label="Price"><b>${money(c.total)}</b></td>
      <td class="num" data-label="Expected costs">—</td><td class="num" data-label="Expected profit">—</td>
      <td data-label="Payment"><span class="small">On the invoice</span></td>
      <td><div class="row-actions"><button type="button" class="btn btn-light btn-sm" data-fin-open-co="${escapeHtml(c.co.id)}">Open</button><button type="button" class="btn btn-light btn-sm" data-fin-track-co="${escapeHtml(c.co.id)}" title="Add expected costs and notes for this change order">+ Costs</button></div></td></tr>`;
    body=cos.map(coRow).join("")+manual.map(r=>{
      const linked=r.changeOrderId && coIds.has(r.changeOrderId);
      const co=linked ? s.changeOrders.find(c=>c.co.id===r.changeOrderId) : null;
      const price=co ? co.total : amount(r.price);
      const status=co ? (co.approved ? co.co.status==="completed" ? "completed" : "approved" : "proposed") : r.status;
      return `<tr data-fin-row="${escapeHtml(r.id)}">
      <td data-label="Work"><b>${escapeHtml(r.description || "—")}</b> ${finAttach(r.id)}${co?`<div class="small">🔗 Change order ${escapeHtml(co.co.estimateNumber)} (revenue counted there)</div>`:""}${finNote(r.notes)}</td>
      <td data-label="Status"><span class="fin-badge fin-st-${status}">${escapeHtml(co ? coStatusLabel(co.co) : finLabel(FIN_ADD_STATUSES,r.status))}</span></td>
      <td data-label="Approved">${finDateCell(r.approvalDate)}</td>
      <td class="num" data-label="Price"><b>${money(price)}</b></td>
      <td class="num" data-label="Expected costs">${money(r.materialCost)} / ${money(r.laborCost)}</td>
      <td class="num" data-label="Expected profit">${money(round2(price-amount(r.materialCost)-amount(r.laborCost)))}</td>
      <td data-label="Payment">${co ? `<span class="small">On the invoice</span>` : finPayBadge(r.payStatus)}${!co && r.payStatus==="partial"?`<div class="small">${money(additionalReceived(r))} received</div>`:""}</td>
      <td>${finActions(type,r.id)}</td></tr>`; }).join("");
    summary=`Approved <b>${money(s.approvedAdditional)}</b> (added to revenue)${s.proposedAdditional?` · Proposed <b>${money(s.proposedAdditional)}</b> (not counted yet)`:""}${shownNote(manual.length+cos.length,manualAll.length+s.changeOrders.length-linkedCos.size)}`;
    hint="Work added after the estimate was approved. It adds to revenue only once the client approves it. Change orders made in Estimates appear here automatically; link an entry to a change order to add its expected costs without counting it twice.";
  }

  if(finTotalByHand(p,s,type)) summary+=` · <span class="fin-by-hand">✎ Total set by hand</span> (records ${money(s.recorded[type])})`;

  const empty=`<tr><td colspan="9" class="muted">${finFilterActive() ? "No records match the filters." : "No records yet."}</td></tr>`;
  return `
    <section class="fin-card fin-sec" data-fin-sec="${type}">
      <div class="fin-card-head">
        <h3>${meta.icon} ${escapeHtml(meta.label)}</h3>
        <button type="button" class="btn btn-primary btn-sm" data-fin-add="${type}">+ Add ${escapeHtml(type==="labor" ? "labor / payment" : meta.one.toLowerCase())}</button>
      </div>
      ${hint?`<p class="small">${hint}</p>`:""}
      <div class="table-wrap"><table class="table responsive-table fin-table">
        <thead><tr>${head}</tr></thead><tbody>${body || empty}</tbody>
      </table></div>
      <div class="fin-sec-sum">${summary}</div>
    </section>`;
}

// 💵 Client Payments: everything received from the client for this job. Payments on an invoice are
// saved on that invoice (so the Invoices page, its balance and its status follow); a payment made before
// any invoice exists (a deposit) is saved on the project and can be moved onto the invoice later.
function renderFinPaymentsSection(p, s, tx){
  const F=FIN_FILTER;
  if(F.category && F.category!=="client") return "";
  const all=tx.filter(t=>t.type==="client");
  const list=all.filter(finMatches);
  const rows=list.map(t=>{
    const ref=t.sub==="invoice" ? `inv:${t.id}:${t.payId}` : t.sub==="project" ? `prj::${t.payId}` : "";
    return `<tr data-fin-payment="${escapeHtml(ref)}">
      <td data-label="Date" class="nowrap">${finDateCell(t.date)}</td>
      <td data-label="Amount" class="num fin-good"><b>+${money(t.amount)}</b></td>
      <td data-label="Method">${escapeHtml(t.method || "—")}</td>
      <td data-label="Recorded on">${t.sub==="invoice" ? `🧾 ${escapeHtml(t.where)}` : t.sub==="project" ? `<span class="fin-badge fin-pay-partial">No invoice yet</span>` : `<span class="small">Additional work</span>`}</td>
      <td data-label="Note">${escapeHtml(t.sub ? (t.payNote || "—") : t.title)}</td>
      <td>${ref ? `<div class="row-actions"><button type="button" class="btn btn-light btn-sm" data-fin-pay-edit="${escapeHtml(ref)}">Edit</button><button type="button" class="btn btn-light btn-sm fin-del" data-fin-pay-delete="${escapeHtml(ref)}" aria-label="Delete payment">✕</button></div>` : `<span class="small">Edit in Additional Work</span>`}</td>
    </tr>`; }).join("");
  const remaining=s.clientBalance;
  return `
    <section class="fin-card fin-sec" data-fin-sec="payments">
      <div class="fin-card-head">
        <h3>💵 Client Payments <span class="small">(money received)</span></h3>
        <button type="button" class="btn btn-primary btn-sm" data-fin-pay-new>+ Record payment</button>
      </div>
      <p class="small">Every payment received from the client for this job. A payment recorded on an invoice also updates that invoice (paid, balance, status). A deposit received before the invoice is made can be recorded here with "No invoice yet" and moved onto the invoice later (Edit → Recorded on).</p>
      <div class="fin-pay-summary">
        <div><span>Total revenue</span><b>${money(s.totalRevenue)}</b></div>
        <div><span>Invoiced</span><b>${money(s.invoiced)}</b></div>
        <div><span>Received</span><b class="fin-good">${money(s.collected)}</b></div>
        <div><span>Remaining to collect</span><b class="${remaining>0?"fin-bad":""}">${money(remaining)}</b></div>
      </div>
      <div class="table-wrap"><table class="table responsive-table fin-table">
        <thead><tr><th>Date</th><th class="num">Amount</th><th>Method</th><th>Recorded on</th><th>Note</th><th></th></tr></thead>
        <tbody>${rows || `<tr><td colspan="6" class="muted">${finFilterActive() ? "No payments match the filters." : "No payments received yet."}</td></tr>`}</tbody>
      </table></div>
      <div class="fin-sec-sum">Received <b>${money(s.collected)}</b>${s.invoices.length ? ` · invoice balance ${money(s.receivables)}` : " · no invoice yet"}${finFilterActive() && list.length!==all.length ? `<span class="small"> · showing ${list.length} of ${all.length}</span>` : ""}</div>
    </section>`;
}

// The payment form. ref: "inv:<invoiceId>:<paymentId>" or "prj::<paymentId>" (edit), or nothing (new).
function openClientPaymentForm(ref){
  const p=getProject(EDITING_PROJECT_ID);
  if(!p) return;
  const s=financeSummary(p);
  let pay={id:uid("pay"), date:localISODate(), amount:"", method:"Check", note:""}, where="";
  if(ref){
    const [kind,invId,payId]=ref.split(":");
    if(kind==="inv"){
      const inv=s.invoices.find(i=>i.id===invId);
      const x=inv && inv.payments.find(y=>y.id===payId);
      if(!x) return;
      pay=clone(x); where=invId;
    }else{
      const x=((p.finance || {}).clientPayments || []).find(y=>y.id===payId);
      if(!x) return;
      pay=clone(x); where="";
    }
  }else{
    // The invoice that still has something to pay, otherwise the first one; none = no invoice yet.
    const open=s.invoices.find(i=>i.balance>0) || s.invoices[0];
    where=open ? open.id : "";
  }
  FIN_EDIT={projectId:p.id, type:"payment", id:pay.id, isNew:!ref, ref:ref || ""};
  $("finModalTitle").textContent=ref ? "Edit client payment" : "Record client payment";
  const v=x=>escapeHtml(String(x ?? ""));
  const invOptions=s.invoices.map(i=>`<option value="${v(i.id)}"${i.id===where?" selected":""}>🧾 ${v(i.invoiceNumber)} · total ${money(i.total)} · balance ${money(i.balance)}</option>`).join("");
  $("finFormFields").innerHTML=`<div class="form-grid two fin-form-grid">
    <div class="field"><label for="finPayAmount">Amount received ($) *</label><input id="finPayAmount" type="number" min="0" step="0.01" inputmode="decimal" value="${pay.amount ? v(pay.amount) : ""}"></div>
    <div class="field"><label for="finPayDate">Date received</label><input id="finPayDate" type="date" value="${v(pay.date)}"></div>
    <div class="field"><label for="finPayMethod">Method</label><select id="finPayMethod">${INVOICE_PAYMENT_METHODS.map(m=>`<option${m===pay.method?" selected":""}>${v(m)}</option>`).join("")}</select></div>
    <div class="field"><label for="finPayWhere">Recorded on</label><select id="finPayWhere">${invOptions}<option value=""${where===""?" selected":""}>No invoice yet (deposit / direct payment)</option></select></div>
    <div class="field span-2"><label for="finPayNote">Note</label><input id="finPayNote" type="text" value="${v(pay.note)}" placeholder="Check #, deposit, final payment…"></div>
    <div class="field span-2 small" id="finPayHint">${s.invoices.length ? "" : "This job has no invoice yet: the payment is saved on the project. Once the invoice is made, edit the payment and choose the invoice."}</div>
  </div>`;
  $("finFormAttachments").innerHTML="";
  $("finFormAttachments").dataset.owner="";
  $("finFormDelete").hidden=!ref;
  $("finFormSave").disabled=false;
  openModal("finModal");
  $("finPayAmount").focus();
}

// Removes a payment from where it is stored. Returns false when it could not be saved.
function removeClientPayment(projectId, ref){
  const [kind,invId,payId]=ref.split(":");
  if(kind==="inv"){
    const list=loadInvoices();
    const i=list.findIndex(x=>x.id===invId);
    if(i<0) return true;
    const inv=list[i];
    list[i]={...computeInvoice(normalizeInvoice({...inv, payments:inv.payments.filter(x=>x.id!==payId)})), updatedAt:nowISO()};
    return saveInvoices(list);
  }
  return !!deleteFinanceRecord(projectId,"clientPayments",payId);
}

function submitClientPaymentForm(){
  const {projectId, ref, id, isNew}=FIN_EDIT;
  const amt=num($("finPayAmount").value);
  if(!(amt>0)){ alert("Please enter the amount received (more than $0)."); $("finPayAmount").focus(); return; }
  const pay={id, date:$("finPayDate").value || localISODate(), amount:round2(amount(amt)), method:$("finPayMethod").value, note:$("finPayNote").value.trim()};
  const where=$("finPayWhere").value;
  const list=loadInvoices();
  const inv=where ? list.find(x=>x.id===where) : null;
  if(where && !inv){ alert("That invoice no longer exists."); return; }
  if(inv){
    const others=inv.payments.filter(x=>x.id!==id).reduce((t,x)=>t+amount(x.amount),0);
    const left=round2(computeInvoice(inv).total-others);
    if(pay.amount>left && !confirm(`Invoice ${inv.invoiceNumber} has ${money(Math.max(0,left))} left to pay. Record ${money(pay.amount)} anyway?`)) return;
  }
  if(isNew){
    const p=getProject(projectId);
    const s=p && financeSummary(p);
    const same=s && financeTransactions(p,s).some(t=>t.type==="client" && t.payId && t.date===pay.date && round2(t.amount)===pay.amount);
    if(same && !confirm(`A ${money(pay.amount)} payment on ${formatDate(pay.date)} is already recorded for this job.\n\nRecord it again?`)) return;
  }
  $("finFormSave").disabled=true;
  // Editing: take it out of its old place first (it may move between invoice and project).
  if(ref && !removeClientPayment(projectId,ref)){ $("finFormSave").disabled=false; return; }
  let ok;
  if(inv){
    const fresh=loadInvoices();
    const i=fresh.findIndex(x=>x.id===inv.id);
    const cur=fresh[i];
    fresh[i]={...computeInvoice(normalizeInvoice({...cur, payments:[...cur.payments.filter(x=>x.id!==id), pay]})), updatedAt:nowISO()};
    ok=saveInvoices(fresh);
  }else{
    ok=!!saveFinanceRecord(projectId,"clientPayments",pay);
  }
  if(!ok){ $("finFormSave").disabled=false; return; }
  FIN_EDIT=null;
  closeModal("finModal");
  if(typeof renderInvoicesPage==="function") renderInvoicesPage();
  afterFinanceChange(isNew ? `Payment of ${money(pay.amount)} recorded${inv ? ` on ${inv.invoiceNumber}` : ""}.` : "Payment saved.");
}

function confirmDeleteClientPayment(ref){
  if(!confirm("Delete this payment? The amount received and the balance are recalculated.")) return false;
  if(!removeClientPayment(EDITING_PROJECT_ID,ref)) return false;
  if(typeof renderInvoicesPage==="function") renderInvoicesPage();
  afterFinanceChange("Payment deleted.");
  return true;
}

function renderFinHistory(tx){
  const list=tx.filter(t=>!t.linked && finMatches(t));
  const eff={cost:["Cost","−","fin-bad"], cashout:["Paid out","−",""], revenue:["Revenue","+","fin-good"], cashin:["Received","+","fin-good"], info:["Not counted","",""]};
  const typeLabel=t=>t.type==="client" ? "Client payment" : t.sub==="payment" ? "Payroll payment" : t.sub==="co" ? "Change order" : FIN_SECTIONS[t.type].label;
  return `
    <section class="fin-card" data-fin-sec="history">
      <h3>🧾 Transaction history</h3>
      <p class="small">Every money event of this project, newest first: costs, payroll payments, approved additional work and payments received from the client (from the project's invoices).</p>
      <div class="table-wrap"><table class="table responsive-table fin-table fin-history">
        <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Employee / Supplier</th><th class="num">Amount</th><th>Status</th></tr></thead>
        <tbody>${list.map(t=>{ const [label,sign,cls]=eff[t.effect]; return `<tr>
          <td data-label="Date" class="nowrap">${finDateCell(t.date)}</td>
          <td data-label="Type">${escapeHtml(typeLabel(t))}</td>
          <td data-label="Description">${escapeHtml(t.title)}${t.note?`<div class="small">${escapeHtml(t.note)}</div>`:""}</td>
          <td data-label="Employee / Supplier">${escapeHtml(t.person || "—")}</td>
          <td data-label="Amount" class="num nowrap ${cls}">${sign}${money(t.amount)}<div class="small">${label}</div></td>
          <td data-label="Status">${t.pay ? finPayBadge(t.pay) : "—"}</td>
        </tr>`; }).join("") || `<tr><td colspan="6" class="muted">${finFilterActive() ? "Nothing matches the filters." : "No transactions yet."}</td></tr>`}</tbody>
      </table></div>
    </section>`;
}

async function fillFinanceAttachmentBadges(projectId){
  const counts=await financeAttachmentCounts(projectId);
  if(EDITING_PROJECT_ID!==projectId) return;
  $("pmFinancePane").querySelectorAll("[data-fin-attach]").forEach(el=>{
    const n=counts[el.dataset.finAttach] || 0;
    el.hidden=!n;
    el.textContent=n ? `📎 ${n}` : "";
    el.title=n ? `${n} attachment${n===1?"":"s"}` : "";
  });
}

/* ---------- Record form ---------- */

// [key, label, type, options]. type: text, number, money, date, select, check, textarea, total, payments.
function finFormFields(type, p){
  const people={list:"finPeopleList"};
  if(type==="materials") return [
    ["name","Material name","text",{req:true,span:2,placeholder:"e.g. SW Duration 5 gal"}],
    ["store","Store / Supplier","text",{list:"finStoreList",placeholder:"Home Depot"}],
    ["date","Purchase date","date"],
    ["qty","Quantity","number"],
    ["unit","Unit","text",{placeholder:"gal, pcs, sheets, box"}],
    ["unitPrice","Unit price ($)","money"],
    ["_total","Total price","total"],
    ["paid","Paid","check",{hint:"Uncheck when it is bought on account and not paid yet."}],
    ["notes","Notes","textarea",{span:2}]
  ];
  if(type==="labor") return [
    ["worker","Employee / Contractor","text",{req:true,...people}],
    ["date","Work date","date"],
    ["description","Work description","text",{span:2,placeholder:"e.g. Drywall hanging, 2nd floor"}],
    ["mode","Payment type","select",{options:[{key:"hourly",label:"Hours × hourly rate"},{key:"fixed",label:"Fixed payment"}]}],
    ["hours","Hours","number",{when:"mode=hourly"}],
    ["rate","Hourly rate ($)","money",{when:"mode=hourly"}],
    ["fixedAmount","Fixed payment ($)","money",{when:"mode=fixed"}],
    ["_total","Total payment (accrued)","total"],
    ["payments","Payments made","payments",{span:2}],
    ["notes","Notes","textarea",{span:2}]
  ];
  if(type==="basic") return [
    ["category","Category","select",{options:FIN_BASIC_CATEGORIES}],
    ["date","Date","date"],
    ["description","Description","text",{span:2,placeholder:"e.g. Dumpster 10 yd"}],
    ["amount","Amount ($)","money",{req:true}],
    ["paid","Paid","check",{hint:"Uncheck when the bill is not paid yet."}],
    ["notes","Notes","textarea",{span:2}]
  ];
  if(type==="unexpected") return [
    ["description","Expense description","text",{req:true,span:2}],
    ["reason","Reason (why it was not in the estimate)","text",{span:2}],
    ["amount","Amount ($)","money",{req:true}],
    ["date","Date","date"],
    ["responsible","Responsible person","text",people],
    ["paid","Paid","check"],
    ["notes","Notes","textarea",{span:2}]
  ];
  if(type==="rework") return [
    ["description","Description of rework","text",{req:true,span:2}],
    ["reason","Reason for rework","text",{span:2,placeholder:"e.g. Wrong paint color, failed inspection"}],
    ["responsible","Responsible employee / contractor","text",people],
    ["date","Date","date"],
    ["laborCost","Labor cost ($)","money"],
    ["materialCost","Material cost ($)","money"],
    ["_total","Total rework cost","total"],
    ["paid","Paid","check"],
    ["notes","Notes","textarea",{span:2}]
  ];
  if(type==="additional"){
    const cos=finChangeOrders(p);
    return [
      ["description","Work description","text",{req:true,span:2}],
      ["changeOrderId","Linked change order","select",{options:[{key:"",label:"None (track here)"},...cos.map(c=>({key:c.co.id,label:`${c.co.estimateNumber} · ${money(c.total)} · ${coStatusLabel(c.co)}`}))],
        hint:cos.length ? "Linked: price, approval and payment come from the change order and its invoice." : "No change orders for this job."}],
      ["status","Status","select",{options:FIN_ADD_STATUSES,when:"changeOrderId="}],
      ["price","Additional work price ($)","money",{when:"changeOrderId="}],
      ["approvalDate","Approval date","date"],
      ["date","Date proposed","date"],
      ["materialCost","Expected material costs ($)","money"],
      ["laborCost","Expected labor costs ($)","money"],
      ["_total","Expected profit","total"],
      ["payStatus","Payment status","select",{options:FIN_PAY_STATES,when:"changeOrderId="}],
      ["received","Amount received ($)","money",{when:"payStatus=partial"}],
      ["notes","Notes","textarea",{span:2}]
    ];
  }
  return [];
}

function finFieldHtml([k,label,type,o={}], rec){
  const id="finF_"+k;
  const v=rec[k];
  const when=o.when ? ` data-fin-when="${escapeHtml(o.when)}"` : "";
  const span=o.span ? " span-2" : "";
  const val=x=>escapeHtml(String(x ?? ""));
  let input="";
  if(type==="text") input=`<input id="${id}" type="text" data-fin-field="${k}" value="${val(v)}"${o.req?" required":""}${o.list?` list="${o.list}"`:""}${o.placeholder?` placeholder="${val(o.placeholder)}"`:""} autocomplete="off">`;
  else if(type==="number" || type==="money") input=`<input id="${id}" type="number" min="0" step="${type==="money"?"0.01":"any"}" inputmode="decimal" data-fin-field="${k}" value="${v ? val(v) : ""}"${o.req?" required":""}>`;
  else if(type==="date") input=`<input id="${id}" type="date" data-fin-field="${k}" value="${val(v)}">`;
  else if(type==="select") input=`<select id="${id}" data-fin-field="${k}">${o.options.map(x=>`<option value="${val(x.key)}"${x.key===(v ?? "")?" selected":""}>${escapeHtml(x.label)}</option>`).join("")}</select>`;
  else if(type==="textarea") input=`<textarea id="${id}" rows="2" data-fin-field="${k}">${val(v)}</textarea>`;
  else if(type==="check") return `<div class="field fin-check"${when}><label class="check"><input id="${id}" type="checkbox" data-fin-field="${k}"${v?" checked":""}> <span>${escapeHtml(label)}</span></label>${o.hint?`<span class="small">${escapeHtml(o.hint)}</span>`:""}</div>`;
  else if(type==="total") return `<div class="field"${when}><label>${escapeHtml(label)}</label><div class="fin-total-out" id="finFormTotal">$0.00</div></div>`;
  else if(type==="payments") return `<div class="field span-2 fin-payments"${when}><label>${escapeHtml(label)}</label><div id="finPayRows"></div>
      <div class="btn-row"><button type="button" class="btn btn-light btn-sm" data-fin-pay="add">+ Add payment</button><button type="button" class="btn btn-light btn-sm" data-fin-pay="rest">Pay remaining balance</button></div>
      <div class="small" id="finPaySummary"></div></div>`;
  return `<div class="field${span}"${when}><label for="${id}">${escapeHtml(label)}${o.req?" *":""}</label>${input}${o.hint?`<span class="small">${escapeHtml(o.hint)}</span>`:""}</div>`;
}

function finPayRowHtml(x){
  const v=s=>escapeHtml(String(s ?? ""));
  return `<div class="fin-pay-row" data-pay-id="${v(x.id)}">
    <input type="date" class="fin-pay-date" value="${v(x.date)}" aria-label="Payment date">
    <input type="number" class="fin-pay-amount" min="0" step="0.01" inputmode="decimal" value="${x.amount ? v(x.amount) : ""}" aria-label="Amount paid" placeholder="Amount">
    <input type="text" class="fin-pay-note" value="${v(x.note)}" aria-label="Payment note" placeholder="Note (cash, check #…)">
    <button type="button" class="btn-icon" data-fin-pay="remove" aria-label="Remove payment">✕</button>
  </div>`;
}

function openFinanceForm(type, recordId, preset){
  const p=getProject(EDITING_PROJECT_ID);
  if(!p) return;
  let rec;
  if(type==="plan"){ openFinancePlan(p); return; }
  if(recordId){
    rec=finRecords(p,type).find(r=>r.id===recordId);
    if(!rec) return;
    rec=clone(rec);
  }else{
    const today=localISODate();
    rec={id:uid(type==="materials" ? "mat" : "fin"), date:today, ...(preset || {})};
    if(type==="labor") rec.mode="hourly";
    if(type==="basic") rec.category="other";
    if(type==="additional"){ rec.status=rec.status || "proposed"; rec.payStatus="unpaid"; }
  }
  if(["materials","basic","unexpected","rework"].includes(type)) rec.paid=!rec.unpaid;
  FIN_EDIT={projectId:p.id, type, id:rec.id, isNew:!recordId, payments:clone(rec.payments || [])};
  $("finModalTitle").textContent=`${recordId ? "Edit" : "Add"} ${FIN_SECTIONS[type].one.toLowerCase()}`;
  const fields=finFormFields(type,p);
  const people=financePeople(p).map(([,n])=>n);
  const stores=[...new Set(loadProjects().flatMap(x=>(x.materials || []).map(m=>m.store)).filter(Boolean))].sort();
  $("finFormFields").innerHTML=`<div class="form-grid two fin-form-grid">${fields.map(f=>finFieldHtml(f,rec)).join("")}</div>
    <datalist id="finPeopleList">${people.map(n=>`<option value="${escapeHtml(n)}">`).join("")}</datalist>
    <datalist id="finStoreList">${stores.map(n=>`<option value="${escapeHtml(n)}">`).join("")}</datalist>`;
  if(type==="labor") renderFinPayRows();
  $("finFormDelete").hidden=!recordId;
  $("finFormSave").disabled=false;
  updateFinForm();
  renderFinFormAttachments();
  openModal("finModal");
  const first=$("finFormFields").querySelector("input,select,textarea");
  if(first) first.focus();
}

function openFinancePlan(p){
  const s=financeSummary(p);
  const plan=(p.finance && p.finance.plan) || {};
  FIN_EDIT={projectId:p.id, type:"plan", id:"plan", isNew:false};
  $("finModalTitle").textContent="Planned budget";
  const f=(k,label)=>`<div class="field"><label for="finP_${k}">${escapeHtml(label)}</label><input id="finP_${k}" type="number" min="0" step="0.01" inputmode="decimal" data-fin-plan="${k}" value="${plan[k] || ""}"></div>`;
  $("finFormFields").innerHTML=`
    <p class="small">What this job was expected to cost when it was priced. Compared with the actual costs in "Estimate vs actual".</p>
    <div class="form-grid two">
      ${f("materials","Planned materials ($)")}${f("labor","Planned labor ($)")}
      ${f("basic","Planned basic expenses ($)")}${f("unexpected","Contingency for unexpected expenses ($)")}
      ${f("rework","Planned rework ($)")}
      ${s.contractSource==="manual" ? `<div class="field"><label for="finP_contract">Original contract value ($)</label><input id="finP_contract" type="number" min="0" step="0.01" inputmode="decimal" value="${(p.finance && p.finance.contractValue) || ""}"><span class="small">This job has no estimate, so its contract value is entered here.</span></div>`
        : `<div class="field"><label>Original contract value</label><div class="fin-total-out">${money(s.originalContract)}</div><span class="small">From estimate ${escapeHtml(s.estimate.estimateNumber)}.</span></div>`}
    </div>
    <div class="fin-line fin-total"><span>Planned total costs</span><b id="finPlanTotal">${money(s.plannedCosts)}</b></div>`;
  $("finFormAttachments").innerHTML="";
  $("finFormAttachments").dataset.owner="";
  $("finFormDelete").hidden=true;
  $("finFormSave").disabled=false;
  openModal("finModal");
  $("finP_materials").focus();
}

function finTotalByHand(p, s, key){ return finOverride(p,key)!==null && (key!=="contract" || s.contractSource==="estimate"); }

// Click on a figure: type its total by hand. Total revenue = contract + additional work, so typing
// the revenue sets the contract value.
function openFinanceTotal(key){
  const p=getProject(EDITING_PROJECT_ID);
  if(!p || (key!=="revenue" && !FIN_TOTALS[key])) return;
  const s=financeSummary(p);
  const isRevenue=key==="revenue", target=isRevenue ? "contract" : key;
  const label=isRevenue ? "Total project revenue" : FIN_TOTALS[key];
  const now=isRevenue ? s.totalRevenue : key==="contract" ? s.originalContract : key==="additional" ? s.approvedAdditional : s.costs[key];
  const est=s.contractSource==="estimate";
  const hint=isRevenue ? `Contract + approved additional work (${money(s.approvedAdditional)}). The contract value changes to match${est ? "; the estimate itself does not change" : ""}.`
    : key==="contract" ? (est ? `Estimate ${escapeHtml(s.estimate.estimateNumber)}: ${money(s.recorded.contract)}. The estimate itself does not change.` : "This job has no estimate, so its contract value is entered here.")
    : `Records add up to ${money(s.recorded[key])}. They are kept; while the total is set by hand, adding or editing records does not change it.`;
  FIN_EDIT={projectId:p.id, type:"total", id:key, isNew:false};
  $("finModalTitle").textContent=`Change ${label.toLowerCase()}`;
  $("finFormFields").innerHTML=`<div class="field"><label for="finTotalValue">${escapeHtml(label)} ($)</label>
      <input id="finTotalValue" type="number" min="0" step="0.01" inputmode="decimal" value="${now}"><span class="small">${hint}</span></div>
    ${finTotalByHand(p,s,target) ? `<button type="button" class="btn btn-light btn-sm" data-fin-total-reset="${target}">↺ Use the ${target==="contract" ? "estimate" : "records"} total (${money(s.recorded[target])})</button>` : ""}`;
  $("finFormAttachments").innerHTML="";
  $("finFormAttachments").dataset.owner="";
  $("finFormDelete").hidden=true;
  $("finFormSave").disabled=false;
  openModal("finModal");
  $("finTotalValue").focus();
  $("finTotalValue").select();
}

function submitFinanceTotal(){
  const {projectId, id:key}=FIN_EDIT;
  const el=$("finTotalValue");
  const stop=msg=>{ alert(msg); el.focus(); };
  if(!el.value.trim() || !Number.isFinite(Number(el.value))){ stop("Please enter an amount (0 is allowed)."); return; }
  if(Number(el.value)<0){ stop("The amount cannot be negative."); return; }
  const p=getProject(projectId);
  if(!p){ alert("This project no longer exists."); return; }
  const s=financeSummary(p);
  let value=finMoney(el.value), target=key;
  if(key==="revenue"){
    if(value<s.approvedAdditional){ stop(`Total revenue cannot be less than the approved additional work (${money(s.approvedAdditional)}). Change that figure first.`); return; }
    value=round2(value-s.approvedAdditional);
    target="contract";
  }
  // The same total as the records: nothing to keep by hand.
  const manualContract=target==="contract" && s.contractSource==="manual";
  applyFinanceTotal(projectId,target,!manualContract && value===s.recorded[target] ? null : value);
}

function applyFinanceTotal(projectId, key, value){
  if(!saveFinanceOverride(projectId,key,value)) return;
  FIN_EDIT=null;
  closeModal("finModal");
  afterFinanceChange(`${FIN_TOTALS[key]} saved.`);
}

// Added to the message after a record changes while its total is set by hand.
function finByHandNote(p, type){
  return p && finOverride(p,type)!==null ? ` ${FIN_TOTALS[type]} is set by hand, so it did not change.` : "";
}

function readFinPayRows(){
  return [...$("finPayRows").querySelectorAll(".fin-pay-row")].map(r=>({
    id:r.dataset.payId, date:r.querySelector(".fin-pay-date").value,
    amount:r.querySelector(".fin-pay-amount").value, note:r.querySelector(".fin-pay-note").value.trim()
  }));
}

function renderFinPayRows(){
  $("finPayRows").innerHTML=FIN_EDIT.payments.map(finPayRowHtml).join("") || `<div class="small muted">No payments yet.</div>`;
}

function readFinForm(){
  const out={id:FIN_EDIT.id};
  $("finFormFields").querySelectorAll("[data-fin-field]").forEach(el=>{
    const k=el.dataset.finField;
    out[k]=el.type==="checkbox" ? el.checked : el.value;
  });
  if("paid" in out){ out.unpaid=!out.paid; delete out.paid; }
  if(FIN_EDIT.type==="labor") out.payments=readFinPayRows();
  return out;
}

// Shows / hides dependent fields and the computed total while typing.
function updateFinForm(){
  if(FIN_EDIT && ["payment","total","misc"].includes(FIN_EDIT.type)) return;
  if(!FIN_EDIT || FIN_EDIT.type==="plan"){
    if(FIN_EDIT && FIN_EDIT.type==="plan"){
      const t=[...$("finFormFields").querySelectorAll("[data-fin-plan]")].reduce((s,el)=>s+amount(el.value),0);
      $("finPlanTotal").textContent=money(t);
    }
    return;
  }
  const r=readFinForm();
  $("finFormFields").querySelectorAll("[data-fin-when]").forEach(el=>{
    const [k,v]=el.dataset.finWhen.split("=");
    el.hidden=String(r[k] ?? "")!==v;
  });
  const out=$("finFormTotal");
  const type=FIN_EDIT.type;
  let total=0;
  if(type==="materials") total=materialLineTotal(r);
  else if(type==="labor") total=laborTotal(r);
  else if(type==="rework") total=reworkTotal(r);
  else if(type==="additional"){
    const co=r.changeOrderId ? finChangeOrders(getProject(FIN_EDIT.projectId)).find(c=>c.co.id===r.changeOrderId) : null;
    total=round2((co ? co.total : amount(r.price))-amount(r.materialCost)-amount(r.laborCost));
  }
  if(out){ out.textContent=money(total); out.classList.toggle("fin-bad",total<0); }
  if(type==="labor"){
    const paid=round2(r.payments.reduce((t,x)=>t+amount(x.amount),0));
    const bal=round2(total-paid);
    const earned=laborEarned(r), extra=round2(paid-earned);
    const st=paid>0 && paid>=total ? "paid" : paid>0 ? "partial" : total>0 ? "unpaid" : "paid";
    $("finPaySummary").innerHTML=`Paid <b>${money(paid)}</b> of ${money(total)} · Balance <b>${money(Math.max(0,bal))}</b> · ${finPayBadge(st)}${earned>0 && extra>0?` <span class="fin-bad">Paid ${money(extra)} more than earned</span>`:""}`;
  }
}

// The attachments box of the record form. The box (with its file input) is drawn at once; only
// the list of files is filled in when IndexedDB answers, so a file chosen meanwhile is never lost.
async function renderFinFormAttachments(){
  const box=$("finFormAttachments");
  if(!FIN_EDIT || FIN_EDIT.type==="plan" || FIN_EDIT.type==="payment"){ box.innerHTML=""; return; }
  const ownerId=finAttachOwnerId(FIN_EDIT.projectId,FIN_EDIT.id);
  if(box.dataset.owner!==ownerId || !box.querySelector(".fin-attach-list")){
    box.dataset.owner=ownerId;
    box.innerHTML=`<div class="fin-attachments">
      <div class="fin-attach-head"><b>📎 Attachments</b> <span class="small">Receipts, invoices, photos, documents (max 15 MB each). Saved right away, in this browser.</span></div>
      <ul class="fin-attach-list"><li class="small muted">Loading…</li></ul>
      <label class="btn btn-light btn-sm">📎 Attach files<input type="file" multiple hidden data-fin-att-input accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.heic,.heif"></label>
      <span class="small" id="finAttStatus" aria-live="polite"></span>
    </div>`;
  }
  const ul=box.querySelector(".fin-attach-list");
  let list=[];
  try{ list=await listPhotos("fin",ownerId); }catch(e){
    ul.innerHTML=`<li class="small muted">Attachments are not available in this browser.</li>`;
    return;
  }
  if(box.dataset.owner!==ownerId) return; // the form switched to another record meanwhile
  ul.innerHTML=list.map(a=>`<li data-att="${escapeHtml(a.id)}">
      <button type="button" class="btn-link" data-fin-att="view">${String(a.type || "").startsWith("image/") ? "🖼" : "📄"} ${escapeHtml(a.name || "Attachment")}</button>
      <span class="small">${a.size ? Math.max(1,Math.round(a.size/1024)).toLocaleString("en-US")+" KB" : ""}</span>
      <button type="button" class="btn-icon" data-fin-att="delete" aria-label="Delete attachment">✕</button></li>`).join("") || `<li class="small muted">No attachments yet.</li>`;
}

function finDuplicateOf(p, type, rec){
  const sameText=(a,b)=>String(a || "").trim().toLowerCase()===String(b || "").trim().toLowerCase();
  return finRecords(p,type).find(r=>r.id!==rec.id && (r.date || "")===(rec.date || "") &&
    round2(type==="additional" ? amount(r.price) : finRecordCost(type,r))===round2(type==="additional" ? amount(rec.price) : finRecordCost(type,rec)) &&
    sameText(r.name || r.description || r.worker,rec.name || rec.description || rec.worker) &&
    (type!=="labor" || sameText(r.worker,rec.worker))) || null;
}

function submitFinanceForm(){
  if(!FIN_EDIT || $("finFormSave").disabled) return;
  if(FIN_EDIT.type==="payment"){ submitClientPaymentForm(); return; }
  if(FIN_EDIT.type==="total"){ submitFinanceTotal(); return; }
  if(FIN_EDIT.type==="misc"){ submitMiscExpense(); return; } // js/financials.js
  const {projectId, type}=FIN_EDIT;
  if(type==="plan"){
    const plan={};
    $("finFormFields").querySelectorAll("[data-fin-plan]").forEach(el=>{ const v=finMoney(el.value); if(v) plan[el.dataset.finPlan]=v; });
    const cv=$("finP_contract") ? finMoney($("finP_contract").value) : undefined;
    if(!saveFinancePlan(projectId,plan,cv)) return;
    FIN_EDIT=null;
    closeModal("finModal");
    afterFinanceChange("Planned budget saved.");
    return;
  }
  const raw=readFinForm();
  // Required fields
  const fields=finFormFields(type,getProject(projectId));
  for(const [k,label,ftype,o={}] of fields){
    if(!o.req) continue;
    const el=$("finF_"+k);
    if(el && el.closest("[hidden]")) continue;
    const empty=ftype==="money" ? !(amount(raw[k])>0) : !String(raw[k] || "").trim();
    if(empty){ alert(`Please enter ${label.replace(/\s*\(\$\)/,"").toLowerCase()}.`); if(el) el.focus(); return; }
  }
  // Amounts and quantities are never negative (a typo like "-3" is refused, not silently made 0).
  for(const [k,label,ftype] of fields){
    if((ftype==="number" || ftype==="money") && num(raw[k])<0){ alert(`${label.replace(/\s*\(\$\)/,"")} cannot be negative.`); const el=$("finF_"+k); if(el) el.focus(); return; }
  }
  if(type==="labor"){
    if(raw.payments.some(x=>num(x.amount)<0)){ alert("A payment amount cannot be negative."); return; }
    if(raw.payments.some(x=>x.amount!=="" && !(amount(x.amount)>0))){ alert("A payment amount must be more than $0."); return; }
    raw.payments=raw.payments.filter(x=>amount(x.amount)>0).map(x=>({...x, date:x.date || localISODate()}));
  }
  if(type==="additional" && raw.changeOrderId){ delete raw.price; raw.status="approved"; raw.payStatus="unpaid"; delete raw.received; }
  const norm=FIN_NORMALIZERS[type] ? FIN_NORMALIZERS[type](raw) : normalizeMaterials([raw])[0];
  if(!norm){ alert("Please fill in the record first."); return; }
  const p=getProject(projectId);
  if(!p){ alert("This project no longer exists."); return; }
  if(FIN_EDIT.isNew){
    const dup=finDuplicateOf(p,type,norm);
    if(dup && !confirm("A record with the same date, description and amount already exists for this project.\n\nAdd it anyway?")) return;
  }
  $("finFormSave").disabled=true; // one save per click: no double records
  const saved=saveFinanceRecord(projectId,type,norm);
  if(!saved){ $("finFormSave").disabled=false; return; }
  const wasNew=FIN_EDIT.isNew;
  FIN_EDIT=null;
  closeModal("finModal");
  afterFinanceChange(`${FIN_SECTIONS[type].one} ${wasNew ? "added" : "saved"}.${finByHandNote(saved,type)}`);
}

function afterFinanceChange(message){
  const p=getProject(EDITING_PROJECT_ID);
  if(p){
    updateMaterialTotals(p.materials);
    if(!$("pmFinancePane").hidden) renderFinanceDashboard();
  }
  renderCrmBoard();
  if(typeof renderFinancialsPage==="function" && !$("page-financials").hidden) renderFinancialsPage();
  if(message) showToast(message);
}

function confirmDeleteFinanceRecord(type, id){
  const p=getProject(EDITING_PROJECT_ID);
  if(!p) return false;
  const r=finRecords(p,type).find(x=>x.id===id);
  if(!r) return false;
  const what=r.name || r.description || r.worker || FIN_SECTIONS[type].one;
  if(!confirm(`Delete this ${FIN_SECTIONS[type].one.toLowerCase()}: "${what}"?${type==="labor" && r.payments ? "\n\nIts payment history is deleted too." : ""}`)) return false;
  if(!deleteFinanceRecord(p.id,type,id)) return false;
  afterFinanceChange(`${FIN_SECTIONS[type].one} deleted.${finByHandNote(p,type)}`);
  return true;
}

// Cancelling a new record also removes the files attached to it meanwhile.
function closeFinanceForm(){
  if(FIN_EDIT && FIN_EDIT.isNew && FIN_EDIT.type!=="plan" && FIN_EDIT.type!=="payment") deleteOwnerPhotos("fin",finAttachOwnerId(FIN_EDIT.projectId,FIN_EDIT.id)).then(()=>fillFinanceAttachmentBadges(EDITING_PROJECT_ID));
  FIN_EDIT=null;
  closeModal("finModal");
}

async function handleFinAttachClick(e){
  const btn=e.target.closest("[data-fin-att]");
  if(!btn || !FIN_EDIT) return;
  const attId=btn.closest("[data-att]").dataset.att;
  if(btn.dataset.finAtt==="view"){
    const a=await getPhoto(attId);
    if(!a) return;
    const url=URL.createObjectURL(a.blob);
    if(String(a.type || "").startsWith("image/")) openPhotoViewer(url,a.name);
    else{
      const link=document.createElement("a");
      link.href=url; link.target="_blank"; link.rel="noopener"; link.download=a.name || "attachment";
      document.body.appendChild(link); link.click(); link.remove();
    }
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }else if(btn.dataset.finAtt==="delete"){
    if(!confirm("Delete this attachment?")) return;
    await deletePhotoIds([attId]);
    await renderFinFormAttachments();
    fillFinanceAttachmentBadges(EDITING_PROJECT_ID);
  }
}

async function handleFinAttachInput(e){
  const input=e.target;
  if(!input.matches("[data-fin-att-input]") || !FIN_EDIT) return;
  const files=[...input.files];
  input.value="";
  if(!files.length) return;
  const {projectId, id}=FIN_EDIT;
  $("finAttStatus").textContent=`Adding ${files.length} file(s)…`;
  try{
    const {added,failed}=await addFinanceAttachments(projectId,id,files);
    if($("finAttStatus")) $("finAttStatus").textContent="";
    await renderFinFormAttachments();
    fillFinanceAttachmentBadges(projectId);
    if(added) showToast(`${added} attachment(s) added.`);
    if(failed) alert(`${failed} file(s) could not be added (larger than 15 MB).`);
  }catch(err){
    if($("finAttStatus")) $("finAttStatus").textContent="";
    alert("Could not save the attachment. The browser storage may be full.");
  }
}

function handleFinancePaneClick(e){
  const t=e.target;
  const add=t.closest("[data-fin-add]");
  if(add){ openFinanceForm(add.dataset.finAdd); return; }
  const total=t.closest("[data-fin-total]");
  if(total){ openFinanceTotal(total.dataset.finTotal); return; }
  if(t.closest("[data-fin-pay-new]")){ openClientPaymentForm(); return; }
  const payEdit=t.closest("[data-fin-pay-edit]");
  if(payEdit){ openClientPaymentForm(payEdit.dataset.finPayEdit); return; }
  const payDel=t.closest("[data-fin-pay-delete]");
  if(payDel){ confirmDeleteClientPayment(payDel.dataset.finPayDelete); return; }
  const jump=t.closest("[data-fin-jump]");
  if(jump){ const sec=$("pmFinancePane").querySelector(`[data-fin-sec="${CSS.escape(jump.dataset.finJump)}"]`); if(sec) sec.scrollIntoView({block:"start"}); return; }
  const edit=t.closest("[data-fin-edit]");
  if(edit){ openFinanceForm(edit.dataset.finEdit,edit.dataset.id); return; }
  const del=t.closest("[data-fin-delete]");
  if(del){ confirmDeleteFinanceRecord(del.dataset.finDelete,del.dataset.id); return; }
  const openCo=t.closest("[data-fin-open-co]");
  if(openCo){ closeModal("projectModal"); openEstimate(openCo.dataset.finOpenCo); return; }
  const track=t.closest("[data-fin-track-co]");
  if(track){
    const co=getEstimate(track.dataset.finTrackCo);
    openFinanceForm("additional",null,{changeOrderId:track.dataset.finTrackCo, description:co ? `Change order ${co.estimateNumber}` : ""});
    return;
  }
  const act=t.closest("[data-fin-action]");
  if(!act) return;
  if(act.dataset.finAction==="plan") openFinanceForm("plan");
  else if(act.dataset.finAction==="close") closeModal("projectModal");
  else if(act.dataset.finAction==="clear-filters"){
    FIN_FILTER={projectId:FIN_FILTER.projectId, from:"", to:"", category:"", person:"", pay:""};
    renderFinanceDashboard();
  }
}

function handleFinancePaneChange(e){
  const el=e.target.closest("[data-fin-filter]");
  if(!el) return;
  FIN_FILTER[el.dataset.finFilter]=el.dataset.finFilter==="person" ? el.value.toLowerCase() : el.value;
  const focusId=el.id;
  renderFinanceDashboard();
  const again=$(focusId);
  if(again) again.focus();
}

function handleFinFormClick(e){
  if(e.target.closest("[data-fin-close]")){ closeFinanceForm(); return; }
  const reset=e.target.closest("[data-fin-total-reset]");
  if(reset && FIN_EDIT){ applyFinanceTotal(FIN_EDIT.projectId,reset.dataset.finTotalReset,null); return; }
  const pay=e.target.closest("[data-fin-pay]");
  if(pay && FIN_EDIT && FIN_EDIT.type==="labor"){
    FIN_EDIT.payments=readFinPayRows();
    if(pay.dataset.finPay==="add") FIN_EDIT.payments.push({id:uid("pp"), date:localISODate(), amount:"", note:""});
    else if(pay.dataset.finPay==="remove") FIN_EDIT.payments=FIN_EDIT.payments.filter(x=>x.id!==pay.closest(".fin-pay-row").dataset.payId);
    else if(pay.dataset.finPay==="rest"){
      const r=readFinForm();
      const rest=round2(laborTotal(r)-r.payments.reduce((t,x)=>t+amount(x.amount),0));
      if(rest<=0){ showToast("Nothing left to pay."); return; }
      FIN_EDIT.payments.push({id:uid("pp"), date:localISODate(), amount:rest, note:""});
    }
    renderFinPayRows();
    updateFinForm();
    if(pay.dataset.finPay==="add"){ const rows=$("finPayRows").querySelectorAll(".fin-pay-amount"); if(rows.length) rows[rows.length-1].focus(); }
    return;
  }
  handleFinAttachClick(e);
}

/* ---------- Activity history (js/activity.js) ---------- */

function finRecordTitle(type, r){
  if(type==="labor") return [r.worker,r.description].filter(Boolean).join(" · ") || FIN_SECTIONS[type].one;
  return r.name || r.description || r.worker || FIN_SECTIONS[type].one;
}

// History events for financial records added, changed or deleted (materials have their own event).
function financeEvents(b, p){
  const out=[];
  const fb=b.finance || {}, fp=p.finance || {};
  const strip=r=>{ const {updatedAt, ...rest}=r || {}; return JSON.stringify(rest); };
  // Payments received on the project (not on an invoice): invoice payments get their own invoice events.
  {
    const before=new Map((fb.clientPayments || []).map(r=>[r.id,r]));
    for(const r of fp.clientPayments || []){
      const was=before.get(r.id);
      before.delete(r.id);
      if(!was) out.push({projectId:p.id, kind:"payment", title:`Client payment received: ${money(r.amount)}`, details:[r.method, r.date ? formatDate(r.date) : "", r.note].filter(Boolean).join(" · ")});
      else if(strip(was)!==strip(r)) out.push({projectId:p.id, kind:"payment", title:`Client payment updated: ${money(r.amount)}`, details:amount(was.amount)!==amount(r.amount) ? actChange("Amount",money(was.amount),money(r.amount)) : ""});
    }
    for(const r of before.values()) out.push({projectId:p.id, kind:"payment", title:`Client payment deleted: ${money(r.amount)}`});
  }
  for(const type of Object.keys(FIN_NORMALIZERS)){
    if(type==="clientPayments") continue;
    const before=new Map((fb[type] || []).map(r=>[r.id,r]));
    const after=fp[type] || [];
    const one=FIN_SECTIONS[type].one;
    const value=r=>type==="additional" ? amount(r.price) : finRecordCost(type,r);
    for(const r of after){
      const was=before.get(r.id);
      before.delete(r.id);
      if(!was){
        out.push({projectId:p.id, kind:"paid", title:`${one} added: ${finRecordTitle(type,r)}`, details:[r.worker && type!=="labor" ? r.worker : "", money(value(r))].filter(Boolean).join(" · ")});
      }else if(strip(was)!==strip(r)){
        const details=value(was)!==value(r) ? actChange("Amount",money(value(was)),money(value(r))) : "";
        out.push({projectId:p.id, kind:"paid", title:`${one} updated: ${finRecordTitle(type,r)}`, details});
      }
      if(type==="labor"){
        const wasPays=new Set(((was && was.payments) || []).map(x=>x.id));
        for(const x of r.payments || []) if(!wasPays.has(x.id))
          out.push({projectId:p.id, kind:"payment", title:`Payroll payment: ${money(x.amount)} to ${r.worker || "employee"}`, details:x.date ? formatDate(x.date) : ""});
      }
    }
    for(const r of before.values()) out.push({projectId:p.id, kind:"paid", title:`${one} deleted: ${finRecordTitle(type,r)}`, details:money(value(r))});
  }
  if(JSON.stringify(fb.plan || {})!==JSON.stringify(fp.plan || {}) || (fb.contractValue || 0)!==(fp.contractValue || 0))
    out.push({projectId:p.id, kind:"paid", title:"Planned budget updated"});
  for(const k of Object.keys(FIN_TOTALS)){
    const was=finOverride(b,k), is=finOverride(p,k);
    if(was===is) continue;
    out.push({projectId:p.id, kind:"paid", title:is===null ? `${FIN_TOTALS[k]}: no longer set by hand` : `${FIN_TOTALS[k]} set by hand: ${money(is)}`,
      details:was!==null && is!==null ? actChange("Amount",money(was),money(is)) : ""});
  }
  return out;
}

/* ---------- Wiring ---------- */

function wireFinanceEvents(){
  document.querySelectorAll("#projectModal [data-pm-tab]").forEach(b=>b.addEventListener("click",()=>showProjectTab(b.dataset.pmTab)));
  const pane=$("pmFinancePane");
  pane.addEventListener("click",handleFinancePaneClick);
  pane.addEventListener("change",handleFinancePaneChange);
  // The pane is inside the project form: Enter in a filter must not save the project.
  pane.addEventListener("keydown",e=>{ if(e.key==="Enter" && e.target.matches("input")) e.preventDefault(); });
  $("finForm").addEventListener("submit",e=>{ e.preventDefault(); submitFinanceForm(); });
  $("finForm").addEventListener("click",handleFinFormClick);
  $("finForm").addEventListener("input",updateFinForm);
  $("finForm").addEventListener("change",e=>{ updateFinForm(); handleFinAttachInput(e); });
  $("finFormDelete").addEventListener("click",()=>{
    if(!FIN_EDIT) return;
    const {type,id}=FIN_EDIT;
    if(type==="misc"){ if(confirmDeleteMiscExpense(id)){ FIN_EDIT=null; closeModal("finModal"); } return; }
    if(type==="payment"){ if(confirmDeleteClientPayment(FIN_EDIT.ref)){ FIN_EDIT=null; closeModal("finModal"); } return; }
    if(confirmDeleteFinanceRecord(type,id)){ FIN_EDIT=null; closeModal("finModal"); }
  });
  $("finModal").addEventListener("click",e=>{ if(e.target===$("finModal")) closeFinanceForm(); });
  // Escape closes only the record form, not the project window under it.
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && $("finModal").classList.contains("open") && !$("photoViewer").classList.contains("open")){
      e.stopImmediatePropagation();
      closeFinanceForm();
    }
  },true);
}
