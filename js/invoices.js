"use strict";

/* Invoices: created after the job from one signed estimate ("Make Invoice"). The estimate's
   client, address, lines and tax are copied into a separate invoice record that keeps a link to
   it (estimateId) but never changes it: the signed estimate stays the contract. A client with
   several signed estimates gets one invoice per estimate. Payments received are recorded on the
   invoice; Amount paid / Remaining balance and the payment status (Unpaid, Partially Paid,
   Paid in Full) follow from them. Numbers: INV-<year>-<NNNN>, a separate sequence from estimates.
   Change orders are never billed on their own invoice: each approved change order is a group of
   lines on the job's one invoice, which shows Original estimate + Approved change orders = Updated
   total − Payments received = Remaining balance (see "Change orders on the job's invoice"). */

const INVOICE_PAYMENT_METHODS = ["Cash","Check","Card","Zelle","Bank transfer","Other"];
const INVOICE_DUE_DAYS = 7;
const INVOICE_PAY_STATES = [
  {key:"unpaid", label:"Unpaid"},
  {key:"partial", label:"Partially Paid"},
  {key:"paid", label:"Paid in Full"}
];
const DEFAULT_INVOICE_TERMS = `Payment is due within ${INVOICE_DUE_DAYS} days of the invoice date.`;
let EDITING_INVOICE = null; // the invoice open in the editor (a working copy)
let INV_PAY_PENDING = "";    // "partial" while the user enters the amount received

/* ---------- Data ---------- */

function normalizeInvoice(i){
  const items=(Array.isArray(i.items) ? i.items : []).filter(it=>it).map(it=>({
    id:String(it.id || uid("li")),
    category:String(it.category || "invoice"),
    categoryName:String(it.categoryName ?? ""),
    name:String(it.name ?? ""),
    description:String(it.description ?? ""),
    quantity:amount(it.quantity),
    price:amount(it.price),
    total:round2(it.category===CREDIT_CATEGORY ? -amount(Math.abs(num(it.total))) : amount(it.total)),
    // A line of an approved change order: that change order's id.
    ...(it.changeOrderId ? {changeOrderId:String(it.changeOrderId)} : {})
  }));
  const payments=(Array.isArray(i.payments) ? i.payments : []).filter(p=>p).map(p=>({
    id:String(p.id || uid("pay")),
    date:String(p.date ?? ""),
    amount:round2(amount(p.amount)),
    method:INVOICE_PAYMENT_METHODS.includes(p.method) ? p.method : "Other",
    note:String(p.note ?? "")
  }));
  return {
    id:String(i.id),
    invoiceNumber:String(i.invoiceNumber ?? ""),
    date:String(i.date ?? ""),
    dueDate:String(i.dueDate ?? ""),
    estimateId:i.estimateId || null,
    estimateNumber:String(i.estimateNumber ?? ""),
    estimateOption:String(i.estimateOption ?? ""),
    // The approved change orders billed on this invoice: id, number, seq (1, 2…), when approved and
    // added, and sig (the change order's content when its lines were copied).
    changeOrders:(Array.isArray(i.changeOrders) ? i.changeOrders : []).filter(c=>c && c.id).map(c=>({
      id:String(c.id), estimateNumber:String(c.estimateNumber ?? ""), seq:Math.max(1,parseInt(c.seq,10) || 1),
      description:String(c.description ?? ""), createdAt:String(c.createdAt ?? ""),
      approvedAt:String(c.approvedAt ?? ""), addedAt:String(c.addedAt ?? ""), sig:String(c.sig ?? "")
    })),
    crmProjectId:i.crmProjectId || null,
    // The client and the property (address) of the job, for the client's invoice list.
    client_id:String(i.client_id ?? ""),
    propertyId:String(i.propertyId ?? ""),
    clientName:String(i.clientName ?? ""),
    clientEmail:String(i.clientEmail ?? ""),
    clientPhone:String(i.clientPhone ?? ""),
    address:String(i.address ?? ""),
    items,
    markup:amount(i.markup),
    taxRate:amount(i.taxRate),
    taxMode:i.taxMode==="subtotal" ? "subtotal" : "all",
    subtotal:round2(amount(i.subtotal)),
    markupAmount:round2(amount(i.markupAmount)),
    taxAmount:round2(amount(i.taxAmount)),
    total:round2(amount(i.total)),
    payments,
    paid:round2(amount(i.paid)),
    balance:round2(amount(i.balance)),
    status:["draft","sent","void"].includes(i.status) ? i.status : "draft",
    clientMessage:String(i.clientMessage ?? ""),
    scope:String(i.scope ?? ""),               // scope of work (on the PDF)
    paymentTerms:String(i.paymentTerms ?? ""), // payment terms (on the PDF and in the email)
    amountDue:round2(amount(i.amountDue)),     // amount asked for now (e.g. a deposit); 0 = the full balance
    notes:String(i.notes ?? ""),               // internal notes, never shown to the client
    createdAt:i.createdAt || nowISO(),
    updatedAt:i.updatedAt || i.createdAt || nowISO()
  };
}

function loadInvoices(){
  const list=readStore(STORAGE_KEYS.invoices,[]);
  return Array.isArray(list) ? list.filter(i=>i && i.id).map(normalizeInvoice) : [];
}
function saveInvoices(list){
  const before=readStore(STORAGE_KEYS.invoices,[]);
  const ok=writeStore(STORAGE_KEYS.invoices,list);
  if(ok) recordListChanges("invoices",before,list); // the lead's activity history (js/activity.js)
  return ok;
}
function getInvoice(id){ return loadInvoices().find(i=>i.id===id) || null; }

// Totals come from the same engine as estimates; payments give Paid and Balance due.
function computeInvoice(inv){
  const t=computeEstimateTotals({items:inv.items,taxRate:inv.taxRate});
  const paid=round2(inv.payments.reduce((s,p)=>s+amount(p.amount),0));
  return {...inv, items:t.items, subtotal:t.subtotal, markup:t.markup, markupAmount:t.markupAmount,
    taxRate:t.taxRate, taxMode:t.taxMode, taxAmount:t.taxAmount, total:t.grandTotal,
    paid, balance:round2(t.grandTotal-paid)};
}

// Payment status from the payments: unpaid (nothing received), partial, paid (balance $0).
function invoicePayState(inv){
  if(inv.paid>0 && inv.balance<=0) return "paid";
  if(inv.paid>0) return "partial";
  return "unpaid";
}

// The status shown in lists: Void, Paid in Full, Partially Paid, or Unpaid (sent or still a draft).
function invoicePaymentStatus(inv){
  if(inv.status==="void") return {key:"void",label:"Void"};
  const pay=invoicePayState(inv);
  if(pay==="paid") return {key:"paid",label:"Paid in Full"};
  if(pay==="partial") return {key:"partial",label:"Partially Paid"};
  if(inv.status==="sent") return {key:"sent",label:"Unpaid · Sent"};
  return {key:"draft",label:"Unpaid · Draft"};
}

// What the client is asked to pay now: the amount due set on the invoice (e.g. a deposit), at
// most the remaining balance; otherwise the whole remaining balance.
function invoiceAmountDueNow(inv){
  if(inv.status==="void" || inv.balance<=0) return 0;
  return inv.amountDue>0 ? round2(Math.min(inv.amountDue,inv.balance)) : inv.balance;
}

