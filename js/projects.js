"use strict";

/* One customer → several projects → several estimates in each project.

   The customer is the Client record (js/clients.js). Each CRM card is one project (one job) of
   that customer: every project of the same customer carries the same client_id, so adding a
   project never creates a second customer / lead. Each project has its own name, description,
   property (address), status (pipeline stage), estimates, financials and history.

   Estimates of a project: every estimate with crmProjectId = the project. One of them is the
   project's *main* estimate (project.estimateId, as before): it gives the contract value, the
   invoice, the change orders and the Financial Dashboard's revenue. Saving another estimate for a
   project no longer replaces the main one; it is kept next to it (with its own status and history).
   The main estimate changes only when the user chooses "Make main estimate", or when another
   estimate is accepted while the main one is not.

   The "📁 Projects" tab of the lead window lists all projects of the customer. Existing records
   are not changed until the user adds a project or links a lead (both on a click). */

/* ---------- reading ---------- */

// The project's own name, or what it can be recognised by (services / estimate number).
function projectTitle(p){
  return (p && p.projectName) || (p ? projectLabel(p) : "Project");
}

// All projects of the customer of p (oldest first). A project not linked to a client yet is alone.
function customerProjects(p, all){
  if(!p) return [];
  if(!p.client_id) return [p];
  const list=(all || loadProjects()).filter(x=>x.client_id===p.client_id);
  if(!list.some(x=>x.id===p.id)) list.push(p);
  return list.sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
}

// Leads that look like the same customer (same email or phone) but are not linked to its client.
function sameCustomerCandidates(p, all){
  const e=normEmail(p.clientEmail), ph=normPhone(p.clientPhone);
  if(!e && !ph) return [];
  return (all || loadProjects()).filter(x=>x.id!==p.id && (!p.client_id || x.client_id!==p.client_id) &&
    ((e && normEmail(x.clientEmail)===e) || (ph && normPhone(x.clientPhone)===ph)));
}

// {main, list, cos}: the project's estimates (main first, then oldest first) and their change orders.
function projectEstimates(p, all){
  all=all || loadEstimates();
  const main=p.estimateId ? all.find(e=>e.id===p.estimateId) || null : null;
  const inProject=e=>e.crmProjectId===p.id || e.id===p.estimateId || !!(main && main.optionGroup && e.optionGroup===main.optionGroup);
  const list=all.filter(e=>!isChangeOrder(e) && inProject(e)).sort((a,b)=>{
    const am=isMainEstimate(p,a,main), bm=isMainEstimate(p,b,main);
    if(am!==bm) return am ? -1 : 1;
    return String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.optionLabel).localeCompare(String(b.optionLabel));
  });
  const ids=new Set(list.map(e=>e.id));
  const cos=all.filter(e=>isChangeOrder(e) && (ids.has(e.changeOrderOf) || e.crmProjectId===p.id));
  return {main, list, cos};
}

// The main estimate, or one of the options of the main offer.
function isMainEstimate(p, e, main){
  if(!e || !p.estimateId) return false;
  if(e.id===p.estimateId) return true;
  main=main===undefined ? getEstimate(p.estimateId) : main;
  return !!(main && main.optionGroup && e.optionGroup===main.optionGroup);
}

/* ---------- the main estimate ---------- */

// When an estimate is saved for a project: does it become the project's main estimate?
// Only when the project has none (or it was deleted), or it is that estimate / one of its options.
function estimateBecomesMain(project, est){
  if(!project || !est || isChangeOrder(est)) return false;
  const main=project.estimateId ? getEstimate(project.estimateId) : null;
  return !main || isMainEstimate(project,est,main);
}

