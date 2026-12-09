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

function renderFinancialsPage(){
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
      <td data-label="Stage">${escapeHtml(stageLabel(p.stage))}${p.canceled ? ` <span class="fin-badge fin-over">Canceled</span>` : ""}${r.done ? `<div><span class="fin-badge fin-save">In profit</span></div>` : `<div><span class="fin-badge fin-even">In progress · not in profit</span></div>`}</td>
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
  const head=["Client","Address","Estimate #","Stage","Original contract","Approved additional work","Total revenue","Materials","Labor",
    "Basic expenses","Unexpected expenses","Rework","Total costs","Net profit","Margin %","Invoiced","Collected","Client owes","Unpaid payroll","Planned costs","Counted in profit"];
  const cell=v=>{ const t=String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g,'""')}"` : t; };
  const lines=[head.map(cell).join(",")].concat(list.map(({p,s,done})=>[p.clientName,p.address,p.estimateNumber,stageLabel(p.stage),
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
  ["finPageSearch","finPageStage","finPageShow","finPageSort"].forEach(id=>$(id).addEventListener(id==="finPageSearch" ? "input" : "change",renderFinancialsPage));
  $("btnFinExport").addEventListener("click",exportFinancialsCsv);
  $("finPageBody").addEventListener("click",e=>{
    const row=e.target.closest("[data-fin-open],[data-fin-project]");
    if(!row) return;
    openProjectModal(row.dataset.finOpen || row.dataset.finProject,"finance");
  });
  // Changes made in a project window (Project or Financial tab) show here once it is closed.
  new MutationObserver(()=>{
    if(!$("projectModal").classList.contains("open") && !$("page-financials").hidden) renderFinancialsPage();
  }).observe($("projectModal"),{attributes:true,attributeFilter:["class"]});
}