function invoiceSeq(number){
  const m=String(number || "").match(/^INV-(\d{4})-(\d+)$/i);
  return m ? {year:Number(m[1]),n:Number(m[2])} : null;
}
function nextInvoiceNumber(list=loadInvoices()){
  const year=companyYear();
  const used=list.map(i=>invoiceSeq(i.invoiceNumber)).filter(s=>s && s.year===year).map(s=>s.n);
  const n=Math.max(1000,...used)+1;
  return `INV-${year}-${String(n).padStart(4,"0")}`;
}

function newInvoiceRecord(data={}){
  const date=localISODate();
  return computeInvoice(normalizeInvoice({
    id:uid("inv"), invoiceNumber:nextInvoiceNumber(), date, dueDate:addDays(date,INVOICE_DUE_DAYS),
    markup:0, taxRate:SETTINGS.salesTax, taxMode:SETTINGS.taxMode, items:[], payments:[], status:"draft",
    paymentTerms:DEFAULT_INVOICE_TERMS, ...data
  }));
}

// "Work as described in estimate EST-2026-1042 (Option B): Drywall, Painting. Includes approved
// Change Order 1." — the starting scope of work of an invoice made from an estimate.
// labels: the change orders on the invoice (default: the estimate's approved ones).
function invoiceScopeFromEstimate(est, labels){
  const cats=estimateCategories(est).filter(c=>c.key!==CREDIT_CATEGORY && est.items.some(it=>it.category===c.key)).map(c=>c.label);
  const cos=labels || changeOrdersFor(est).filter(changeOrderApproved).map(changeOrderLabel);
  return `Work as described in estimate ${est.estimateNumber}${est.optionLabel?` (${est.optionLabel})`:""}`+
    (cats.length ? `: ${cats.join(", ")}.` : ".")+
    (cos.length ? ` Includes approved ${cos.join(", ")}.` : "");
}

// A new invoice record from one estimate: a separate copy (new line ids) of its client, address,
// lines and tax, plus the lines of its accepted change orders (work removed is subtracted).
// It keeps the estimate's id, its CRM project, client and property. The estimate is not changed.
function invoiceFromEstimate(est, projectId){
  const project=(projectId && getProject(projectId)) || projectForEstimate(est);
  const base=newInvoiceRecord({
    estimateId:est.id, estimateNumber:est.estimateNumber, estimateOption:est.optionGroup ? est.optionLabel : "",
    crmProjectId:(project && project.id) || est.crmProjectId || null,
    client_id:(project && project.client_id) || est.client_id || "", propertyId:(project && project.propertyId) || "",
    clientName:est.clientName, clientEmail:est.clientEmail, clientPhone:est.clientPhone, address:est.address,
    items:clone(est.items).map(it=>({...it,id:uid("li"),categoryName:it.categoryName || categoryLabel(it.category)})),
    markup:0, taxRate:est.taxRate, taxMode:est.taxMode, clientMessage:est.clientMessage || "",
    scope:invoiceScopeFromEstimate(est,[])
  });
  return applyChangeOrdersToInvoice(base,est).invoice;
}

/* ---------- Change orders on the job's invoice ----------
   A job has ONE invoice, made from its estimate. Every approved change order of the estimate is
   billed on it as its own group of lines (each line keeps changeOrderId), so the client always
   receives one consolidated invoice: Original estimate + Approved change orders = Updated total,
   − Payments received = Remaining balance. invoice.changeOrders records which change orders are on
   the invoice and the content they had when copied (sig), so the invoice follows each change
   order: approved → added, edited → its lines replaced, un-approved or deleted → removed. Lines
   edited by hand on the invoice stay as long as the change order itself does not change. The
   change orders stay separate records in the CRM (created, edited, approved and tracked there). */

function changeOrderSig(co){
  return JSON.stringify([amount(co.taxRate),co.items.map(it=>[it.category,it.name,it.description,amount(it.quantity),amount(it.price)])]);
}

function invoiceChangeOrderRecord(co, old){
  return {id:co.id, estimateNumber:co.estimateNumber, seq:co.changeOrderSeq || 1,
    description:changeOrderDescription(co), createdAt:String(co.createdAt || ""),
    approvedAt:(old && old.approvedAt) || changeOrderApprovedDate(co), addedAt:(old && old.addedAt) || nowISO(), sig:changeOrderSig(co)};
}

// The invoice brought up to date with the approved change orders of its estimate (est).
// Returns {invoice, changed, changes:[{type:"added"|"updated"|"removed", label}]}; saves nothing.
function applyChangeOrdersToInvoice(inv, est, list=loadEstimates()){
  const same={invoice:inv, changed:false, changes:[]};
  if(!est || inv.status==="void") return same;
  const cos=changeOrdersFor(est,list);
  const byId=new Map(cos.map(c=>[c.id,c]));
  let items=inv.items.map(it=>({...it}));
  let recs=inv.changeOrders.map(r=>({...r}));
  const changes=[];
  const labelsBefore=recs.slice().sort((a,b)=>a.seq-b.seq).map(r=>`Change Order ${r.seq}`);
  // Older invoices copied change order lines by name only ("Change Order 1 · …"): they are
  // linked to their change order, never added a second time.
  for(const c of cos){
    const prefix=changeOrderLinePrefix(c);
    const mine=items.filter(it=>!it.changeOrderId && String(it.name).startsWith(prefix));
    if(!mine.length) continue;
    mine.forEach(it=>{ it.changeOrderId=c.id; });
    if(!recs.some(r=>r.id===c.id)) recs.push(invoiceChangeOrderRecord(c));
  }
  // Deleted, or no longer approved: its lines leave the invoice.
  for(const r of recs.slice()){
    const c=byId.get(r.id);
    if(c && changeOrderApproved(c)) continue;
    items=items.filter(it=>it.changeOrderId!==r.id);
    recs=recs.filter(x=>x.id!==r.id);
    changes.push({type:"removed", label:c ? changeOrderLabel(c) : `Change Order ${r.seq}`});
  }
  // Newly approved: added. Changed since it was copied: its lines replaced.
  for(const c of cos.filter(changeOrderApproved)){
    const r=recs.find(x=>x.id===c.id);
    if(!r){
      items.push(...changeOrderInvoiceLines(c));
      recs.push(invoiceChangeOrderRecord(c));
      changes.push({type:"added", label:changeOrderLabel(c)});
    }else if(r.sig!==changeOrderSig(c)){
      items=items.filter(it=>it.changeOrderId!==c.id).concat(changeOrderInvoiceLines(c));
      Object.assign(r,invoiceChangeOrderRecord(c,r));
      changes.push({type:"updated", label:changeOrderLabel(c)});
    }else{
      Object.assign(r,{estimateNumber:c.estimateNumber, seq:c.changeOrderSeq || r.seq, description:changeOrderDescription(c)});
    }
  }
  // The original lines first, then each change order's lines (Change Order 1, 2, …).
  recs.sort((a,b)=>a.seq-b.seq || String(a.createdAt).localeCompare(String(b.createdAt)));
  const onInvoice=new Set(recs.map(r=>r.id));
  items=[...items.filter(it=>!onInvoice.has(it.changeOrderId)), ...recs.flatMap(r=>items.filter(it=>it.changeOrderId===r.id))];
  // The scope of work follows too, unless it was rewritten by hand.
  let scope=inv.scope;
  const estOfInvoice=(inv.estimateId && list.find(e=>e.id===inv.estimateId)) || est;
  if(scope===invoiceScopeFromEstimate(estOfInvoice,labelsBefore)) scope=invoiceScopeFromEstimate(estOfInvoice,recs.map(r=>`Change Order ${r.seq}`));
  const next=computeInvoice(normalizeInvoice({...inv, items, changeOrders:recs, scope}));
  const key=x=>JSON.stringify([x.items,x.changeOrders,x.scope]);
  if(key(next)===key(computeInvoice(normalizeInvoice(inv)))) return same;
  return {invoice:next, changed:true, changes};
}