function makeMainEstimate(projectId, estimateId){
  const p=getProject(projectId), est=getEstimate(estimateId);
  if(!p || !est || isChangeOrder(est)) return false;
  // The estimate that was main stays in the project as one of its estimates.
  const old=p.estimateId ? getEstimate(p.estimateId) : null;
  if(old && old.crmProjectId!==p.id) updateEstimate(old.id,{crmProjectId:p.id});
  if(est.crmProjectId!==p.id) updateEstimate(est.id,{crmProjectId:p.id});
  const link=linkProjectToEstimate(p.id,getEstimate(est.id));
  if(!link) return false;
  refreshProjectContract(p.id);
  return true;
}

// After the main estimate was deleted: another estimate of the project takes its place
// (the newest accepted one, else the newest). Called by unlinkEstimateFromProjects.
function promoteNextEstimate(projectId){
  const p=getProject(projectId);
  if(!p || (p.estimateId && getEstimate(p.estimateId))) return;
  const rest=loadEstimates().filter(e=>e.crmProjectId===p.id && !isChangeOrder(e))
    .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const next=rest.find(estimateIsAgreed) || rest[0];
  if(next){
    linkProjectToEstimate(p.id,next);
    refreshProjectContract(p.id);
  }
}

/* ---------- customer link ---------- */

// Makes sure the project is linked to a client (an existing client with the same email / phone,
// else a new one) and to a property for its address. Returns the updated project, or null.
// Only the links are added: the project's own details are not changed.
function ensureProjectClient(projectId){
  const p=getProject(projectId);
  if(!p) return null;
  let clientId=p.client_id && getClient(p.client_id) ? p.client_id : "";
  if(!clientId){
    const m=findClientMatch(p);
    if(m) clientId=m.client.id;
    else{
      const c=createClient({clientName:p.clientName || p.address || "Client", clientEmail:p.clientEmail, clientPhone:p.clientPhone});
      if(c.error){ alert(c.error); return null; }
      clientId=c.id;
    }
  }
  let propertyId=p.propertyId && getProperty(p.propertyId) ? p.propertyId : "";
  if(!propertyId && p.address.trim()){
    let prop=findClientProperty(clientId,p);
    if(prop && prop.archived) prop=setPropertyArchived(prop.id,false);
    if(!prop) prop=addProperty(clientId,p);
    if(prop && !prop.error) propertyId=prop.id;
  }
  if(clientId===p.client_id && propertyId===p.propertyId) return p;
  return updateProject(p.id,{client_id:clientId, propertyId});
}

// Links another lead (a duplicate made for a second job) to this customer. Nothing is deleted
// or merged: the lead keeps all its details, estimates and history and becomes one of the
// customer's projects.
function linkLeadToCustomer(projectId, otherId){
  const p=ensureProjectClient(projectId);
  const o=getProject(otherId);
  if(!p || !o) return false;
  let propertyId=o.propertyId && (getProperty(o.propertyId)||{}).clientId===p.client_id ? o.propertyId : "";
  if(!propertyId && o.address.trim()){
    let prop=findClientProperty(p.client_id,o);
    if(prop && prop.archived) prop=setPropertyArchived(prop.id,false);
    if(!prop) prop=addProperty(p.client_id,o);
    if(prop && !prop.error) propertyId=prop.id;
  }
  return !!updateProject(o.id,{client_id:p.client_id, propertyId});
}

/* ---------- the Projects tab ---------- */

function projectStageBadge(p){
  const cls=p.canceled ? "status-rejected" : ["completed","followup"].includes(p.stage) ? "status-completed" : p.stage==="lead" ? "status-draft" : "status-sent";
  return `<span class="status-badge ${cls}">${escapeHtml(projectStageText(p))}</span>`;
}

