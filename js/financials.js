"use strict";

/* 💰 Financials page (menu): every CRM project's money in one table, with company totals.
   Each project's figures come from financeSummary() (js/finance.js), exactly as on the project's
   own Financial Dashboard tab, so the two can never disagree. A row opens that tab.
   Company profit (revenue, costs, net profit, margin, cost breakdown) counts only COMPLETED projects
   (stage Project Completed or Follow-up): a job still in progress has not earned its profit yet. Jobs in
   progress are listed with their figures so far, marked "in progress", and summed apart. Money
   collected, owed by clients and unpaid payroll count every project shown (cash is real either way). */

const FIN_DONE_STAGES = ["completed","followup"];
function finProjectDone(p){ return FIN_DONE_STAGES.includes(p.stage); }

let FIN_PAGE_ROWS = [];

// Runs fn with the estimates and invoices read once (not once per project): a page with hundreds of
// projects would otherwise parse the same lists hundreds of times. Nothing is written meanwhile.
function withFinanceSnapshot(fn){
  const realEstimates=loadEstimates, realInvoices=loadInvoices;
  const estimates=realEstimates(), invoices=realInvoices();
  loadEstimates=()=>estimates;
  loadInvoices=()=>invoices;
  try{ return fn(); }
  finally{ loadEstimates=realEstimates; loadInvoices=realInvoices; }
}

function financialsRows(){
  return withFinanceSnapshot(()=>loadProjects().map(p=>{
    let s;
    try{ s=financeSummary(p); }catch(e){ console.warn("Financials: could not compute",p.id,e); return null; }
    const overBudget=s.hasPlan ? round2(s.totalCosts-s.plannedCosts) : null;
    return {p, s, overBudget, done:finProjectDone(p), hasNumbers:!!(s.totalRevenue || s.totalCosts || s.collected)};
  }).filter(Boolean));
}

function financialsFiltered(rows){
  const q=$("finPageSearch").value.trim().toLowerCase();
  const stage=$("finPageStage").value;
  const show=$("finPageShow").value;
  const sort=$("finPageSort").value;
  const active=["job","started","completed","followup"];
  const list=rows
    .filter(r=>stage==="all" ? r.hasNumbers : stage==="active" ? active.includes(r.p.stage) || hasFinanceData(r.p) : r.p.stage===stage)
    .filter(r=>!q || [r.p.clientName,r.p.projectName,r.p.address,r.p.estimateNumber,r.p.clientEmail,r.p.clientPhone].some(v=>String(v || "").toLowerCase().includes(q)))
    .filter(r=>!show || (show==="loss" && r.s.netProfit<0) || (show==="over" && r.overBudget>0) ||
      (show==="owed" && r.s.clientBalance>0) || (show==="payroll" && r.s.unpaidPayroll>0));
  const name=r=>(r.p.clientName || r.p.address || "").toLowerCase();
  const margin=r=>r.s.margin===null ? -Infinity : r.s.margin;
  const by={
    updated:(a,b)=>String(b.p.updatedAt).localeCompare(String(a.p.updatedAt)),
    "profit-asc":(a,b)=>a.s.netProfit-b.s.netProfit,
    "profit-desc":(a,b)=>b.s.netProfit-a.s.netProfit,
    "margin-asc":(a,b)=>margin(a)-margin(b),
    "revenue-desc":(a,b)=>b.s.totalRevenue-a.s.totalRevenue,
    "balance-desc":(a,b)=>b.s.clientBalance-a.s.clientBalance,
    client:(a,b)=>name(a).localeCompare(name(b))
  };
  return list.sort(by[sort] || by.updated);
}

function financialsTotals(list){
  const t={revenue:0, costs:0, profit:0, collected:0, balance:0, payroll:0, invoiced:0, paidExpenses:0, unexpected:0, rework:0,
    costsBy:{materials:0, labor:0, basic:0, unexpected:0, rework:0}};
  for(const {s} of list){
    t.revenue+=s.totalRevenue; t.costs+=s.totalCosts; t.profit+=s.netProfit; t.collected+=s.collected;
    t.balance+=s.clientBalance; t.payroll+=s.unpaidPayroll; t.invoiced+=s.invoiced; t.paidExpenses+=s.paidExpenses;
    for(const k of Object.keys(t.costsBy)) t.costsBy[k]+=s.costs[k];
  }
  for(const k of Object.keys(t)) if(typeof t[k]==="number") t[k]=round2(t[k]);
  for(const k of Object.keys(t.costsBy)) t.costsBy[k]=round2(t.costsBy[k]);
  t.margin=t.revenue ? round2(t.profit/t.revenue*100) : null;
  return t;
}

function financialsByMonth(){ return $("finPageView").value==="months"; }