// The job's invoice (not void) of an estimate or of any option of its offer, or null.
function invoiceForChangeOrder(est){
  if(!est) return null;
  if(isChangeOrder(est)) est=changeOrderParent(est);
  if(!est) return null;
  const ids=new Set(estimateOptions(est).map(e=>e.id));
  return loadInvoices().find(i=>i.status!=="void" && ids.has(i.estimateId)) || null;
}

// After a change order changed: the job's invoice is updated and saved (nothing when the job
// has no invoice yet: a new invoice includes the approved change orders anyway).
function syncChangeOrdersOnInvoice(est, {quiet=false}={}){
  const inv=invoiceForChangeOrder(est);
  if(!inv) return [];
  const invEst=getEstimate(inv.estimateId);
  const r=applyChangeOrdersToInvoice(inv,invEst);
  if(!r.changed) return [];
  const list=loadInvoices();
  const index=list.findIndex(i=>i.id===inv.id);
  if(index<0) return [];
  list[index]={...r.invoice, updatedAt:nowISO()};
  if(!saveInvoices(list)) return [];
  if(typeof renderInvoicesPage==="function" && $("invoicesBody")) renderInvoicesPage();
  if(!quiet && r.changes.length){
    const what=r.changes.map(c=>`${c.label} ${c.type}`).join(", ");
    const saved=list[index];
    setTimeout(()=>showToast(`Invoice ${saved.invoiceNumber} updated: ${what}. Updated total ${money(saved.total)}, remaining balance ${money(saved.balance)}.`+
      (saved.status==="sent" ? " Send the updated invoice to the client." : "")),2700);
  }
  return r.changes;
}

// The invoice split for the client: the original estimate and each approved change order (with
// its own client total, taxes included), or null for an invoice without change orders.
function invoiceBreakdown(inv){
  const recs=inv.changeOrders.filter(r=>inv.items.some(it=>it.changeOrderId===r.id));
  if(!recs.length) return null;
  const cos=recs.map(r=>{
    const co=getEstimate(r.id);
    const items=inv.items.filter(it=>it.changeOrderId===r.id);
    return {...r, label:`Change Order ${r.seq}`, items,
      description:co ? changeOrderDescription(co) : r.description,
      total:computeEstimateTotals({items,taxRate:inv.taxRate}).grandTotal};
  });
  const ids=new Set(recs.map(r=>r.id));
  const approved=round2(cos.reduce((t,c)=>t+c.total,0));
  return {baseItems:inv.items.filter(it=>!ids.has(it.changeOrderId)), base:round2(inv.total-approved),
    cos, approved, total:inv.total, paid:inv.paid, balance:inv.status==="void" ? 0 : inv.balance};
}

// "Change Order 1 · Drywall Repair" → "Drywall Repair" (under the change order's own heading).
function invoiceLineName(it, co){
  const name=String(it.name || "");
  const prefix=co ? `${co.label} · ` : "";
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

function invoicesForEstimate(estimateId){ return loadInvoices().filter(i=>i.estimateId===estimateId && i.status!=="void"); }
function invoicesForProject(projectId){ return loadInvoices().filter(i=>i.crmProjectId===projectId && i.status!=="void"); }
// The (one, not void) invoice made from an estimate, or null.
function invoiceForEstimate(estimateId){ return estimateId ? invoicesForEstimate(estimateId)[0] || null : null; }

// The invoice of a CRM project: the one made from its estimate; for a job without an estimate,
// the one made for the project itself. Invoices of other estimates of the same client never count.
function projectInvoice(p){
  if(!p) return null;
  if(p.estimateId && getEstimate(p.estimateId)) return invoiceForEstimate(p.estimateId);
  return invoicesForProject(p.id).find(i=>!i.estimateId || !getEstimate(i.estimateId)) || null;
}

// A client signed the estimate, or it was marked Accepted / Completed.
function estimateIsAgreed(est){
  if(!est) return false;
  if(["accepted","completed"].includes(est.status)) return true;
  const s=latestSignature(est.signatures,"estimate");
  return !!(s && s.status==="signed");
}

/* ---------- Entry points (Estimate page, saved estimates, CRM, client, Invoices page) ---------- */

// "Make Invoice" / "View Invoice" for one estimate: opens its invoice, or makes a new one from it
// (only for a signed / accepted estimate). A change order is billed on its estimate's invoice.
function makeInvoiceForEstimate(estimateId){
  const est=getEstimate(estimateId);
  if(!est) return false;
  if(isChangeOrder(est)){
    const parent=changeOrderParent(est);
    if(!parent){ alert("This change order's estimate was deleted, so there is no invoice to add it to."); return false; }
    return makeInvoiceForEstimate(parent.id);
  }
  const existing=invoiceForEstimate(est.id);
  if(existing){ openInvoiceEditor(existing.id); return true; }
  if(est.legacy){ alert("This estimate was made with the old calculator. Open it, re-enter its services and save it first."); return false; }
  if(!estimateIsAgreed(est)){
    // The client often agrees without signing online (a deposit paid, a paper contract): one
    // step marks the estimate Accepted and makes the invoice. A rejected estimate is never billed.
    if(est.status==="rejected"){
      alert(`Estimate ${est.estimateNumber} is marked Rejected, so no invoice is made from it.\n\nIf the client agreed after all, set its status to Accepted first.`);
      return false;
    }
    if(!confirm(`Estimate ${est.estimateNumber} is not signed yet.\n\nAn invoice is made from an agreed estimate (the contract). If the client agreed another way (deposit paid, paper contract, by phone), press OK to mark it Accepted and make the invoice.\n\nPress Cancel to send it for signature first.`)) return false;
    setEstimateStatus(est.id,"accepted");
    const agreed=getEstimate(est.id);
    if(!estimateIsAgreed(agreed)) return false;
    return makeInvoiceForEstimate(agreed.id);
  }
  openInvoiceEditor(null, invoiceFromEstimate(est));
  return true;
}

// Older name, used by the Saved Estimates list.
function createOrOpenInvoiceForEstimate(estimateId){ return makeInvoiceForEstimate(estimateId); }

function createOrOpenInvoiceForProject(projectId){
  const p=getProject(projectId);
  if(!p) return;
  const existing=projectInvoice(p);
  if(existing){ openInvoiceEditor(existing.id); return; }
  const est=p.estimateId ? getEstimate(p.estimateId) : null;
  if(est) return makeInvoiceForEstimate(est.id);
  openInvoiceEditor(null, newInvoiceRecord({
    crmProjectId:p.id, client_id:p.client_id, propertyId:p.propertyId,
    clientName:p.clientName, clientEmail:p.clientEmail, clientPhone:p.clientPhone, address:p.address
  }));
}

// Every invoice of a client: through the client's CRM projects (and their estimates).
function clientInvoices(clientId){
  if(!clientId) return [];
  const projectIds=new Set(clientProjects(clientId).map(p=>p.id));
  const estimates=loadEstimates();
  const estProject=new Map(estimates.map(e=>[e.id,e.crmProjectId]));
  return loadInvoices().filter(i=>i.client_id===clientId || projectIds.has(i.crmProjectId) ||
    (i.estimateId && projectIds.has(estProject.get(i.estimateId))))
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)) || b.invoiceNumber.localeCompare(a.invoiceNumber));
}