function projectEstimateRowHtml(p, e, main, co){
  const isMain=!co && isMainEstimate(p,e,main);
  const sent=e.sentAt ? `Sent ${formatDate(String(e.sentAt).slice(0,10))}${e.sentVia?` via ${escapeHtml(e.sentVia)}`:""}` : e.status==="draft" ? "Not sent yet" : "";
  const meta=[`Created ${formatDate(String(e.createdAt || e.date || "").slice(0,10))}`, sent,
    e.updatedAt && e.updatedAt!==e.createdAt ? `updated ${formatDate(String(e.updatedAt).slice(0,10))}` : ""].filter(Boolean).join(" · ");
  const canMain=!co && !isMain && !e.legacy;
  return `<div class="prj-est ${co?"prj-est-co":""} ${isMain?"prj-est-main":""}" data-prj-est="${escapeHtml(e.id)}">
    <div class="prj-est-info">
      <div><b>${escapeHtml(e.estimateNumber || "Estimate")}</b>
        ${co ? `<span class="co-badge">🔁 ${escapeHtml(changeOrderLabel(e))}</span>` : ""}
        ${e.optionLabel ? `<span class="opt-badge">${escapeHtml(e.optionLabel)}</span>` : ""}
        ${isMain ? `<span class="prj-main-badge" title="Gives the contract value, the invoice and the financials">★ Main estimate</span>` : ""}
        · <b>${money(e.customerTotal)}</b>
        <span class="status-badge status-${escapeHtml(e.status)}">${escapeHtml(capitalize(e.status))}</span>
        ${estimateSignBadgeHtml(e)}</div>
      <div class="small">${meta}</div>
    </div>
    <div class="row-actions">
      <button type="button" class="btn btn-light btn-sm" data-prj-open-est="${escapeHtml(e.id)}">Open</button>
      ${canMain ? `<button type="button" class="btn btn-light btn-sm" data-prj-main="${escapeHtml(e.id)}" title="Use this estimate for the contract value, the invoice and the financials">Make main</button>` : ""}
    </div>
  </div>`;
}

// Estimate history of a project: created, sent, signed, status changes, emails with documents.
const PRJ_HISTORY_KINDS = ["estimate","email","signature_sent","signed","signature_withdrawn"];

function projectCardHtml(p, current, all){
  const {main, list, cos}=projectEstimates(p,all);
  const rows=list.map(e=>projectEstimateRowHtml(p,e,main,false)
    +cos.filter(c=>c.changeOrderOf===e.id).map(c=>projectEstimateRowHtml(p,c,main,true)).join("")).join("");
  const loose=cos.filter(c=>!list.some(e=>e.id===c.changeOrderOf)).map(c=>projectEstimateRowHtml(p,c,main,true)).join("");
  const hist=activityForProject(p.id).filter(a=>PRJ_HISTORY_KINDS.includes(a.kind));
  const sel=`<select class="prj-stage" data-prj-stage="${escapeHtml(p.id)}" aria-label="Status of ${escapeHtml(projectTitle(p))}">
    ${CRM_STAGES.map(s=>`<option value="${s.key}"${s.key===p.stage?" selected":""}>${escapeHtml(s.label)}</option>`).join("")}</select>`;
  return `<article class="prj-card ${current?"prj-current":""}" data-prj="${escapeHtml(p.id)}">
    <div class="prj-head">
      <div>
        <h4>📁 ${escapeHtml(projectTitle(p))}${p.projectName ? "" : ` <span class="small">(no name yet)</span>`}</h4>
        ${current ? `<span class="prj-here">This window</span>` : ""}
      </div>
      <div class="prj-status">${p.canceled || p.stage==="prospect" ? projectStageBadge(p) : ""}${sel}</div>
    </div>
    ${p.projectDescription ? `<p class="prj-desc">${escapeHtml(p.projectDescription)}</p>` : ""}
    <div class="small">📍 ${escapeHtml(p.address || "No address")}${p.estimateTotal ? ` · contract ${money(p.estimateTotal)}` : ""} · created ${escapeHtml(formatDate(String(p.createdAt).slice(0,10)))}</div>
    <div class="prj-ests">
      <div class="prj-ests-head"><b>Estimates (${list.length+cos.length})</b>
        <button type="button" class="btn btn-primary btn-sm" data-prj-new-est="${escapeHtml(p.id)}">+ Create Estimate</button></div>
      ${rows+loose || `<div class="muted small">No estimates yet.</div>`}
    </div>
    ${hist.length ? `<details class="prj-hist"><summary>Estimate history (${hist.length})</summary><ul class="hist-list">${hist.slice(0,40).map(activityItemHtml).join("")}</ul></details>` : ""}
    <div class="btn-row">
      ${current ? "" : `<button type="button" class="btn btn-light btn-sm" data-prj-open="${escapeHtml(p.id)}">Open project</button>`}
      <button type="button" class="btn btn-light btn-sm" data-prj-fin="${escapeHtml(p.id)}">💰 Financials</button>
    </div>
  </article>`;
}