function renderFinancialsPage(){
  // "By month" hides the project filters (they are about single projects) and shows the range.
  const monthly=financialsByMonth();
  ["finPageSearch","finPageStage","finPageShow","finPageSort"].forEach(id=>{ $(id).hidden=monthly; });
  $("finPageRange").hidden=!monthly;
  if(monthly){ try{ localStorage.setItem("evercraftFinView","months"); }catch(e){} return renderFinancialsMonthly(); }
  try{ localStorage.removeItem("evercraftFinView"); }catch(e){}
  FIN_PAGE_ROWS=financialsRows();
  const list=financialsFiltered(FIN_PAGE_ROWS);
  const done=list.filter(r=>r.done), open=list.filter(r=>!r.done);
  const t=financialsTotals(done);      // profit: completed projects only
  const cash=financialsTotals(list);   // money in / owed / payroll: every project shown
  const o=financialsTotals(open);
  const sign=v=>v<0 ? "neg" : "pos";
  const losing=done.filter(r=>r.s.netProfit<0).length;
  const over=list.filter(r=>r.overBudget>0).length;
  const n=k=>`${k} completed project${k===1?"":"s"}`;
  const kpis=[
    finKpi("Revenue (completed)",money(t.revenue),n(done.length),"fin-kpi-main"),
    finKpi("Costs (completed)",money(t.costs),`Paid ${money(t.paidExpenses)}`,"fin-kpi-main"),
    finKpi("Net Profit (completed)",money(t.profit),"Revenue − costs of completed projects",`fin-kpi-main fin-kpi-${sign(t.profit)}`),
    finKpi("Profit Margin (completed)",finPct(t.margin),"Profit ÷ revenue",t.margin===null ? "" : `fin-kpi-${sign(t.margin)}`),
    finKpi("In Progress (not in profit)",`${open.length} job${open.length===1?"":"s"}`,open.length ? `So far: revenue ${money(o.revenue)} · costs ${money(o.costs)}` : "None"),
    finKpi("Collected from Clients",money(cash.collected),`All ${list.length} projects shown · invoiced ${money(cash.invoiced)}`),
    finKpi("Outstanding Client Payments",money(cash.balance),"Revenue not collected yet",cash.balance>0 ? "fin-kpi-warn" : ""),
    finKpi("Unpaid Payroll",money(cash.payroll),"All projects shown",cash.payroll>0 ? "fin-kpi-warn" : ""),
    finKpi("Unexpected + Rework (completed)",money(t.costsBy.unexpected+t.costsBy.rework),`${losing} completed job${losing===1?"":"s"} losing money · ${over} over budget`,(t.costsBy.unexpected+t.costsBy.rework)>0 ? "fin-kpi-warn" : "")
  ].join("");
  const breakdown=t.costs ? `<div class="fin-bars">${FIN_COST_TYPES.map(k=>{
    const pct=round2(t.costsBy[k]/t.costs*100);
    return `<div class="fin-bar-row"><span class="fin-bar-label">${FIN_SECTIONS[k].icon} ${escapeHtml(FIN_SECTIONS[k].label)}</span>
      <span class="fin-bar"><span class="fin-bar-fill fin-c-${k}" style="width:${Math.max(0,Math.min(100,pct))}%"></span></span>
      <span class="fin-bar-val"><b>${money(t.costsBy[k])}</b> · ${finPct(pct)}</span></div>`; }).join("")}</div>` : `<p class="muted small">No costs recorded for completed projects yet.</p>`;
  const budget=r=>r.overBudget===null ? `<span class="small muted">No plan</span>`
    : r.overBudget>0 ? `<span class="fin-badge fin-over">Over ${money(r.overBudget)}</span>`
    : r.overBudget<0 ? `<span class="fin-badge fin-save">Under ${money(-r.overBudget)}</span>` : `<span class="fin-badge fin-even">On plan</span>`;
  const rows=list.map(({p,s,...r})=>`<tr data-fin-project="${escapeHtml(p.id)}" class="fin-page-row${r.done?"":" fin-page-open"}">
      <td data-label="Project"><b>${escapeHtml(p.clientName || p.address || "Unnamed client")}</b>${p.projectName ? `<div>📁 ${escapeHtml(p.projectName)}</div>` : ""}${p.address && p.clientName ? `<div class="small">${escapeHtml(p.address)}</div>` : ""}${p.estimateNumber ? `<div class="small">${escapeHtml(p.estimateNumber)}</div>` : ""}</td>
      <td data-label="Stage">${escapeHtml(stageLabel(p.stage))}${p.workMonth ? `<div class="small">📅 ${escapeHtml(workMonthLabel(p.workMonth))}</div>` : ""}${p.canceled ? ` <span class="fin-badge fin-over">Canceled</span>` : ""}${r.done ? `<div><span class="fin-badge fin-save">In profit</span></div>` : `<div><span class="fin-badge fin-even">In progress · not in profit</span></div>`}</td>
      <td data-label="Revenue" class="num">${money(s.totalRevenue)}</td>
      <td data-label="Costs" class="num">${money(s.totalCosts)}</td>
      <td data-label="Net profit" class="num ${s.netProfit<0 ? "fin-bad" : "fin-good"}"><b>${money(s.netProfit)}</b></td>
      <td data-label="Margin" class="num">${finPct(s.margin)}</td>
      <td data-label="Collected" class="num">${money(s.collected)}</td>
      <td data-label="Client owes" class="num ${s.clientBalance>0 ? "fin-bad" : ""}">${money(s.clientBalance)}</td>
      <td data-label="Unpaid payroll" class="num ${s.unpaidPayroll>0 ? "fin-bad" : ""}">${money(s.unpaidPayroll)}</td>
      <td data-label="Budget">${budget(r)}</td>
      <td><button type="button" class="btn btn-primary btn-sm" data-fin-open="${escapeHtml(p.id)}">Open</button></td>
    </tr>`).join("");
  const totalRow=(label,x,cls)=>`<tr class="${cls}">
          <td data-label="Project"><b>${label}</b></td><td></td>
          <td data-label="Revenue" class="num"><b>${money(x.revenue)}</b></td>
          <td data-label="Costs" class="num"><b>${money(x.costs)}</b></td>
          <td data-label="Net profit" class="num ${x.profit<0 ? "fin-bad" : "fin-good"}"><b>${money(x.profit)}</b></td>
          <td data-label="Margin" class="num"><b>${finPct(x.margin)}</b></td>
          <td data-label="Collected" class="num"><b>${money(x.collected)}</b></td>
          <td data-label="Client owes" class="num"><b>${money(x.balance)}</b></td>
          <td data-label="Unpaid payroll" class="num"><b>${money(x.payroll)}</b></td><td></td><td></td></tr>`;
  $("finPageBody").innerHTML=`
    <div class="fin fin-page">
      <div class="fin-kpis">${kpis}</div>
      <section class="fin-card"><h3>Where the money goes <span class="small">(completed projects)</span></h3>${breakdown}</section>
      <div class="table-wrap"><table class="table responsive-table fin-table fin-page-table">
        <thead><tr><th>Project</th><th>Stage</th><th class="num">Revenue</th><th class="num">Costs</th><th class="num">Net profit</th><th class="num">Margin</th><th class="num">Collected</th><th class="num">Client owes</th><th class="num">Unpaid payroll</th><th>Budget</th><th></th></tr></thead>
        <tbody>${rows || `<tr><td colspan="11" class="muted">${FIN_PAGE_ROWS.length ? "No project matches the filters." : "No CRM projects yet."}</td></tr>`}</tbody>
        ${list.length ? `<tfoot>${totalRow(`Completed projects (${done.length}) · counted in profit`,t,"fin-page-total")}${open.length ? totalRow(`In progress (${open.length}) · not in profit`,o,"fin-page-total fin-page-open") : ""}</tfoot>` : ""}
      </table></div>
      <p class="small">Company profit counts only completed projects (Project Completed and Follow-up); jobs in progress show their figures so far but are not added to the profit. Same figures as each project's Financial Dashboard tab. Revenue counts only approved work; costs count what was incurred, paid or not. All amounts in US dollars.</p>
    </div>`;
}