// A short table of invoices (client and project windows). Each row opens the invoice.
function invoiceRowsHtml(list, attr){
  if(!list.length) return "";
  return `<div class="table-wrap"><table class="table responsive-table inv-mini">
    <thead><tr><th>Invoice #</th><th>Estimate</th><th>Property</th><th class="num">Total</th><th>Status</th><th class="num">Balance</th><th></th></tr></thead>
    <tbody>${list.map(i=>{ const st=invoicePaymentStatus(i); return `<tr>
      <td data-label="Invoice #" class="nowrap"><b>${escapeHtml(i.invoiceNumber)}</b></td>
      <td data-label="Estimate" class="nowrap">${escapeHtml(i.estimateNumber || "—")}${i.estimateOption?` <span class="small">${escapeHtml(i.estimateOption)}</span>`:""}</td>
      <td data-label="Property">${escapeHtml(i.address || "—")}</td>
      <td data-label="Total" class="num nowrap">${money(i.total)}</td>
      <td data-label="Status"><span class="status-badge inv-${st.key}">${escapeHtml(st.label)}</span></td>
      <td data-label="Balance" class="num nowrap"><b>${money(i.status==="void"?0:i.balance)}</b></td>
      <td><button type="button" class="btn btn-light btn-sm" ${attr}="${escapeHtml(i.id)}">Open</button></td>
    </tr>`; }).join("")}</tbody></table></div>`;
}

/* ---------- Invoices page ---------- */

function renderInvoicesPage(){
  const all=loadInvoices();
  const query=$("invoiceSearch").value.trim().toLowerCase();
  const filter=$("invoiceStatusFilter").value;
  const list=all
    .filter(i=>filter==="all" || invoicePaymentStatus(i).key===filter ||
      (filter==="open" && ["draft","sent","partial"].includes(invoicePaymentStatus(i).key)) ||
      (filter==="unpaid" && ["draft","sent"].includes(invoicePaymentStatus(i).key)))
    .filter(i=>!query || [i.invoiceNumber,i.clientName,i.address,i.estimateNumber,i.clientEmail,i.clientPhone].some(v=>v.toLowerCase().includes(query)))
    .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const open=all.filter(i=>!["void","paid"].includes(invoicePaymentStatus(i).key));
  $("invoicesSummary").innerHTML=`<span class="imp-chip">${all.length} invoice(s)</span>
    <span class="imp-chip">Outstanding: <b>${money(open.reduce((s,i)=>s+i.balance,0))}</b></span>`;
  $("invoicesBody").innerHTML=list.map(i=>{
    const st=invoicePaymentStatus(i);
    return `<tr data-id="${escapeHtml(i.id)}">
      <td data-label="Invoice #" class="nowrap"><b>${escapeHtml(i.invoiceNumber)}</b>${i.estimateNumber?`<div class="small">from ${escapeHtml(i.estimateNumber)}${i.estimateOption?` · ${escapeHtml(i.estimateOption)}`:""}</div>`:""}</td>
      <td data-label="Client">${escapeHtml(i.clientName||"—")}<div class="small">${escapeHtml(i.address||"")}</div></td>
      <td data-label="Date" class="nowrap">${escapeHtml(formatDate(i.date))}<div class="small">due ${escapeHtml(formatDate(i.dueDate)||"—")}</div></td>
      <td data-label="Status"><span class="status-badge inv-${st.key}">${st.label}</span></td>
      <td data-label="Total" class="nowrap"><b>${money(i.total)}</b></td>
      <td data-label="Paid" class="nowrap">${money(i.paid)}</td>
      <td data-label="Balance" class="nowrap"><b>${money(i.status==="void"?0:i.balance)}</b></td>
      <td data-label="Actions"><div class="row-actions"><button class="btn btn-primary btn-sm" data-action="open">Open</button></div></td>
    </tr>`;
  }).join("");
  const empty=$("invoicesEmpty");
  empty.hidden=list.length>0;
  empty.textContent=all.length ? "No invoices match your search." : "No invoices yet. Open a signed estimate and press Make Invoice, or use a completed job in the CRM, or + New Invoice.";
}

function handleInvoicesTable(e){
  const btn=e.target.closest("[data-action]");
  const id=btn?.closest("tr")?.dataset.id;
  if(btn && id) openInvoiceEditor(id);
}

/* ---------- Editor ---------- */

function openInvoiceEditor(id, draft){
  // The job's invoice always shows its approved change orders (also ones approved on another device).
  if(id){ const cur=getInvoice(id); if(cur && cur.estimateId && getEstimate(cur.estimateId)) syncChangeOrdersOnInvoice(getEstimate(cur.estimateId)); }
  const inv=id ? getInvoice(id) : draft;
  if(!inv) return;
  EDITING_INVOICE={...clone(inv), isNew:!id};
  $("invClientName").value=inv.clientName;
  $("invClientEmail").value=inv.clientEmail;
  $("invClientPhone").value=inv.clientPhone;
  $("invAddress").value=inv.address;
  $("invNumber").value=inv.invoiceNumber;
  $("invDate").value=inv.date;
  $("invDueDate").value=inv.dueDate;
  $("invTaxRate").value=inv.taxRate;
  $("invMessage").value=inv.clientMessage;
  $("invScope").value=inv.scope;
  $("invTerms").value=inv.paymentTerms;
  $("invAmountDue").value=inv.amountDue || "";
  $("invNotes").value=inv.notes;
  INV_PAY_PENDING="";
  $("invPayDate").value=localISODate();
  $("invPayAmount").value="";
  $("invPayMethod").innerHTML=INVOICE_PAYMENT_METHODS.map(m=>`<option>${m}</option>`).join("");
  $("invPayNote").value="";
  $("invoiceModalTitle").textContent=id ? `Invoice ${inv.invoiceNumber}` : "New Invoice";
  $("invEstimateLink").innerHTML=invoiceSourceHtml(inv);
  $("invDelete").hidden=!id;
  renderInvoiceClientPicker();
  renderInvoiceEditor();
  openModal("invoiceModal");
}

/* ---------- Existing client picker (invoices not made from an estimate) ----------
   Searchable list of the CRM clients. Choosing one fills the name, email, phone and address
   (the client's property) and links the invoice to that client (client_id, propertyId): no new
   client record is ever made from an invoice. The fields stay editable; the changes stay on the
   invoice. Leave it empty to type a new client by hand. */

let INV_CLIENT_LABELS = new Map(); // datalist label → client id

function invoiceClientLabel(c){
  return [c.clientName || "Unnamed", c.clientPhone, c.clientEmail].filter(Boolean).join(" · ");
}

function renderInvoiceClientPicker(){
  const inv=EDITING_INVOICE;
  const show=!inv.estimateId;
  $("invClientPickBox").hidden=!show;
  if(!show) return;
  INV_CLIENT_LABELS=new Map();
  const clients=loadClients().filter(c=>!c.archived || c.id===inv.client_id).sort((a,b)=>a.clientName.localeCompare(b.clientName));
  for(const c of clients){
    let label=invoiceClientLabel(c), n=2;
    while(INV_CLIENT_LABELS.has(label)) label=`${invoiceClientLabel(c)} (${n++})`;
    INV_CLIENT_LABELS.set(label,c.id);
  }
  $("invClientList").innerHTML=[...INV_CLIENT_LABELS.keys()].map(l=>`<option value="${escapeHtml(l)}"></option>`).join("");
  const current=inv.client_id ? [...INV_CLIENT_LABELS].find(([,id])=>id===inv.client_id) : null;
  $("invClientSearch").value=current ? current[0] : "";
  $("invClientClear").hidden=!current;
  $("invClientMatch").hidden=true;
  renderInvoicePropertyPick();
}