function renderProjectsPane(){
  const pane=$("pmProjectsPane");
  const p=getProject(EDITING_PROJECT_ID);
  if(!p){ pane.innerHTML=""; return; }
  const allP=loadProjects(), allE=loadEstimates();
  const client=p.client_id ? getClient(p.client_id) : null;
  const projects=customerProjects(p,allP);
  const twins=sameCustomerCandidates(p,allP);
  const name=(client && client.clientName) || p.clientName || "This customer";
  const contact=[(client||p).clientEmail,(client||p).clientPhone].filter(Boolean).join(" · ");
  pane.innerHTML=`
    <div class="prj-top">
      <div>
        <h3>👤 ${escapeHtml(name)}</h3>
        <div class="small">${escapeHtml(contact || "No email or phone")} · ${projects.length} project${projects.length===1?"":"s"}</div>
      </div>
      <button type="button" class="btn btn-primary" data-prj-add>+ Add New Project</button>
    </div>
    <p class="small">One customer, several jobs: each project has its own name, address, status, estimates, financials and history. Adding a project here never creates a second lead for the customer.${client ? "" : " This lead is not linked to a client record yet: adding a project links it (to the existing client with the same email or phone, if there is one)."}</p>
    ${twins.length ? `<div class="prj-twins"><b>Same customer?</b> These leads have the same email or phone but are separate:
      ${twins.map(t=>`<div class="prj-twin"><span>${escapeHtml(t.clientName || t.address || "Lead")} · ${escapeHtml(projectTitle(t))} · ${escapeHtml(stageLabel(t.stage))}</span>
        <button type="button" class="btn btn-light btn-sm" data-prj-link="${escapeHtml(t.id)}">Add to this customer's projects</button></div>`).join("")}
      <div class="small">Nothing is deleted: the lead keeps its estimates, financials and history and is listed here as one of the projects.</div></div>` : ""}
    <div class="prj-list">${projects.map(x=>projectCardHtml(x,x.id===p.id,allE)).join("")}</div>`;
  $("pmTabProjects").textContent=`📁 Projects (${projects.length})`;
}

/* ---------- unsaved changes in the Project tab ---------- */

let PM_SNAPSHOT = "";

function pmFormSnapshot(){
  return JSON.stringify([...$("pmDetailsPane").querySelectorAll("input,select,textarea")].filter(el=>el.id)
    .map(el=>[el.id, el.type==="checkbox" ? el.checked : el.value]));
}
function pmFormDirty(){ return !!EDITING_PROJECT_ID && !!PM_SNAPSHOT && pmFormSnapshot()!==PM_SNAPSHOT; }
function confirmLeavePmForm(){
  return !pmFormDirty() || confirm("The Project tab has unsaved changes. Leave without saving them?");
}

/* ---------- Add New Project ---------- */

let PRJ_FORM = null; // {fromId}