function exportFinancialsCsv(){
  const list=financialsFiltered(FIN_PAGE_ROWS.length ? FIN_PAGE_ROWS : financialsRows());
  const head=["Client","Address","Estimate #","Stage","Month","Original contract","Approved additional work","Total revenue","Materials","Labor",
    "Basic expenses","Unexpected expenses","Rework","Total costs","Net profit","Margin %","Invoiced","Collected","Client owes","Unpaid payroll","Planned costs","Counted in profit"];
  const cell=v=>{ const t=String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g,'""')}"` : t; };
  const lines=[head.map(cell).join(",")].concat(list.map(({p,s,done})=>[p.clientName,p.address,p.estimateNumber,stageLabel(p.stage),p.workMonth || "",
    s.originalContract,s.approvedAdditional,s.totalRevenue,s.costs.materials,s.costs.labor,s.costs.basic,s.costs.unexpected,s.costs.rework,
    s.totalCosts,s.netProfit,s.margin===null ? "" : s.margin,s.invoiced,s.collected,s.clientBalance,s.unpaidPayroll,s.hasPlan ? s.plannedCosts : "",done ? "Yes (completed)" : "No (in progress)"].map(cell).join(",")));
  const blob=new Blob(["﻿"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download=`financials-${localISODate()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}

function wireFinancialsPage(){
  try{ if(localStorage.getItem("evercraftFinView")==="months") $("finPageView").value="months"; }catch(e){}
  ["finPageSearch","finPageStage","finPageShow","finPageSort","finPageView","finPageRange"].forEach(id=>$(id).addEventListener(id==="finPageSearch" ? "input" : "change",renderFinancialsPage));
  $("btnFinExport").addEventListener("click",()=>financialsByMonth() ? exportFinancialsMonthlyCsv() : exportFinancialsCsv());
  for(const [id,kind] of [["btnMiscAdd",""],["btnReturnAdd","return"]]) $(id).addEventListener("click",()=>{
    // Shown "By month", so the new expense can be seen once it is saved.
    if(!financialsByMonth()){ $("finPageView").value="months"; renderFinancialsPage(); }
    openMiscExpenseForm("","",kind);
  });
  $("finPageBody").addEventListener("click",e=>{
    const add=e.target.closest("[data-misc-add]"), edit=e.target.closest("[data-misc-edit]"), del=e.target.closest("[data-misc-delete]");
    if(add){ openMiscExpenseForm("",add.dataset.miscAdd,add.dataset.miscKind); return; }
    if(edit){ openMiscExpenseForm(edit.dataset.miscEdit); return; }
    if(del){ confirmDeleteMiscExpense(del.dataset.miscDelete); return; }
    const row=e.target.closest("[data-fin-open],[data-fin-project]");
    if(!row) return;
    openProjectModal(row.dataset.finOpen || row.dataset.finProject,"finance");
  });
  // Changes made in a project window (Project or Financial tab) show here once it is closed.
  new MutationObserver(()=>{
    if(!$("projectModal").classList.contains("open") && !$("page-financials").hidden) renderFinancialsPage();
  }).observe($("projectModal"),{attributes:true,attributeFilter:["class"]});
}

/* ---------- Misc expenses ----------
   What the company spends in a month that belongs to no project (gas, insurance, phone, software…):
   [{id, month:"YYYY-MM", description, amount, kind?:"return", notes?, createdAt, updatedAt}]. They never
   change a project's figures; "By month" subtracts them from the month's job profit.
   kind "return": money back (e.g. materials returned to the store), which adds to the net profit.
   The amount itself is always positive. */

const MISC_SUGGESTIONS = ["Gas","Insurance","Phone","Software","Advertising","Tools","Office","Rent","Vehicle","Bank fees","Accounting"];
const RETURN_SUGGESTIONS = ["Home Depot","Lowe's","Sherwin-Williams","Dunn-Edwards"];
const miscIsReturn = r=>r.kind==="return";

function normalizeMiscExpense(r){
  const out={id:String((r && r.id) || uid("misc")), month:FIN_MONTH_RE.test(r && r.month) ? r.month : finMonthOf(r && r.createdAt) || localISODate().slice(0,7),
    description:finStr(r && r.description), amount:finMoney(r && r.amount)};
  if(r && r.kind==="return") out.kind="return";
  finSet(out,"notes",finStr(r && r.notes));
  return finStamp(out,r || {});
}
function loadMiscExpenses(){
  const list=readStore(STORAGE_KEYS.miscExpenses,[]);
  return (Array.isArray(list) ? list : []).filter(r=>r && typeof r==="object" && r.id).map(normalizeMiscExpense);
}

function openMiscExpenseForm(id, month, kind){
  const now=localISODate().slice(0,7);
  const rec=id ? loadMiscExpenses().find(r=>r.id===id) : {id:uid("misc"), month:month || now, description:"", amount:"", kind:kind || ""};
  if(!rec) return;
  // Next month to two years back, plus the record's own month if it is older.
  const months=[];
  for(let i=1;i>=-24;i--) months.push(finMonthAdd(now,i));
  if(!months.includes(rec.month)) months.push(rec.month);
  months.sort().reverse();
  const ret=miscIsReturn(rec);
  const used=loadMiscExpenses().filter(r=>miscIsReturn(r)===ret).map(r=>r.description).filter(Boolean);
  const names=[...new Set([...used,...(ret ? RETURN_SUGGESTIONS : MISC_SUGGESTIONS)])];
  FIN_EDIT={type:"misc", id:rec.id, kind:rec.kind || "", isNew:false};
  $("finModalTitle").textContent=`${id ? "Edit" : "Add"} ${ret ? "return" : "misc expense"}`;
  $("finFormFields").innerHTML=`<p class="small">${ret ? "Money you got back this month, for example materials returned to the store. It adds to the month's net profit. If you already lowered the material cost in the project, do not enter it here too."
    : "A company expense of the month that belongs to no project. Costs of a job are added in the project's own Financial Dashboard."}</p>
    <div class="form-grid two">
      <div class="field"><label for="miscMonth">Month *</label><select id="miscMonth">${months.map(m=>`<option value="${m}"${m===rec.month ? " selected" : ""}>${escapeHtml(finMonthLabel(m))}</option>`).join("")}</select></div>
      <div class="field"><label for="miscAmount">${ret ? "Amount returned" : "Amount"} ($) *</label><input id="miscAmount" type="number" min="0" step="0.01" inputmode="decimal" value="${rec.amount || ""}"></div>
      <div class="field"><label for="miscDescription">${ret ? "Store / what was returned" : "What for"} *</label><input id="miscDescription" type="text" list="miscNames" autocomplete="off" placeholder="${ret ? "Home Depot, paint…" : "Gas, insurance, phone…"}" value="${escapeHtml(rec.description)}"></div>
      <div class="field"><label for="miscNotes">Notes</label><input id="miscNotes" type="text" autocomplete="off" value="${escapeHtml(rec.notes || "")}"></div>
    </div><datalist id="miscNames">${names.map(n=>`<option value="${escapeHtml(n)}">`).join("")}</datalist>`;
  $("finFormAttachments").innerHTML="";
  $("finFormAttachments").dataset.owner="";
  $("finFormDelete").hidden=!id;
  $("finFormSave").disabled=false;
  openModal("finModal");
  $("miscAmount").focus();
}

function submitMiscExpense(){
  const stop=(msg,el)=>{ alert(msg); $(el).focus(); };
  const value=Number($("miscAmount").value);
  if(!(finMoney(value)>0)){ stop("Please enter an amount more than $0.","miscAmount"); return; }
  if(!$("miscDescription").value.trim()){ stop(FIN_EDIT.kind==="return" ? "Please enter the store or what was returned." : "Please enter what the expense was for.","miscDescription"); return; }
  const list=loadMiscExpenses(), now=nowISO();
  const i=list.findIndex(r=>r.id===FIN_EDIT.id);
  const rec=normalizeMiscExpense({id:FIN_EDIT.id, month:$("miscMonth").value, description:$("miscDescription").value, amount:value, kind:FIN_EDIT.kind,
    notes:$("miscNotes").value, createdAt:i>=0 ? list[i].createdAt : now, updatedAt:now});
  if(i<0 && list.some(r=>r.month===rec.month && miscIsReturn(r)===miscIsReturn(rec) && r.amount===rec.amount && r.description.toLowerCase()===rec.description.toLowerCase()) &&
    !confirm("The same entry with the same amount is already in this month.\n\nAdd it anyway?")) return;
  if(i>=0) list[i]=rec; else list.push(rec);
  if(!writeStore(STORAGE_KEYS.miscExpenses,list)) return;
  FIN_EDIT=null;
  closeModal("finModal");
  renderFinancialsPage();
  showToast(`${miscIsReturn(rec) ? "Return" : "Misc expense"} ${i>=0 ? "saved" : "added"}: ${finMonthLabel(rec.month)}.`);
}

function confirmDeleteMiscExpense(id){
  const list=loadMiscExpenses(), r=list.find(x=>x.id===id);
  if(!r || (typeof cloudDeleteRefused==="function" && cloudDeleteRefused())) return false;
  if(!confirm(`Delete this ${miscIsReturn(r) ? "return" : "misc expense"}: "${r.description}", ${money(r.amount)}, ${finMonthLabel(r.month)}?`)) return false;
  if(!writeStore(STORAGE_KEYS.miscExpenses,list.filter(x=>x.id!==id))) return false;
  renderFinancialsPage();
  showToast(`${miscIsReturn(r) ? "Return" : "Misc expense"} deleted.`);
  return true;
}

// Under the monthly table: the misc expenses and returns of the months shown.
function financialsMiscHtml(data, rows){
  const shown=rows.filter(r=>(data.misc[r.month] || []).length);
  return `<section class="fin-card fin-month-projects fin-misc"><div class="fin-card-head"><h3>🧾 Misc expenses and returns by month</h3><div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-misc-add="">+ Add misc expense</button><button type="button" class="btn btn-light btn-sm" data-misc-add="" data-misc-kind="return">↩ Add return</button></div></div>
    ${shown.length ? shown.map((r,i)=>{ const list=data.misc[r.month]; return `<details data-fin-month-misc="${r.month}"${i ? "" : " open"}><summary><b>${escapeHtml(finMonthLabel(r.month))}</b><span>${[r.misc ? `Expenses <b>${money(r.misc)}</b>` : "", r.returns ? `Returns <b class="fin-good">+${money(r.returns)}</b>` : ""].filter(Boolean).join(" · ")}</span></summary>
      <div class="table-wrap"><table class="table responsive-table fin-table">
        <thead><tr><th>Expense</th><th>Notes</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${list.map(x=>`<tr><td data-label="Expense"><b>${escapeHtml(x.description || "—")}</b>${miscIsReturn(x) ? ` <span class="fin-badge fin-save">↩ Return</span>` : ""}</td><td data-label="Notes">${escapeHtml(x.notes || "—")}</td><td data-label="Amount" class="num ${miscIsReturn(x) ? "fin-good" : ""}"><b>${miscIsReturn(x) ? "+" : ""}${money(x.amount)}</b></td>
          <td><div class="row-actions"><button type="button" class="btn btn-light btn-sm" data-misc-edit="${escapeHtml(x.id)}">Edit</button><button type="button" class="btn btn-light btn-sm fin-del" data-misc-delete="${escapeHtml(x.id)}" aria-label="Delete">✕</button></div></td></tr>`).join("")}</tbody>
      </table></div></details>`; }).join("") : `<p class="small muted">No misc expenses or returns in these months yet.</p>`}
  </section>`;
}

/* ---------- By month ----------
   One row per month (Pacific time), company-wide:
     New leads        CRM projects created that month
     Estimates        estimates dated that month (an offer with options counts once, at its highest option)
     Signed           estimates the client signed that month (by the signature date)
     Invoiced         invoices dated that month (void invoices never count)
     Collected        client payments received that month (invoice payments, deposits, additional work)
     Costs incurred   materials, labor, basic / unexpected expenses and rework dated that month
     Misc             company expenses entered for that month (no project); net profit = job profit − misc + returns
     Returns          money back entered for that month (materials returned to the store)
     Jobs             projects of that month, with their revenue, costs and profit: a project whose
                      month was chosen in the CRM (card or project window) counts in that month,
                      whatever its stage; otherwise a completed project counts in the month it was
                      completed (profit counts completed projects only, as on the project view)
   A record without its own date counts in the month it was entered; a finished project without a saved
   completion date takes it from its history, its scheduled dates or its last update. The note under
   the table says how many figures were placed that way, so nobody mistakes an estimate for a fact. */

const FIN_MONTH_RE = /^\d{4}-\d{2}$/;

// "YYYY-MM" of a date ("2026-03-14") or a moment (ISO time, Pacific time), or "".
function finMonthOf(v){
  const t=String(v ?? "");
  if(/^\d{4}-\d{2}-\d{2}$/.test(t)) return t.slice(0,7);
  if(!t) return "";
  const d=new Date(t);
  return isNaN(d) ? "" : localISODate(d).slice(0,7);
}
function finMonthLabel(key){
  const [y,m]=key.split("-").map(Number);
  return new Date(Date.UTC(y,m-1,15)).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
}
function finMonthAdd(key, n){
  const [y,m]=key.split("-").map(Number);
  const t=new Date(Date.UTC(y,m-1+n,1));
  return t.toISOString().slice(0,7);
}

// The month a project's job counts in: the month chosen in the CRM, else (finished projects only)
// the month it was completed. {month, source} or null for an unfinished project without a month.
function projectJobMonth(p, history){
  if(p.workMonth && FIN_MONTH_RE.test(p.workMonth)) return {month:p.workMonth, source:"manual"};
  return finProjectDone(p) ? projectCompletionMonth(p,history) : null;
}

// When a finished project was completed: {month, source}. Sources, best first: "saved" (completedAt),
// "history" (the stage change in its activity history), "scheduled" (scheduled end or start date),
// "updated" (its last change).
function projectCompletionMonth(p, history){
  let m=finMonthOf(p.completedAt);
  if(m) return {month:m, source:"saved"};
  const titles=new Set(CRM_DONE_STAGES.flatMap(k=>[`Status changed to ${stageLabel(k)}`,`Lead created (${stageLabel(k)})`]));
  const at=(history.get(p.id) || []).filter(a=>titles.has(a.title)).map(a=>a.at).filter(Boolean).sort()[0];
  m=finMonthOf(at);
  if(m) return {month:m, source:"history"};
  m=finMonthOf(p.scheduledEndDate) || finMonthOf(p.scheduledDate);
  if(m) return {month:m, source:"scheduled"};
  return {month:finMonthOf(p.updatedAt) || finMonthOf(p.createdAt), source:"updated"};
}

function financialsMonthly(){
  return withFinanceSnapshot(()=>{
    const projects=loadProjects(), estimates=loadEstimates();
    const invoices=loadInvoices().filter(i=>i.status!=="void").map(computeInvoice);
    const history=new Map();
    for(const a of loadActivity()){ if(!history.has(a.projectId)) history.set(a.projectId,[]); history.get(a.projectId).push(a); }
    const months={};
    const row=k=>months[k] || (months[k]={month:k, leads:0, estimates:0, estimatesAmount:0, signed:0, signedAmount:0, invoiced:0,
      collected:0, costs:0, misc:0, returns:0, completed:0, revenue:0, completedCosts:0, profit:0});
    const notes={completion:{manual:0, saved:0, history:0, scheduled:0, updated:0}, undatedCosts:0, undatedPayments:0, acceptedUnsigned:0};
    const jobs={}; // month → the projects counted there: [{p, total, revenue, profit, source}]
    const add=(month, field, v)=>{ if(month) row(month)[field]+=v; };

    const misc={}; // month → its misc expenses and returns
    for(const x of loadMiscExpenses()){ add(x.month,miscIsReturn(x) ? "returns" : "misc",x.amount); (misc[x.month] || (misc[x.month]=[])).push(x); }
    projects.forEach(p=>add(finMonthOf(p.createdAt),"leads",1));

    // Estimates (not change orders): an offer with options once, dated by its first option.
    const offers=new Map();
    for(const e of estimates){
      if(isChangeOrder(e)) continue;
      const key=e.optionGroup || e.id;
      const o=offers.get(key) || {month:"", amount:0};
      o.month=o.month || finMonthOf(e.date) || finMonthOf(e.createdAt);
      o.amount=Math.max(o.amount,amount(e.customerTotal));
      offers.set(key,o);
      const sig=(e.signatures || []).filter(s=>s.type==="estimate" && s.status==="signed" && s.signedAt).map(s=>s.signedAt).sort()[0];
      if(sig){ add(finMonthOf(sig),"signed",1); add(finMonthOf(sig),"signedAmount",amount(e.customerTotal)); }
      else if(e.status==="accepted") notes.acceptedUnsigned++;
    }
    offers.forEach(o=>{ add(o.month,"estimates",1); add(o.month,"estimatesAmount",o.amount); });

    // Invoices and the payments on them.
    for(const i of invoices){
      const im=finMonthOf(i.date) || finMonthOf(i.createdAt);
      add(im,"invoiced",i.total);
      for(const pay of i.payments){
        const pm=finMonthOf(pay.date);
        if(!pm) notes.undatedPayments++;
        add(pm || im,"collected",amount(pay.amount));
      }
    }

    const coIds=new Set(estimates.filter(isChangeOrder).map(e=>e.id));
    for(const p of projects){
      const f=p.finance || {};
      const entered=r=>finMonthOf(r.createdAt) || finMonthOf(p.createdAt);
      const dated=r=>{ const m=finMonthOf(r.date); if(!m) notes.undatedCosts++; return m || entered(r); };
      // Money from the client kept on the project (deposits, additional work received).
      for(const r of f.clientPayments || []){
        const m=finMonthOf(r.date);
        if(!m) notes.undatedPayments++;
        add(m || entered(r),"collected",amount(r.amount));
      }
      for(const a of (f.additional || []).filter(a=>!(a.changeOrderId && coIds.has(a.changeOrderId)) && additionalApproved(a))){
        const got=additionalReceived(a);
        if(got) add(finMonthOf(a.date) || finMonthOf(a.approvalDate) || entered(a),"collected",got);
      }
      // Costs, in the month they were incurred.
      // A total set by hand is spread over its records' months in proportion; without records it
      // counts in the month it was typed.
      for(const type of FIN_COST_TYPES){
        const recs=finRecords(p,type), byHand=finOverride(p,type);
        const recorded=recs.reduce((t,r)=>t+finRecordCost(type,r),0);
        const share=byHand===null ? 1 : recorded ? byHand/recorded : 0;
        for(const r of recs) add(dated(r),"costs",finRecordCost(type,r)*share);
        if(byHand && !recorded) add(finMonthOf(f.overrides[type].at) || finMonthOf(p.createdAt),"costs",byHand);
      }
      // Jobs: their whole revenue, costs and profit in the month chosen in the CRM, or else (finished
      // projects) in the month they were completed.
      const c=projectJobMonth(p,history);
      if(c && c.month){
        let s;
        try{ s=financeSummary(p); }catch(e){ console.warn("Financials: could not compute",p.id,e); continue; }
        notes.completion[c.source]++;
        add(c.month,"completed",1); add(c.month,"revenue",s.totalRevenue);
        add(c.month,"completedCosts",s.totalCosts); add(c.month,"profit",s.netProfit);
        (jobs[c.month] || (jobs[c.month]=[])).push({p, total:s.totalRevenue, costs:s.totalCosts, profit:s.netProfit, source:c.source});
      }
    }
    const list=Object.values(months).filter(r=>FIN_MONTH_RE.test(r.month));
    for(const r of list) for(const k of Object.keys(r)) if(typeof r[k]==="number") r[k]=round2(r[k]);
    return {months, notes, jobs, misc};
  });
}

// The months shown for the chosen range, newest first; months without activity show zeros.
function financialsMonthRows(data, range){
  const now=localISODate().slice(0,7);
  const keys=Object.keys(data.months).filter(k=>FIN_MONTH_RE.test(k));
  let from, to=now;
  if(range==="year") from=now.slice(0,4)+"-01";
  else if(range==="lastyear"){ const y=Number(now.slice(0,4))-1; from=`${y}-01`; to=`${y}-12`; }
  else if(range==="all") from=keys.length ? keys.sort()[0] : now;
  else from=finMonthAdd(now,-11);
  if(range==="all" && keys.length) to=[...keys,now].sort().pop();
  const out=[];
  for(let k=to; k>=from; k=finMonthAdd(k,-1)){
    const r=data.months[k] || {month:k, leads:0, estimates:0, estimatesAmount:0, signed:0, signedAmount:0, invoiced:0, collected:0, costs:0, misc:0, returns:0, completed:0, revenue:0, completedCosts:0, profit:0};
    out.push({...r, net:round2(r.profit-r.misc+r.returns), margin:r.revenue ? round2(r.profit/r.revenue*100) : null});
    if(out.length>600) break;
  }
  return out;
}

function financialsMonthTotals(rows){
  const t={leads:0, estimates:0, estimatesAmount:0, signed:0, signedAmount:0, invoiced:0, collected:0, costs:0, misc:0, returns:0, completed:0, revenue:0, completedCosts:0, profit:0};
  for(const r of rows) for(const k of Object.keys(t)) t[k]+=r[k];
  for(const k of Object.keys(t)) t[k]=round2(t[k]);
  t.net=round2(t.profit-t.misc+t.returns);
  t.margin=t.revenue ? round2(t.profit/t.revenue*100) : null;
  return t;
}

function renderFinancialsMonthly(){
  const data=financialsMonthly();
  const rows=financialsMonthRows(data,$("finPageRange").value);
  const t=financialsMonthTotals(rows);
  const cnt=(n,v)=>n ? `${n} · <span class="small">${money(v)}</span>` : `<span class="muted">0</span>`;
  const amt=v=>v ? money(v) : `<span class="muted">${money(0)}</span>`;
  const sign=v=>v<0 ? "fin-bad" : v>0 ? "fin-good" : "";
  const cells=r=>`
      <td data-label="New leads" class="num">${r.leads || `<span class="muted">0</span>`}</td>
      <td data-label="Estimates" class="num">${cnt(r.estimates,r.estimatesAmount)}</td>
      <td data-label="Signed" class="num">${cnt(r.signed,r.signedAmount)}</td>
      <td data-label="Invoiced" class="num">${amt(r.invoiced)}</td>
      <td data-label="Collected" class="num">${amt(r.collected)}</td>
      <td data-label="Costs incurred" class="num">${amt(r.costs)}</td>
      <td data-label="Jobs" class="num">${r.completed || `<span class="muted">0</span>`}</td>
      <td data-label="Revenue (jobs)" class="num">${amt(r.revenue)}</td>
      <td data-label="Profit (jobs)" class="num ${sign(r.profit)}"><b>${money(r.profit)}</b></td>
      <td data-label="Margin" class="num">${finPct(r.margin)}</td>
      <td data-label="Misc expenses" class="num">${amt(r.misc)}${r.month ? ` <button type="button" class="btn-link misc-add" data-misc-add="${r.month}" aria-label="Add misc expense for ${escapeHtml(finMonthLabel(r.month))}" title="Add">+<span> Add</span></button>` : ""}</td>
      <td data-label="Returns" class="num">${amt(r.returns)}${r.month ? ` <button type="button" class="btn-link misc-add" data-misc-add="${r.month}" data-misc-kind="return" aria-label="Add return for ${escapeHtml(finMonthLabel(r.month))}" title="Add">+<span> Add</span></button>` : ""}</td>
      <td data-label="Net profit" class="num ${sign(r.net)}"><b>${money(r.net)}</b></td>`;
  const body=rows.map(r=>`<tr data-fin-month="${r.month}"><td data-label="Month"><b>${escapeHtml(finMonthLabel(r.month))}</b></td>${cells(r)}</tr>`).join("");
  const n=data.notes, c=n.completion;
  const guessed=c.history+c.scheduled+c.updated;
  const notes=[
    guessed ? `${guessed} completed job${guessed===1?" has":"s have"} no saved completion date (saved from now on when a job moves to Project Completed), so the month was taken from ${[
      c.history ? `the project history (${c.history})` : "", c.scheduled ? `the scheduled dates (${c.scheduled})` : "", c.updated ? `the last update (${c.updated})` : ""].filter(Boolean).join(", ")}.` : "",
    n.undatedCosts ? `${n.undatedCosts} cost record${n.undatedCosts===1?" has":"s have"} no date and ${n.undatedCosts===1?"is":"are"} counted in the month ${n.undatedCosts===1?"it was":"they were"} entered.` : "",
    n.undatedPayments ? `${n.undatedPayments} client payment${n.undatedPayments===1?" has":"s have"} no date and ${n.undatedPayments===1?"is":"are"} counted in the invoice's (or entry) month.` : "",
    n.acceptedUnsigned ? `${n.acceptedUnsigned} accepted estimate${n.acceptedUnsigned===1?" was":"s were"} not signed through the app, so ${n.acceptedUnsigned===1?"it has":"they have"} no signing date and ${n.acceptedUnsigned===1?"is":"are"} not in "Signed".` : ""
  ].filter(Boolean);
  const best=rows.filter(r=>r.completed).sort((a,b)=>b.profit-a.profit)[0];
  const kpis=[
    finKpi("Collected",money(t.collected),`Invoiced ${money(t.invoiced)}`,"fin-kpi-main"),
    finKpi("Costs incurred",money(t.costs),"Every project, by cost date","fin-kpi-main"),
    finKpi("Profit (jobs)",money(t.profit),`${t.completed} job${t.completed===1?"":"s"} · margin ${finPct(t.margin)}${best ? ` · best month ${finMonthLabel(best.month)}` : ""}`,`fin-kpi-main fin-kpi-${t.profit<0 ? "neg" : "pos"}`),
    finKpi("Misc expenses",money(t.misc),"Company expenses, no project"),
    finKpi("Returns",money(t.returns),"Money back, e.g. from the store"),
    finKpi("Net profit",money(t.net),"Profit (jobs) − misc expenses + returns",`fin-kpi-main fin-kpi-${t.net<0 ? "neg" : "pos"}`),
    finKpi("Signed",`${t.signed}`,money(t.signedAmount)),
    finKpi("Estimates",`${t.estimates}`,money(t.estimatesAmount)),
    finKpi("New leads",`${t.leads}`,rows.length ? `${round2(t.leads/rows.length).toLocaleString("en-US")} a month on average` : "")
  ].join("");
  $("finPageBody").innerHTML=`
    <div class="fin fin-page fin-monthly">
      <div class="fin-kpis">${kpis}</div>
      <div class="table-wrap"><table class="table responsive-table fin-table fin-month-table">
        <thead><tr><th>Month</th><th class="num">New leads</th><th class="num">Estimates</th><th class="num">Signed</th><th class="num">Invoiced</th><th class="num">Collected</th><th class="num">Costs incurred</th><th class="num">Jobs</th><th class="num">Revenue (jobs)</th><th class="num">Profit (jobs)</th><th class="num">Margin</th><th class="num">Misc expenses</th><th class="num">Returns</th><th class="num">Net profit</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr class="fin-page-total"><td data-label="Month"><b>Total (${rows.length} month${rows.length===1?"":"s"})</b></td>${cells(t)}</tr></tfoot>
      </table></div>
      ${financialsMiscHtml(data,rows)}
      ${financialsMonthProjectsHtml(data,rows)}
      ${notes.length ? `<div class="fin-month-notes small"><b>How some months were placed:</b><ul>${notes.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ul></div>` : ""}
      <p class="small">Months are in Pacific time. Collected, invoiced and costs follow the date of each payment, invoice and cost. A job's revenue, costs and profit all count in its month: the month chosen on its CRM card (📅 Month), else the month it was completed (Project Completed or Follow-up). Estimates count once per offer, at its highest option. Void invoices never count. Net profit is the profit of the month's jobs minus its misc expenses plus its returns; Costs incurred are project costs only.</p>
    </div>`;
}

// Under the table: each month's projects, "Client — total", for the months shown.
function financialsMonthProjectsHtml(data, rows){
  const shown=rows.filter(r=>(data.jobs[r.month] || []).length);
  if(!shown.length) return `<p class="small muted">No projects in these months yet. Choose a project's month on its CRM card (📅 Month) to list it here.</p>`;
  const how={manual:"month chosen in the CRM", saved:"completed", history:"completed (from history)", scheduled:"completed (scheduled date)", updated:"completed (last update)"};
  return `<section class="fin-card fin-month-projects"><h3>Projects by month</h3>${shown.map(r=>{
    const list=data.jobs[r.month].slice().sort((a,b)=>(a.p.clientName || "").localeCompare(b.p.clientName || ""));
    const sum=round2(list.reduce((t,j)=>t+j.total,0));
    return `<details data-fin-month-projects="${r.month}"><summary><b>${escapeHtml(finMonthLabel(r.month))}</b><span>${list.length} project${list.length===1?"":"s"} · <b>${money(sum)}</b></span></summary>
      <div class="table-wrap"><table class="table responsive-table fin-table">
        <thead><tr><th>Project</th><th>Stage</th><th class="num">Total</th><th class="num">Profit</th><th>Why this month</th></tr></thead>
        <tbody>${list.map(j=>`<tr data-fin-project="${escapeHtml(j.p.id)}" class="fin-page-row">
          <td data-label="Project"><b>${escapeHtml(j.p.clientName || j.p.address || "Unnamed client")}</b>${j.p.estimateNumber ? ` <span class="small">${escapeHtml(j.p.estimateNumber)}</span>` : ""}</td>
          <td data-label="Stage">${escapeHtml(stageLabel(j.p.stage))}</td>
          <td data-label="Total" class="num"><b>${money(j.total)}</b></td>
          <td data-label="Profit" class="num ${j.profit<0 ? "fin-bad" : ""}">${money(j.profit)}</td>
          <td data-label="Why this month" class="small">${escapeHtml(how[j.source] || "")}</td></tr>`).join("")}</tbody>
        <tfoot><tr class="fin-page-total"><td><b>Total</b></td><td></td><td class="num"><b>${money(sum)}</b></td><td class="num"><b>${money(round2(list.reduce((t,j)=>t+j.profit,0)))}</b></td><td></td></tr></tfoot>
      </table></div></details>`;
  }).join("")}</section>`;
}

function exportFinancialsMonthlyCsv(){
  const rows=financialsMonthRows(financialsMonthly(),$("finPageRange").value);
  const head=["Month","New leads","Estimates","Estimates $","Signed","Signed $","Invoiced","Collected","Costs incurred","Jobs","Revenue (jobs)","Costs (jobs)","Profit (jobs)","Margin %","Misc expenses","Returns","Net profit"];
  const lines=[head.join(",")].concat(rows.map(r=>[r.month,r.leads,r.estimates,r.estimatesAmount,r.signed,r.signedAmount,r.invoiced,r.collected,r.costs,
    r.completed,r.revenue,r.completedCosts,r.profit,r.margin===null ? "" : r.margin,r.misc,r.returns,r.net].join(",")));
  const blob=new Blob(["﻿"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download=`financials-monthly-${localISODate()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