function renderInvoicePropertyPick(){
  const inv=EDITING_INVOICE;
  const props=inv.client_id ? clientProperties(inv.client_id) : [];
  $("invPropertyBox").hidden=!props.length;
  $("invPropertyPick").innerHTML=(props.some(r=>r.id===inv.propertyId) ? "" : `<option value="">${props.length>1?"Choose the address…":"Typed below"}</option>`)
    +props.map(r=>`<option value="${escapeHtml(r.id)}" ${r.id===inv.propertyId?"selected":""}>${escapeHtml(r.address)}</option>`).join("");
}

// Links the invoice to an existing client and fills in their details (the form stays editable).
function pickInvoiceClient(clientId){
  const c=getClient(clientId);
  if(!c) return;
  const inv=readInvoiceForm();
  inv.client_id=c.id;
  $("invClientName").value=c.clientName;
  $("invClientEmail").value=c.clientEmail;
  $("invClientPhone").value=c.clientPhone;
  const props=clientProperties(c.id);
  const prop=props.find(r=>r.id===inv.propertyId) || (props.length===1 ? props[0] : null);
  inv.propertyId=prop ? prop.id : "";
  if(prop) $("invAddress").value=prop.address;
  else if(props.length>1) $("invAddress").value="";
  readInvoiceForm();
  renderInvoiceClientPicker();
}

// Back to a new client typed by hand: the link is removed and the client fields are emptied.
function clearInvoiceClient(){
  const inv=readInvoiceForm();
  inv.client_id=""; inv.propertyId="";
  for(const f of ["invClientName","invClientEmail","invClientPhone","invAddress"]) $(f).value="";
  readInvoiceForm();
  renderInvoiceClientPicker();
  $("invClientName").focus();
}

function handleInvoiceClientSearch(){
  const v=$("invClientSearch").value;
  const id=INV_CLIENT_LABELS.get(v);
  if(id){ pickInvoiceClient(id); return; }
  if(!v.trim() && EDITING_INVOICE.client_id){
    // search emptied: unlink, keep what was typed
    EDITING_INVOICE.client_id=""; EDITING_INVOICE.propertyId="";
    $("invClientClear").hidden=true;
    renderInvoicePropertyPick();
  }
}

// Typing the email / phone of a new client: suggest the existing one (never linked silently).
function suggestInvoiceClient(){
  const inv=EDITING_INVOICE;
  if(!inv || inv.estimateId || inv.client_id){ $("invClientMatch").hidden=true; return; }
  const m=findClientMatch({clientEmail:$("invClientEmail").value,clientPhone:$("invClientPhone").value});
  $("invClientMatch").hidden=!m;
  if(m) $("invClientMatch").innerHTML=`Existing client: <b>${escapeHtml(m.client.clientName || "Unnamed")}</b> (same ${m.by}). <button type="button" class="btn btn-light btn-sm" data-inv="client-use" data-client="${escapeHtml(m.client.id)}">Use this client</button>`;
}

// "From signed estimate EST-… · Option B · CRM project …": which contract this invoice bills.
function invoiceSourceHtml(inv){
  if(!inv.estimateNumber) return inv.crmProjectId && getProject(inv.crmProjectId) ? `For CRM project <b>${escapeHtml(projectLabel(getProject(inv.crmProjectId)))}</b>` : "";
  const est=getEstimate(inv.estimateId);
  const s=est ? latestSignature(est.signatures,"estimate") : null;
  const signed=s && s.status==="signed" ? ` · signed ✓ ${escapeHtml(formatDate(String(s.signedAt).slice(0,10)))}` : est ? ` · ${escapeHtml(capitalize(est.status))}` : " · estimate deleted";
  return `From estimate <b>${escapeHtml(inv.estimateNumber)}</b>${inv.estimateOption?` (${escapeHtml(inv.estimateOption)})`:""}${signed}`+
    (est ? ` <button type="button" class="btn btn-link" data-inv="open-estimate">Open estimate</button>` : "")+
    `<div class="small">Changes here stay on this invoice: the estimate (the signed contract) is not changed.</div>`;
}

// Reads the form into the working copy and recomputes the totals.
function readInvoiceForm(){
  const inv=EDITING_INVOICE;
  Object.assign(inv,{
    clientName:$("invClientName").value.trim(), clientEmail:$("invClientEmail").value.trim(),
    clientPhone:$("invClientPhone").value.trim(), address:$("invAddress").value.trim(),
    invoiceNumber:$("invNumber").value.trim(), date:$("invDate").value, dueDate:$("invDueDate").value,
    taxRate:$("invTaxRate").value, clientMessage:$("invMessage").value.trim(),
    scope:$("invScope").value.trim(), paymentTerms:$("invTerms").value.trim(),
    amountDue:$("invAmountDue").value, notes:$("invNotes").value.trim()
  });
  document.querySelectorAll("#invItems tr[data-id]").forEach(row=>{
    const it=inv.items.find(x=>x.id===row.dataset.id);
    if(!it) return;
    it.name=row.querySelector('[data-f="name"]').value;
    it.description=row.querySelector('[data-f="description"]').value;
    it.quantity=row.querySelector('[data-f="quantity"]').value;
    it.price=row.querySelector('[data-f="price"]').value;
  });
  EDITING_INVOICE={...computeInvoice(normalizeInvoice(inv)), isNew:inv.isNew};
  return EDITING_INVOICE;
}

function renderInvoiceEditor(){
  const inv=EDITING_INVOICE=({...computeInvoice(normalizeInvoice(EDITING_INVOICE)), isNew:EDITING_INVOICE.isNew});
  const bd=invoiceBreakdown(inv);
  const row=it=>`
    <tr data-id="${escapeHtml(it.id)}">
      <td><input data-f="name" value="${escapeHtml(it.name)}" placeholder="Service" aria-label="Service"></td>
      <td><input data-f="description" value="${escapeHtml(it.description)}" placeholder="Description (optional)" aria-label="Description"></td>
      <td class="num"><input data-f="quantity" type="number" step="any" min="0" value="${it.quantity}" aria-label="Quantity"></td>
      <td class="num"><input data-f="price" type="number" step="any" min="0" value="${it.price}" aria-label="Price"></td>
      <td class="num nowrap" data-total>${money(it.total)}</td>
      <td><button type="button" class="btn-icon" data-inv="remove-line" aria-label="Remove line">✕</button></td>
    </tr>`;
  $("invItems").innerHTML=!bd ? inv.items.map(row).join("") || `<tr><td colspan="6" class="muted">No lines yet. Add a line.</td></tr>`
    : `<tr class="inv-group"><td colspan="6">Original estimate${inv.estimateNumber?` · ${escapeHtml(inv.estimateNumber)}`:""}</td></tr>`+bd.baseItems.map(row).join("")
      +bd.cos.map(c=>`<tr class="inv-group inv-group-co"><td colspan="6">🔁 ${escapeHtml(c.label)} · ${escapeHtml(c.estimateNumber)} · approved ${escapeHtml(formatDate(c.approvedAt)||"—")}
        <span class="small">(from the change order record; it updates when the change order changes)</span>${c.description?`<div class="small">${escapeHtml(c.description)}</div>`:""}</td></tr>`
        +c.items.map(row).join("")).join("");
  $("invPayments").innerHTML=inv.payments.map(p=>`
    <tr data-pay="${escapeHtml(p.id)}"><td class="nowrap">${escapeHtml(formatDate(p.date))}</td><td>${escapeHtml(p.method)}</td>
      <td>${escapeHtml(p.note)}</td><td class="num nowrap">${money(p.amount)}</td>
      <td><button type="button" class="btn-icon" data-inv="remove-payment" aria-label="Remove payment">✕</button></td></tr>`).join("")
    || `<tr><td colspan="5" class="muted">No payments recorded yet.</td></tr>`;
  renderInvoiceTotals();
}