function prjPropertyOptions(p, selected){
  const props=p.client_id ? clientProperties(p.client_id) : [];
  const opts=props.map(r=>`<option value="${escapeHtml(r.id)}"${r.id===selected?" selected":""}>${escapeHtml(r.address)}</option>`).join("");
  const same=!props.length && p.address ? `<option value="__same" selected>${escapeHtml(p.address)}</option>` : "";
  return same+opts+`<option value=""${!same && !selected && !props.length?" selected":""}>No address yet</option>`;
}

function openAddProjectForm(){
  const p=getProject(EDITING_PROJECT_ID);
  if(!p) return;
  PRJ_FORM={fromId:p.id};
  $("prjClient").textContent=(getClient(p.client_id)||p).clientName || p.clientName || "this customer";
  $("prjName").value="";
  $("prjDesc").value="";
  $("prjProperty").innerHTML=prjPropertyOptions(p,p.propertyId);
  $("prjStage").innerHTML=CRM_STAGES.map(s=>`<option value="${s.key}">${escapeHtml(s.label)}</option>`).join("");
  $("prjStage").value="lead";
  $("prjSave").disabled=false;
  openModal("prjModal");
  $("prjName").focus();
}

// The customer gets a client record first (needed to keep a list of their addresses).
function prjAddAddress(){
  if(!PRJ_FORM) return;
  const p=ensureProjectClient(PRJ_FORM.fromId);
  if(!p) return;
  afterCustomerLinked(p);
  openAddressForm(p.client_id,r=>{
    $("prjProperty").innerHTML=prjPropertyOptions(getProject(p.id),r.id);
  });
}

// The lead window's client / property pickers follow a link made here.
function afterCustomerLinked(p){
  if(EDITING_PROJECT_ID===p.id) preparePmClient(p,null);
  PM_SNAPSHOT=EDITING_PROJECT_ID ? pmFormSnapshot() : PM_SNAPSHOT;
}

function submitAddProjectForm(){
  if(!PRJ_FORM || $("prjSave").disabled) return;
  const name=$("prjName").value.trim();
  if(!name){ alert("Please enter the project name (e.g. Kitchen remodel)."); $("prjName").focus(); return; }
  const from=getProject(PRJ_FORM.fromId);
  if(!from) return;
  // A second project with the same name for this customer asks first (no accidental duplicates).
  if(customerProjects(from).some(x=>normName(x.projectName)===normName(name)) &&
     !confirm(`This customer already has a project named "${name}". Add another one?`)) return;
  $("prjSave").disabled=true;
  const p=ensureProjectClient(from.id);
  if(!p){ $("prjSave").disabled=false; return; }
  afterCustomerLinked(p);
  const client=getClient(p.client_id);
  const pick=$("prjProperty").value;
  const prop=pick==="__same" ? getProperty(p.propertyId) : pick ? getProperty(pick) : null;
  const addr=prop ? normalizeAddressFields(prop) : pick==="__same" ? normalizeAddressFields(p) : {};
  const stage=$("prjStage").value;
  const record=newProjectRecord({
    clientName:(client && client.clientName) || p.clientName,
    clientEmail:(client && client.clientEmail) || p.clientEmail,
    clientPhone:(client && client.clientPhone) || p.clientPhone,
    ...addr,
    client_id:p.client_id,
    propertyId:prop ? prop.id : "",
    projectName:name,
    projectDescription:$("prjDesc").value.trim(),
    stage:CRM_STAGE_KEYS.includes(stage) ? stage : "lead",
    folder:p.folder
  });
  const list=loadProjects();
  list.push(record);
  if(!saveProjects(list)){ $("prjSave").disabled=false; return; }
  PRJ_FORM=null;
  closeModal("prjModal");
  renderProjectsPane();
  renderCrmBoard();
  showToast(`Project "${name}" added for ${record.clientName || "this customer"}.`);
  const card=$("pmProjectsPane").querySelector(`[data-prj="${CSS.escape(record.id)}"]`);
  if(card){ card.classList.add("prj-new"); card.scrollIntoView({block:"nearest"}); }
}

/* ---------- events ---------- */

function handleProjectsPaneClick(e){
  const t=e.target;
  const at=sel=>t.closest(sel);
  let el;
  if(at("[data-prj-add]")){ openAddProjectForm(); return; }
  if((el=at("[data-prj-new-est]"))){
    if(!confirmLeavePmForm()) return;
    createEstimateFromProject(el.dataset.prjNewEst,{fresh:true});
    return;
  }
  if((el=at("[data-prj-open-est]"))){
    if(!confirmLeavePmForm() || !confirmDiscardChanges()) return;
    closeModal("projectModal");
    openEstimate(el.dataset.prjOpenEst);
    showPage("builder");
    return;
  }
  if((el=at("[data-prj-main]"))){
    const card=el.closest("[data-prj]");
    const est=getEstimate(el.dataset.prjMain);
    if(!card || !est) return;
    if(!confirm(`Make ${est.estimateNumber} the main estimate of this project?\n\nIt gives the contract value, the invoice and the financials. The other estimates stay in the project.`)) return;
    if(makeMainEstimate(card.dataset.prj,est.id)){
      const cur=getProject(EDITING_PROJECT_ID);
      if(cur && cur.id===card.dataset.prj) PM_JOB_TOTAL=cur.estimateTotal;
      renderProjectsPane();
      renderCrmBoard();
      updateBuilderMeta();
      showToast(`${est.estimateNumber} is now the main estimate.`);
    }
    return;
  }
  if((el=at("[data-prj-open]"))){
    if(!confirmLeavePmForm()) return;
    openProjectModal(el.dataset.prjOpen);
    return;
  }
  if((el=at("[data-prj-fin]"))){
    const id=el.dataset.prjFin;
    if(id===EDITING_PROJECT_ID){ showProjectTab("finance"); return; }
    if(!confirmLeavePmForm()) return;
    openProjectModal(id,"finance");
    return;
  }
  if((el=at("[data-prj-link]"))){
    const o=getProject(el.dataset.prjLink);
    if(!o || !confirm(`Add ${o.clientName || "this lead"} (${projectTitle(o)}) to this customer's projects?\n\nNothing is deleted: it keeps its estimates, financials and history.`)) return;
    if(linkLeadToCustomer(EDITING_PROJECT_ID,o.id)){
      afterCustomerLinked(getProject(EDITING_PROJECT_ID));
      renderProjectsPane();
      renderCrmBoard();
      showToast("Added to this customer's projects.");
    }
  }
}

function handleProjectsPaneChange(e){
  const el=e.target.closest("[data-prj-stage]");
  if(!el) return;
  const id=el.dataset.prjStage, p=getProject(id);
  if(!p || p.stage===el.value) return;
  moveProject(id,el.value);
  const now=getProject(id);
  // The Project tab of the open window shows the same status (its Save would otherwise undo it).
  if(id===EDITING_PROJECT_ID && now){
    const wasClean=!pmFormDirty();
    $("pmStage").value=now.stage;
    $("pmProspectStatus").value=now.prospectStatus;
    if(wasClean) PM_SNAPSHOT=pmFormSnapshot();
  }
  renderProjectsPane();
}

function wireProjectsEvents(){
  const pane=$("pmProjectsPane");
  pane.addEventListener("click",handleProjectsPaneClick);
  pane.addEventListener("change",handleProjectsPaneChange);
  $("prjForm").addEventListener("submit",e=>{ e.preventDefault(); submitAddProjectForm(); });
  $("prjAddAddress").addEventListener("click",prjAddAddress);
  // Escape closes only the top window (Add Address, then Add New Project), not the lead window.
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape" || !$("prjModal").classList.contains("open") || $("confirmModal").classList.contains("open")) return;
    e.stopImmediatePropagation();
    closeModal($("addressModal").classList.contains("open") ? "addressModal" : "prjModal");
  },true);
}