function renderInvoiceTotals(){
  const inv=EDITING_INVOICE;
  const st=invoicePaymentStatus(inv);
  document.querySelectorAll("#invItems tr[data-id]").forEach(row=>{
    const it=inv.items.find(x=>x.id===row.dataset.id);
    if(it) row.querySelector("[data-total]").textContent=money(it.total);
  });
  const due=invoiceAmountDueNow(inv);
  const bd=invoiceBreakdown(inv);
  $("invTotals").innerHTML=`
    <div class="sum-row"><span>Subtotal</span><span>${money(inv.subtotal)}</span></div>
    <div class="sum-row"><span>Sales Tax (${formatQty(inv.taxRate)}%)</span><span>${money(inv.taxAmount)}</span></div>
    ${bd ? `<div id="invBreakdown" class="inv-breakdown">
      <div class="sum-row"><span>Original estimate</span><span>${money(bd.base)}</span></div>
      ${bd.cos.map(c=>`<div class="sum-row sum-sub"><span>${escapeHtml(c.label)} · ${escapeHtml(c.estimateNumber)}</span><span>${money(c.total)}</span></div>`).join("")}
      <div class="sum-row"><span>Approved change orders</span><span>${money(bd.approved)}</span></div></div>` : ""}
    <div class="sum-row sum-strong"><span>${bd ? "UPDATED TOTAL" : "INVOICE TOTAL"}</span><span>${money(inv.total)}</span></div>
    <div class="sum-row"><span>${bd ? "Payments received" : "Amount paid"}</span><span id="invPaid">${money(inv.paid)}</span></div>
    <div class="sum-row sum-strong"><span>REMAINING BALANCE</span><span id="invBalance">${money(inv.status==="void"?0:inv.balance)}</span></div>
    ${due>0 && due<inv.balance ? `<div class="sum-row"><span>Amount due now</span><span id="invDueNow">${money(due)}</span></div>` : ""}
    <div><span class="status-badge inv-${st.key}" id="invStatus">${st.label}</span></div>`;
  const state=invoicePayState(inv);
  $("invPayState").value=INV_PAY_PENDING && state==="unpaid" ? INV_PAY_PENDING : state;
  $("invPayState").disabled=inv.status==="void";
  $("invPayHint").textContent=INV_PAY_PENDING==="partial" && state==="unpaid"
    ? "Enter the amount received so far below and press Record payment. The remaining balance is worked out for you."
    : state==="partial" ? `Received ${money(inv.paid)} of ${money(inv.total)}. Remaining balance ${money(inv.balance)}.`
    : state==="paid" ? "Paid in full: nothing left to pay."
    : "No payment received yet.";
  $("invVoid").textContent=inv.status==="void" ? "Restore (un-void)" : "Void";
}

// The Payment status menu: Unpaid removes the recorded payments, Paid in Full records the
// remaining balance as paid, Partially Paid asks for the amount received.
function setInvoicePayState(state){
  const inv=readInvoiceForm();
  const current=invoicePayState(inv);
  INV_PAY_PENDING="";
  if(state==="paid" && inv.balance>0){
    inv.payments.push({id:uid("pay"),date:$("invPayDate").value || localISODate(),amount:inv.balance,method:$("invPayMethod").value,note:"Paid in full"});
  }else if(state==="unpaid" && inv.payments.length){
    if(!confirm(`Mark invoice ${inv.invoiceNumber} as Unpaid? The ${inv.payments.length} recorded payment(s) (${money(inv.paid)}) are removed.`)){ renderInvoiceTotals(); return; }
    inv.payments=[];
  }else if(state==="partial"){
    if(current==="paid"){
      if(!confirm(`Invoice ${inv.invoiceNumber} is paid in full. Remove the recorded payments and enter the amount received so far instead?`)){ renderInvoiceTotals(); return; }
      inv.payments=[];
    }
    if(current!=="partial"){
      INV_PAY_PENDING="partial";
      renderInvoiceEditor();
      $("invPayAmount").focus();
      return;
    }
  }
  renderInvoiceEditor();
}

function handleInvoiceModalInput(e){
  if(e.target.closest("#invItems") || e.target.id==="invTaxRate"){ readInvoiceForm(); renderInvoiceTotals(); }
}

function handleInvoiceModalClick(e){
  const btn=e.target.closest("[data-inv]");
  if(!btn) return;
  const inv=readInvoiceForm();
  const action=btn.dataset.inv;
  if(action==="add-line"){
    inv.items.push({id:uid("li"),category:"invoice",categoryName:"",name:"",description:"",quantity:1,price:0,total:0});
    renderInvoiceEditor();
    const rows=document.querySelectorAll("#invItems tr[data-id]");
    rows[rows.length-1]?.querySelector('[data-f="name"]').focus();
  }else if(action==="client-clear"){
    clearInvoiceClient();
  }else if(action==="client-use"){
    pickInvoiceClient(btn.dataset.client);
  }else if(action==="remove-line"){
    const id=btn.closest("tr").dataset.id;
    inv.items=inv.items.filter(it=>it.id!==id);
    renderInvoiceEditor();
  }else if(action==="pay-fill"){
    const share=Number(btn.dataset.share);
    $("invPayAmount").value=share ? round2(inv.total*share/100) : Math.max(0,inv.balance);
  }else if(action==="open-estimate"){
    const est=getEstimate(inv.estimateId);
    if(!est) return;
    if(!inv.isNew && !saveInvoiceForm({quiet:true})) return;
    closeModal("invoiceModal");
    openEstimate(est.id);
  }else if(action==="add-payment"){
    const value=round2(amount($("invPayAmount").value));
    if(!(value>0)){ alert("Enter the amount received."); $("invPayAmount").focus(); return; }
    INV_PAY_PENDING="";
    inv.payments.push({id:uid("pay"),date:$("invPayDate").value || localISODate(),amount:value,method:$("invPayMethod").value,note:$("invPayNote").value.trim()});
    $("invPayAmount").value=""; $("invPayNote").value="";
    renderInvoiceEditor();
  }else if(action==="remove-payment"){
    const id=btn.closest("tr").dataset.pay;
    if(!confirm("Remove this payment?")) return;
    inv.payments=inv.payments.filter(p=>p.id!==id);
    renderInvoiceEditor();
  }else if(action==="void"){
    if(inv.status!=="void" && !confirm(`Void invoice ${inv.invoiceNumber}? It stays in the list but no longer counts as owed.`)) return;
    inv.status=inv.status==="void" ? "draft" : "void";
    renderInvoiceTotals();
  }else if(action==="print"){
    if(!saveInvoiceForm({quiet:true})) return;
    printInvoice(EDITING_INVOICE);
  }else if(action==="pdf"){
    if(!saveInvoiceForm({quiet:true})) return;
    const inv2=EDITING_INVOICE;
    downloadPdf(()=>renderInvoicePrint(inv2),invoicePdfName(inv2));
  }else if(action==="email"){
    if(!inv.clientEmail){ alert("Please enter the client's email address."); $("invClientEmail").focus(); return; }
    if(!saveInvoiceForm({quiet:true})) return;
    emailInvoice(EDITING_INVOICE);
  }
}

function saveInvoiceForm({quiet=false}={}){
  const inv=readInvoiceForm();
  if(!inv.clientName && !inv.address){ alert("Please enter at least a client name or an address."); $("invClientName").focus(); return false; }
  if(inv.items.some(it=>!it.name.trim())){ alert("Every line needs a service name (or remove the empty line)."); return false; }
  const list=loadInvoices();
  if(!inv.invoiceNumber) inv.invoiceNumber=nextInvoiceNumber(list);
  if(list.some(i=>i.invoiceNumber===inv.invoiceNumber && i.id!==inv.id)){
    const next=nextInvoiceNumber(list);
    if(!confirm(`Invoice # ${inv.invoiceNumber} is already used.\nUse ${next} instead?`)) return false;
    inv.invoiceNumber=next; $("invNumber").value=next;
  }
  // One invoice per estimate: a second one from the same estimate is not made.
  const twin=inv.estimateId && inv.status!=="void" && list.find(i=>i.id!==inv.id && i.estimateId===inv.estimateId && i.status!=="void");
  if(twin){
    alert(`Estimate ${inv.estimateNumber} already has invoice ${twin.invoiceNumber}. It is opened instead, so the client is not billed twice.`);
    openInvoiceEditor(twin.id);
    return false;
  }
  // The address was retyped: it is no longer that saved property.
  if(inv.propertyId){
    const prop=getProperty(inv.propertyId);
    if(!prop || (inv.address && !sameAddress(prop,{address:inv.address}))) inv.propertyId="";
  }
  const {isNew, ...data}=inv;
  const record={...computeInvoice(normalizeInvoice(data)), updatedAt:nowISO()};
  const index=list.findIndex(i=>i.id===record.id);
  if(index>=0) list[index]=record; else list.push(record);
  if(!saveInvoices(list)) return false;
  EDITING_INVOICE={...record,isNew:false};
  $("invoiceModalTitle").textContent=`Invoice ${record.invoiceNumber}`;
  $("invDelete").hidden=false;
  renderInvoicesPage();
  renderCrmBoard();
  renderSavedEstimates();
  updateBuilderMeta();
  if(!quiet) showToast(`Invoice ${record.invoiceNumber} saved.`);
  return true;
}

function markInvoiceSent(){
  const inv=EDITING_INVOICE;
  if(inv && inv.status==="draft"){ inv.status="sent"; saveInvoiceForm({quiet:true}); renderInvoiceTotals(); }
}

function deleteInvoice(id){
  const inv=getInvoice(id);
  if(!inv) return;
  if(typeof cloudDeleteRefused==="function" && cloudDeleteRefused()) return;
  if(!confirm(`Delete invoice ${inv.invoiceNumber}? This cannot be undone. (To keep a record, use Void instead.)`)) return;
  if(!saveInvoices(loadInvoices().filter(i=>i.id!==id))) return;
  closeModal("invoiceModal");
  renderInvoicesPage();
  renderCrmBoard();
  renderSavedEstimates();
  updateBuilderMeta();
  showToast(`Invoice ${inv.invoiceNumber} deleted.`);
}

/* ---------- Print / PDF and email ---------- */

function renderInvoicePrint(inv){
  const st=invoicePaymentStatus(inv);
  const bd=invoiceBreakdown(inv);
  const lineRows=(items,total,co)=>clientPricedLines(items,total).map(it=>`<tr><td>${escapeHtml(invoiceLineName(it,co)||"Service")}${it.description?`<div class="pv-desc">${escapeHtml(it.description)}</div>`:""}</td>
            <td class="num">${formatQty(it.quantity)}</td><td class="num">${clientUnitPrice(it)}</td><td class="num">${money(it.total)}</td></tr>`).join("");
  const companyLine=companyContactParts().map(escapeHtml).join(" · ");
  $("printView").innerHTML=`
    <div class="pv">
      <header class="pv-header">
        ${docBrandHtml(companyLine)}
        <div class="pv-title">
          <div class="pv-doc">INVOICE</div>
          <table class="pv-meta">
            <tr><td>Invoice #</td><td>${escapeHtml(inv.invoiceNumber)}</td></tr>
            <tr><td>Date</td><td>${escapeHtml(formatDate(inv.date))}</td></tr>
            ${inv.dueDate?`<tr><td>Due date</td><td>${escapeHtml(formatDate(inv.dueDate))}</td></tr>`:""}
            ${inv.estimateNumber?`<tr><td>Estimate #</td><td>${escapeHtml(inv.estimateNumber)}${inv.estimateOption?` (${escapeHtml(inv.estimateOption)})`:""}</td></tr>`:""}
          </table>
        </div>
      </header>
      <div class="pv-parties">
        <div><h4>Bill to</h4><div><b>${escapeHtml(inv.clientName||"—")}</b></div>
          ${inv.clientEmail?`<div>${escapeHtml(inv.clientEmail)}</div>`:""}${inv.clientPhone?`<div>${escapeHtml(inv.clientPhone)}</div>`:""}</div>
        <div><h4>Project Address</h4><div>${escapeHtml(inv.address||"—")}</div></div>
      </div>
      ${inv.clientMessage?`<section class="pv-message">${escapeHtml(inv.clientMessage)}</section>`:""}
      ${inv.scope?`<section class="pv-section"><h3>SCOPE OF WORK</h3><div class="pv-terms-text">${escapeHtml(inv.scope)}</div></section>`:""}
      <section class="pv-section">
        <table class="pv-table">
          <thead><tr><th>Service</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Total</th></tr></thead>
          <tbody>${bd
            ? `<tr class="pv-group"><td colspan="3">Original estimate${inv.estimateNumber?` · ${escapeHtml(inv.estimateNumber)}`:""}</td><td class="num">${money(bd.base)}</td></tr>`
              +lineRows(bd.baseItems,bd.base)
              +bd.cos.map(c=>`<tr class="pv-group"><td colspan="3">${escapeHtml(c.label)} · ${escapeHtml(c.estimateNumber)}${c.approvedAt?` · Approved ${escapeHtml(formatDate(c.approvedAt))}`:""}
                  ${c.description?`<div class="pv-desc">${escapeHtml(c.description)}</div>`:""}</td><td class="num">${money(c.total)}</td></tr>`
                +lineRows(c.items,c.total,c)).join("")
            : lineRows(inv.items,inv.total)}</tbody>
        </table>
      </section>
      <table class="pv-totals">
        ${bd ? `<tr><td>Original estimate</td><td class="num">${money(bd.base)}</td></tr>
          ${bd.cos.map(c=>`<tr><td>${escapeHtml(c.label)} (${escapeHtml(c.estimateNumber)})</td><td class="num">${money(c.total)}</td></tr>`).join("")}
          <tr><td>Approved change orders</td><td class="num">${money(bd.approved)}</td></tr>` : ""}
        <tr class="pv-grand"><td>${bd ? "UPDATED TOTAL" : "TOTAL"}</td><td class="num">${money(inv.total)}</td></tr>
        <tr><td colspan="2" class="pv-muted">All taxes included</td></tr>
        ${inv.payments.map(p=>`<tr><td>Paid ${escapeHtml(formatDate(p.date))} · ${escapeHtml(p.method)}</td><td class="num">−${money(p.amount)}</td></tr>`).join("")}
        ${bd ? `<tr><td>Payments received</td><td class="num">${money(inv.paid)}</td></tr>` : ""}
        <tr class="pv-grand"><td>${st.key==="void"?"VOID":bd ? "REMAINING BALANCE" : "BALANCE DUE"}</td><td class="num">${money(st.key==="void"?0:inv.balance)}</td></tr>
        ${invoiceAmountDueNow(inv)>0 && invoiceAmountDueNow(inv)<inv.balance?`<tr class="pv-grand"><td>AMOUNT DUE NOW</td><td class="num">${money(invoiceAmountDueNow(inv))}</td></tr>`:""}
        ${st.key!=="void"?`<tr><td colspan="2" class="pv-muted">Payment status: ${escapeHtml((INVOICE_PAY_STATES.find(s=>s.key===invoicePayState(inv))||{}).label||"")}</td></tr>`:""}
      </table>
      ${inv.paymentTerms?`<section class="pv-terms"><h3>PAYMENT TERMS</h3><div class="pv-terms-text">${escapeHtml(inv.paymentTerms)}</div></section>`:""}
      ${SETTINGS.terms.trim()?`<section class="pv-terms"><h3>TERMS AND CONDITIONS</h3><div class="pv-terms-text">${formatTermsHtml(SETTINGS.terms.trim())}</div></section>`:""}
      ${SETTINGS.estimateFooter?`<footer class="pv-footer">${escapeHtml(SETTINGS.estimateFooter)}</footer>`:""}
    </div>`;
}

function invoicePdfName(inv){
  return `${companyName()} Invoice ${inv.invoiceNumber}.pdf`.trim();
}

function printInvoice(inv){
  renderInvoicePrint(inv);
  const original=document.title;
  document.title=`${companyName()} Invoice ${inv.invoiceNumber}`.trim();
  markInvoiceSent();
  window.print();
  document.title=original;
}

// The email sent from the CRM with the PDF attached: only the basics; the lines and terms are in the PDF.
function buildInvoiceEmailSummary(inv){
  const lines=[`Hello ${inv.clientName || "there"},`,"",
    `Thank you for choosing ${companyName()}! Here is the invoice for your project${inv.address ? ` at ${inv.address}` : ""}.`,""];
  if(inv.clientMessage) lines.push(inv.clientMessage,"");
  lines.push(`Invoice #: ${inv.invoiceNumber} (${formatDate(inv.date)})`);
  const bd=invoiceBreakdown(inv);
  if(bd){
    lines.push(`Original estimate${inv.estimateNumber?` ${inv.estimateNumber}`:""}: ${money(bd.base)}`);
    for(const c of bd.cos) lines.push(`${c.label} (${c.estimateNumber}): ${money(c.total)}${c.description?` - ${c.description}`:""}`);
    lines.push(`Approved change orders: ${money(bd.approved)}`);
    lines.push(`UPDATED TOTAL: ${money(inv.total)} (all taxes included)`);
    if(inv.status!=="void") lines.push(`Payments received: ${money(inv.paid)}`);
  }else{
    lines.push(`TOTAL: ${money(inv.total)} (all taxes included)`);
    if(inv.paid>0 && inv.status!=="void") lines.push(`Paid: ${money(inv.paid)}`);
  }
  lines.push(`${bd?"REMAINING BALANCE":"BALANCE DUE"}: ${money(inv.status==="void"?0:inv.balance)}${inv.dueDate && inv.balance>0 && inv.status!=="void" ? ` by ${formatDate(inv.dueDate)}` : ""}`);
  const due=invoiceAmountDueNow(inv);
  if(due>0 && due<inv.balance) lines.push(`AMOUNT DUE NOW: ${money(due)}`);
  if(inv.paymentTerms && inv.status!=="void") lines.push("",`Payment terms: ${inv.paymentTerms}`);
  lines.push("","The full invoice with all the details is in the attached PDF.","",
    "If you have any questions, just reply to this email or give us a call.","",...emailSignature());
  return lines.join("\n");
}

function emailInvoice(inv){
  const subject=`${companyName()} Invoice ${inv.invoiceNumber} - ${inv.address || inv.clientName || "Project"}`;
  const sign=completionSignOption(inv);
  const viaGmail=(to=inv.clientEmail,subj=subject,extraText="")=>{
    markInvoiceSent();
    openMailto(to,subj,buildInvoiceEmailSummary(inv)+extraText);
    downloadPdfsForGmail([{filename:invoicePdfName(inv),render:()=>renderInvoicePrint(inv)}]);
  };
  if(!canSendFromCrm()){
    if(!sign || !confirm("Include the Certificate of Completion for the client to sign?")) return viaGmail();
    showToast("Preparing the Certificate of Completion…");
    return sign.create().then(res=>{
      if(res.error){ alert(res.error); return viaGmail(); }
      viaGmail(inv.clientEmail,subject,sign.text(res.url));
      renderCrmBoard();
    });
  }
  openSendMail({
    title:`Send invoice ${inv.invoiceNumber}`,
    to:inv.clientEmail, subject, text:buildInvoiceEmailSummary(inv),
    filename:invoicePdfName(inv),
    render:()=>renderInvoicePrint(inv),
    sign,
    activity:{projectId:activityProjectFor(inv,loadProjects()),what:`Invoice ${inv.invoiceNumber}`},
    fallback:({to,subject:subj,extraText})=>viaGmail(to,subj,extraText||""),
    onSent:()=>{ markInvoiceSent(); if(sign) renderCrmBoard(); }
  });
}

/* ---------- Wiring ---------- */

function wireInvoiceEvents(){
  $("invoiceSearch").addEventListener("input",renderInvoicesPage);
  $("invoiceStatusFilter").addEventListener("change",renderInvoicesPage);
  $("invoicesBody").addEventListener("click",handleInvoicesTable);
  $("btnNewInvoice").addEventListener("click",()=>openInvoiceEditor(null,newInvoiceRecord()));
  $("invoiceModal").addEventListener("input",handleInvoiceModalInput);
  $("invoiceModal").addEventListener("click",handleInvoiceModalClick);
  $("invPayState").addEventListener("change",e=>setInvoicePayState(e.target.value));
  $("invClientSearch").addEventListener("input",handleInvoiceClientSearch);
  $("invClientSearch").addEventListener("change",handleInvoiceClientSearch);
  $("invPropertyPick").addEventListener("change",()=>{
    const r=getProperty($("invPropertyPick").value);
    readInvoiceForm();
    EDITING_INVOICE.propertyId=r ? r.id : "";
    if(r) $("invAddress").value=r.address;
    readInvoiceForm();
  });
  $("invClientEmail").addEventListener("input",suggestInvoiceClient);
  $("invClientPhone").addEventListener("input",suggestInvoiceClient);
  $("invAmountDue").addEventListener("input",()=>{ readInvoiceForm(); renderInvoiceTotals(); });
  $("invoiceForm").addEventListener("submit",e=>{ e.preventDefault(); if(saveInvoiceForm()) closeModal("invoiceModal"); });
  $("invDelete").addEventListener("click",()=>{ if(EDITING_INVOICE && !EDITING_INVOICE.isNew) deleteInvoice(EDITING_INVOICE.id); });
}
