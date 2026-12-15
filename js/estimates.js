"use strict";

/* Estimate Builder, Saved Estimates, Print/PDF and Email. */

const ESTIMATE_STATUSES = ["draft","sent","accepted","rejected","completed"];

// The estimate currently open in the builder. Client fields live in the form inputs;
// line items live here and are rendered into the category sections.
// customCategories: ids of the custom categories shown in this estimate (in order);
// categoryNames: names saved with the estimate, used if a category is later deleted.
// changeOrderOf / changeOrderSeq: set when the builder holds a change order (js/changeorders.js).
let BUILDER = {id:null, crmProjectId:null, status:null, taxMode:null, items:[], customCategories:[], categoryNames:{}, changeOrderOf:"", changeOrderSeq:0};
let CLEAN_SNAPSHOT = "";
let CUSTOM_SERVICE_CATEGORY = "drywall";

/* ---------- Reading the builder ---------- */

function readBuilderInput(){
  return {
    estimateNumber:$("estimateNumber").value.trim(),
    date:$("estimateDate").value,
    clientName:$("clientName").value.trim(),
    clientEmail:$("clientEmail").value.trim(),
    clientPhone:$("clientPhone").value.trim(),
    clientMessage:$("clientMessage").value.trim(),
    address:BUILDER_ADDRESS.getData().address,
    addressData:BUILDER_ADDRESS.getData(),
    items:BUILDER.items,
    taxRate:$("estTaxRate").value,
    taxMode:BUILDER.taxMode || SETTINGS.taxMode,
    customCategories:BUILDER.customCategories.map(id=>({id,name:builderCategoryLabel(id)})),
    optionGroup:BUILDER.optionGroup || "",
    optionLabel:BUILDER.optionLabel || "",
    changeOrderOf:BUILDER.changeOrderOf || "",
    changeOrderSeq:BUILDER.changeOrderSeq || 0
  };
}

// Builder data + totals from the single calculation engine.
function getEstimateData(){
  const input=readBuilderInput();
  return {...input, id:BUILDER.id, ...computeEstimateTotals(input)};
}

function builderSnapshot(){
  return JSON.stringify(readBuilderInput());
}

function markClean(){
  CLEAN_SNAPSHOT=builderSnapshot();
  updateBuilderMeta();
}

function hasUnsavedChanges(){
  const d=readBuilderInput();
  if(!BUILDER.id && !d.clientName && !d.clientEmail && !d.clientPhone && !d.address && !d.items.length) return false;
  return builderSnapshot()!==CLEAN_SNAPSHOT;
}

function confirmDiscardChanges(){
  return !hasUnsavedChanges() || confirm("The estimate in the builder has unsaved changes. Discard them?");
}

function isBuilderAutoNumber(){
  return !BUILDER.id && $("estimateNumber").value.trim()===formatEstimateNumber(SETTINGS.nextEstimateNumber);
}

/* ---------- Categories in the builder ---------- */

function builderCategoryLabel(key){
  const item=BUILDER.items.find(it=>it.category===key && it.categoryName);
  return categoryLabel(key, BUILDER.categoryNames[key] || (item && item.categoryName));
}

// Main categories always, then the custom categories added to this estimate; a change order
// also has the Credit section (work removed, subtracted).
function builderCategories(){
  const list=[
    ...MAIN_CATEGORIES.map(c=>({...c,custom:false})),
    ...BUILDER.customCategories.map(id=>({key:id,label:builderCategoryLabel(id),custom:true}))
  ];
  if(BUILDER.changeOrderOf || BUILDER.items.some(it=>it.category===CREDIT_CATEGORY)){
    list.push({key:CREDIT_CATEGORY,label:categoryLabel(CREDIT_CATEGORY),custom:false,credit:true});
  }
  return list;
}

function ensureCategoryInBuilder(key){
  if(key===CREDIT_CATEGORY) return;
  if(!isMainCategory(key) && !BUILDER.customCategories.includes(key)) BUILDER.customCategories.push(key);
}

function openAddCategoryForm(){
  const available=loadCustomCategories().filter(c=>!BUILDER.customCategories.includes(c.id));
  $("catExisting").innerHTML=`<option value="">— Create a new category —</option>`+
    available.map(c=>`<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
  $("catExistingField").hidden=!available.length;
  $("catName").value="";
  $("catNewField").hidden=false;
  openModal("categoryModal");
  (available.length ? $("catExisting") : $("catName")).focus();
}

function submitAddCategory(){
  let id=$("catExisting").value;
  if(!id){
    const category=createCategory($("catName").value);
    if(!category){ $("catName").focus(); return; }
    id=category.id;
    renderServicesPage();
  }
  ensureCategoryInBuilder(id);
  closeModal("categoryModal");
  renderBuilderItems();
  showToast(`Category "${builderCategoryLabel(id)}" added to this estimate.`);
  const section=document.querySelector(`.category-card[data-category="${CSS.escape(id)}"]`);
  if(section){
    section.scrollIntoView({behavior:"smooth",block:"center"});
    section.querySelector('[data-action="add-service"]').focus({preventScroll:true});
  }
}

function removeCategoryFromEstimate(key){
  const count=BUILDER.items.filter(it=>it.category===key).length;
  if(count && !confirm(`Remove "${builderCategoryLabel(key)}" and its ${count} service line(s) from this estimate? The category stays in your list.`)) return;
  BUILDER.items=BUILDER.items.filter(it=>it.category!==key);
  BUILDER.customCategories=BUILDER.customCategories.filter(id=>id!==key);
  renderBuilderItems();
}

/* ---------- Builder rendering ---------- */

function renderBuilderSections(){
  $("builderSections").innerHTML=builderCategories().map(c=>{
    const key=escapeHtml(c.key);
    return `
    <section class="card category-card ${c.custom?"category-custom":""} ${c.credit?"category-credit":""}" data-category="${key}">
      <div class="category-head">
        <h2>${escapeHtml(c.label.toUpperCase())}${c.custom?` <span class="cat-tag">custom</span>`:""}</h2>
        <div class="category-head-right">
          <div class="category-total" id="catTotal-${key}">$0.00</div>
          ${c.custom?`<button class="btn-link danger-link" data-action="remove-category" data-category="${key}">Remove</button>`:""}
        </div>
      </div>
      ${c.credit?`<p class="small credit-note">Work taken out of the job. These lines are subtracted from the change order total.</p>`:""}
      <div class="line-head" aria-hidden="true"><span>Service</span><span>Quantity</span><span>Price</span><span>Total</span><span></span></div>
      <div class="line-items" id="items-${key}"></div>
      <div class="category-actions">
        <button class="btn btn-light" data-action="add-service" data-category="${key}">+ Add Service</button>
        <button class="btn btn-ghost" data-action="custom-service" data-category="${key}">+ Custom Service</button>
      </div>
    </section>`;
  }).join("")+`
    <div class="add-category">
      <button class="btn btn-light" data-action="add-category">+ Add Category</button>
      <span class="small">For work outside Drywall, Stucco and Painting: Roofing, Flooring, Tile, …</span>
    </div>`;
}

function serviceOptions(item){
  // A credit line can be any service of the job.
  const services=item.category===CREDIT_CATEGORY ? loadServices().filter(s=>s.active) : activeServices(item.category);
  const linked=item.serviceId ? services.find(s=>s.id===item.serviceId) : null;
  // Show the item's own name when it is custom, or its service was renamed/disabled/deleted.
  const ownName=item.name && (!linked || linked.name!==item.name);
  let html=`<option value="">— Select service —</option>`;
  if(ownName) html+=`<option value="current" selected>${escapeHtml(item.name)}${item.serviceId?"":" (custom)"}</option>`;
  html+=services.map(s=>`<option value="svc:${escapeHtml(s.id)}" ${!ownName && linked && linked.id===s.id ? "selected":""}>${escapeHtml(s.name)}</option>`).join("");
  return html;
}

function renderCategoryItems(category){
  const container=$(`items-${category}`);
  if(!container) return;
  const items=BUILDER.items.filter(it=>it.category===category);
  container.innerHTML=items.length ? items.map(it=>`
    <div class="line-item" data-item-id="${escapeHtml(it.id)}">
      <div class="li-service">
        <select data-field="service" aria-label="Service">${serviceOptions(it)}</select>
        ${it.description ? `<div class="li-desc">${escapeHtml(it.description)}</div>` : ""}
      </div>
      <label class="li-field"><span class="li-label">Quantity</span>
        <input data-field="quantity" type="number" min="0" step="any" inputmode="decimal" value="${it.quantity}">
      </label>
      <label class="li-field"><span class="li-label">Price ($)</span>
        <input data-field="price" type="number" min="0" step="0.01" inputmode="decimal" value="${it.price}">
      </label>
      <div class="li-total"><span class="li-label">Total</span><b data-total>$0.00</b></div>
      <div class="li-actions">
        <button class="btn-icon" data-action="edit-item" title="Edit name and description" aria-label="Edit service line">✎</button>
        <button class="btn-icon" data-action="delete-item" title="Delete service" aria-label="Delete service">✕</button>
      </div>
    </div>`).join("")
    : `<div class="line-empty">No services added yet.</div>`;
}

function renderBuilderItems(){
  renderBuilderSections();
  builderCategories().forEach(c=>renderCategoryItems(c.key));
  updateBuilderTotals();
}

function updateBuilderTotals(){
  const d=getEstimateData();
  d.items.forEach(it=>{
    const cell=document.querySelector(`.line-item[data-item-id="${CSS.escape(it.id)}"] [data-total]`);
    if(cell) cell.textContent=money(it.total);
  });
  const categories=builderCategories();
  categories.forEach(c=>{
    const cell=$(`catTotal-${c.key}`);
    if(cell) cell.textContent=money(d.categoryTotals[c.key]);
  });
  $("sumCategories").innerHTML=categories.map(c=>
    `<div class="sum-row sum-cat"><span>${escapeHtml(c.label)}</span><span id="sum-${escapeHtml(c.key)}">${money(d.categoryTotals[c.key])}</span></div>`
  ).join("");
  $("sumSubtotal").textContent=money(d.subtotal);
  $("sumTax").textContent=money(d.taxAmount);
  $("sumTotal").textContent=money(d.grandTotal);
  $("sumTitle").textContent=BUILDER.changeOrderOf ? "Change Order Total" : "Estimate Total";
  renderBuilderContract(d);
}

function updateBuilderMeta(){
  const saved=BUILDER.id ? getEstimate(BUILDER.id) : null;
  const badge=$("builderBadge");
  badge.className="status-badge status-"+(saved ? saved.status : "unsaved");
  badge.textContent=saved ? capitalize(saved.status) : "Not saved";

  const project=BUILDER.crmProjectId ? getProject(BUILDER.crmProjectId) : null;
  const co=!!BUILDER.changeOrderOf;
  let html=co ? changeOrderMetaHtml({...(saved||{}),changeOrderOf:BUILDER.changeOrderOf,changeOrderSeq:BUILDER.changeOrderSeq}) : "";
  if(project){
    const notMain=saved && !co && project.estimateId && !isMainEstimate(project,saved);
    html+=`🔗 Linked to CRM project <b>${escapeHtml(project.clientName || project.address || "")}</b>${project.projectName ? ` · 📁 ${escapeHtml(project.projectName)}` : ""} (${escapeHtml(stageLabel(project.stage))})${notMain ? ` · <span class="small">another estimate of this project (main: ${escapeHtml(project.estimateNumber)})</span>` : ""}
      <button class="btn btn-link" data-action="open-crm">Open CRM Project</button>`;
  }else if(saved && !co){
    html+=`<button class="btn btn-link" data-action="create-crm">+ Create CRM Project</button>`;
  }
  if(saved) html+=estimateSignBadgeHtml(saved);
  if(saved && !co) html+=optionsBarHtml(saved)+changeOrdersBarHtml(saved);
  $("builderMeta").innerHTML=html;
  // The big "+ Add Option" button under Save Estimate (also for an estimate not saved yet).
  // A change order has no options.
  const count=saved ? estimateOptions(saved).length : 1;
  $("btnAddOption").hidden=count>=MAX_OPTIONS || co;
  $("btnSaveEstimate").textContent=co ? "Save Change Order" : "Save Estimate";
  // Make Invoice / View Invoice: one invoice per signed estimate, and one per change order
  // (or the estimate's invoice, when the change order was included in it).
  const invBtn=$("btnInvoice");
  const inv=saved && !saved.legacy ? (co ? changeOrderBilledOn(saved) : invoiceForEstimate(saved.id)) : null;
  invBtn.hidden=!saved || saved.legacy;
  invBtn.textContent=inv ? `🧾 View Invoice ${inv.invoiceNumber}` : co ? "🧾 Make Change Order Invoice" : "🧾 Make Invoice";
  invBtn.title=inv ? `Open invoice ${inv.invoiceNumber} (${invoicePaymentStatus(inv).label})`
    : co ? "Make a separate invoice for this change order" :
    saved && estimateIsAgreed(saved) ? "Make an invoice from this signed estimate" : "Available once the client signs this estimate (or it is marked Accepted)";
  $("btnRemoveOption").hidden=count<2;
  if(count>=2) $("btnRemoveOption").textContent=`🗑 Remove ${saved.optionLabel || "this option"} (${saved.estimateNumber})`;
  $("btnAddOption").textContent=count<2 ? "+ Add Option B (give the client a choice)" : `+ Add Option ${"ABCDE"[count]}`;
}

/* ---------- Builder events ---------- */

function findItem(id){ return BUILDER.items.find(it=>it.id===id); }

function addLineItem(category, data={}){
  const item={id:uid("li"),category,serviceId:null,name:"",description:"",quantity:1,price:0,...data};
  BUILDER.items.push(item);
  renderCategoryItems(category);
  updateBuilderTotals();
  return item;
}

function handleBuilderClick(event){
  const btn=event.target.closest("[data-action]");
  if(!btn) return;
  const action=btn.dataset.action;
  if(action==="add-service"){
    const item=addLineItem(btn.dataset.category);
    document.querySelector(`.line-item[data-item-id="${CSS.escape(item.id)}"] select`)?.focus();
  }else if(action==="custom-service"){
    openCustomServiceForm(btn.dataset.category);
  }else if(action==="add-category"){
    openAddCategoryForm();
  }else if(action==="remove-category"){
    removeCategoryFromEstimate(btn.dataset.category);
  }else if(action==="edit-item"){
    openLineEdit(btn.closest(".line-item").dataset.itemId);
  }else if(action==="delete-item"){
    const id=btn.closest(".line-item").dataset.itemId;
    const item=findItem(id);
    if(!item) return;
    BUILDER.items=BUILDER.items.filter(it=>it.id!==id);
    renderCategoryItems(item.category);
    updateBuilderTotals();
  }
}

function handleBuilderInput(event){
  const el=event.target;
  const row=el.closest(".line-item");
  if(!row) return;
  const item=findItem(row.dataset.itemId);
  if(!item) return;
  const field=el.dataset.field;

  if(field==="quantity" || field==="price"){
    item[field]=amount(el.value);
    updateBuilderTotals();
  }else if(field==="service" && event.type==="change"){
    if(el.value==="current") return;
    if(el.value===""){
      Object.assign(item,{serviceId:null,name:"",description:""});
    }else{
      const service=getService(el.value.slice(4));
      if(!service) return;
      // Loads name + default price. Changing the price later only affects this estimate.
      Object.assign(item,{serviceId:service.id,name:service.name,description:service.description,price:service.defaultPrice});
    }
    renderCategoryItems(item.category);
    updateBuilderTotals();
  }
}

/* ---------- Edit a line (pencil): name and description ---------- */

let EDITING_LINE_ID = null;

function openLineEdit(id){
  const item=findItem(id);
  if(!item) return;
  EDITING_LINE_ID=id;
  const service=item.serviceId ? getService(item.serviceId) : null;
  $("leName").value=item.name || (service ? service.name : "");
  $("leDescription").value=item.description || "";
  $("leSave").checked=false;
  $("leSaveLabel").textContent=service ? `Also update "${service.name}" in my Services list` : "Also save to my Services list";
  $("leSaveNote").textContent=service
    ? "Future estimates will use this name and description. Lines already in other estimates stay as they are."
    : `Saves it as a new ${categoryLabel(item.category)} service at ${money(item.price)}.`;
  openModal("lineEditModal");
  $("leDescription").focus();
}

function submitLineEdit(){
  const item=findItem(EDITING_LINE_ID);
  if(!item){ closeModal("lineEditModal"); return; }
  const name=$("leName").value.trim(), description=$("leDescription").value.replace(/\s+$/,"");
  if(!name){ alert("Please enter a service name."); $("leName").focus(); return; }
  let note="Line updated for this estimate.";
  if($("leSave").checked && (item.serviceId || item.category!==CREDIT_CATEGORY)){
    const service=item.serviceId ? getService(item.serviceId) : null;
    if(service){
      if(!updateServiceText(service.id,{name,description})) return;
      note=`Line and "${name}" in the Services list updated.`;
    }else{
      const created=createService({category:item.category,name,defaultPrice:item.price,description});
      if(!created) return;
      item.serviceId=created.id;
      note=`Line updated and "${name}" saved to the Services list.`;
    }
    renderServicesPage();
  }
  Object.assign(item,{name,description});
  closeModal("lineEditModal");
  renderBuilderItems();
  showToast(note);
}

/* ---------- Custom service ---------- */

function openCustomServiceForm(category){
  CUSTOM_SERVICE_CATEGORY=category;
  $("csName").value="";
  $("csPrice").value="";
  $("csDescription").value="";
  // Main + all saved custom categories; a category deleted meanwhile stays selectable here.
  const options=allCategories();
  if(!options.some(c=>c.key===category)) options.push({key:category,label:builderCategoryLabel(category)});
  $("csCategory").innerHTML=categoryOptionsHtml(category,options);
  $("csSave").checked=false;
  openModal("customServiceModal");
  $("csName").focus();
}

function submitCustomService(){
  const name=$("csName").value.trim();
  const category=$("csCategory").value;
  const defaultPrice=amount($("csPrice").value);
  const description=$("csDescription").value.trim();
  if(!name){ alert("Please enter a service name."); $("csName").focus(); return; }

  let serviceId=null;
  if($("csSave").checked && category!==CREDIT_CATEGORY){
    const service=createService({category,name,defaultPrice,description});
    if(!service) return;
    serviceId=service.id;
    renderServicesPage();
  }
  closeModal("customServiceModal");
  const newSection=!isMainCategory(category) && !BUILDER.customCategories.includes(category);
  ensureCategoryInBuilder(category);
  if(newSection) renderBuilderItems();
  addLineItem(category,{serviceId,name,description,price:defaultPrice});
  // Other rows' dropdowns in this category should list a newly saved service.
  if(serviceId) renderBuilderItems();
  showToast(serviceId ? `"${name}" added and saved to the service list.` : `"${name}" added to this estimate.`);
}

/* ---------- New / reset / open ---------- */

function newEstimate(prefill={}){
  BUILDER={id:null,crmProjectId:prefill.crmProjectId||null,status:null,taxMode:null,items:[],customCategories:[],categoryNames:{},
    changeOrderOf:prefill.changeOrderOf||"",changeOrderSeq:prefill.changeOrderSeq||0};
  $("clientName").value=prefill.clientName||"";
  $("clientEmail").value=prefill.clientEmail||"";
  $("clientPhone").value=prefill.clientPhone||"";
  $("clientMessage").value=prefill.clientMessage||"";
  BUILDER_ADDRESS.setData(prefill.addressFields || {address:prefill.address||""});
  $("estimateNumber").value=prefill.estimateNumber || nextAvailableEstimateNumber();
  $("estimateDate").value=localISODate();
  $("estTaxRate").value=prefill.taxRate ?? SETTINGS.salesTax;
  renderBuilderItems();
  markClean();
}

// Reset = clear the Estimate Builder form and start a new estimate. Saved estimates, CRM projects
// and clients are not deleted. Always asks first; a second click while it runs does nothing.
let RESET_RUNNING = false;

async function resetBuilder(){
  if(RESET_RUNNING) return;
  RESET_RUNNING=true;
  const btn=$("btnReset");
  try{
    const ok=await confirmAction({
      title:"Are you sure you want to reset?",
      message:"Are you sure you want to delete/reset this data? This action may not be reversible.",
      details:"Reset clears the estimate form (client, address, services, totals) and starts a new estimate."
        +(hasUnsavedChanges() ? " Changes not saved yet will be lost." : "")
        +" Saved estimates, CRM projects and clients are not deleted.",
      confirmLabel:"Yes, Reset"
    });
    if(!ok) return;
    btn.disabled=true;
    btn.textContent="Resetting…";
    try{
      newEstimate();
      showToast("Reset done: a new estimate is started. Saved estimates are kept.");
    }catch(e){
      alert("The reset did not work: "+(e && e.message ? e.message : "unknown error")+". Nothing was deleted.");
    }
  }finally{
    btn.disabled=false;
    btn.textContent="Reset";
    RESET_RUNNING=false;
  }
}

function loadEstimateIntoBuilder(est){
  BUILDER={
    id:est.id,
    crmProjectId:est.crmProjectId,
    status:est.status,
    taxMode:est.taxMode,
    items:clone(est.items),
    customCategories:[],
    categoryNames:{},
    optionGroup:est.optionGroup || "",
    optionLabel:est.optionLabel || "",
    changeOrderOf:est.changeOrderOf || "",
    changeOrderSeq:est.changeOrderSeq || 0
  };
  // Custom categories of this estimate: the saved list first, then any used by its lines.
  est.customCategories.forEach(c=>{ ensureCategoryInBuilder(c.id); BUILDER.categoryNames[c.id]=c.name; });
  est.items.forEach(it=>{
    ensureCategoryInBuilder(it.category);
    if(it.categoryName && !BUILDER.categoryNames[it.category]) BUILDER.categoryNames[it.category]=it.categoryName;
  });
  $("clientName").value=est.clientName;
  $("clientEmail").value=est.clientEmail;
  $("clientPhone").value=est.clientPhone;
  $("clientMessage").value=est.clientMessage;
  BUILDER_ADDRESS.setData(est);
  $("estimateNumber").value=est.estimateNumber;
  $("estimateDate").value=est.date;
  $("estTaxRate").value=est.taxRate;
  renderBuilderItems();
  markClean();
}

function openEstimate(id){
  const est=getEstimate(id);
  if(!est) return false;
  if(BUILDER.id!==id && !confirmDiscardChanges()) return false;
  if(BUILDER.id===id && hasUnsavedChanges() && !confirm("Reload the saved version of this estimate? Unsaved changes will be lost.")) return false;
  loadEstimateIntoBuilder(est);
  showPage("builder");
  if(est.legacy) alert("This estimate was created with the old calculator. Its services need to be re-entered before saving.");
  return true;
}

/* ---------- Saved estimates storage ---------- */

function normalizeEstimate(e){
  const legacy=!Array.isArray(e.items);
  const items=(legacy ? [] : e.items)
    .filter(it=>it && it.category)
    .map(it=>({
      id:String(it.id || uid("li")),
      category:String(it.category),
      categoryName:String(it.categoryName ?? ""),
      serviceId:it.serviceId || null,
      name:String(it.name ?? ""),
      description:String(it.description ?? ""),
      quantity:amount(it.quantity),
      price:amount(it.price),
      total:round2(it.category===CREDIT_CATEGORY ? -amount(Math.abs(num(it.total))) : amount(it.total))
    }));
  return {
    id:String(e.id),
    estimateNumber:String(e.estimateNumber ?? ""),
    date:String(e.date ?? ""),
    clientName:String(e.clientName ?? ""),
    clientEmail:String(e.clientEmail ?? ""),
    clientPhone:String(e.clientPhone ?? ""),
    clientMessage:String(e.clientMessage ?? ""),
    address:String(e.address ?? ""),
    ...normalizeAddressFields(e),
    items,
    drywallTotal:round2(amount(e.drywallTotal)),
    stuccoTotal:round2(amount(e.stuccoTotal)),
    paintingTotal:round2(amount(e.paintingTotal)),
    otherTotal:round2(amount(e.otherTotal)),
    customCategories:(Array.isArray(e.customCategories) ? e.customCategories : [])
      .filter(c=>c && c.id && !isMainCategory(c.id) && c.id!==CREDIT_CATEGORY)
      .map(c=>({id:String(c.id),name:String(c.name ?? "")})),
    categoryTotals:(e.categoryTotals && typeof e.categoryTotals==="object") ? e.categoryTotals : {},
    // A change order that removes work has negative totals.
    subtotal:round2(signedAmount(e.subtotal)),
    markup:amount(e.markup),
    markupAmount:round2(amount(e.markupAmount)),
    taxRate:amount(e.taxRate),
    taxMode:e.taxMode==="subtotal" ? "subtotal" : "all",
    taxAmount:round2(signedAmount(e.taxAmount)),
    customerTotal:round2(signedAmount(e.customerTotal ?? e.customer)),
    status:ESTIMATE_STATUSES.includes(e.status) ? e.status : "draft",
    // When and how it was first sent (markEstimateSent); only on estimates that were sent.
    ...(e.sentAt ? {sentAt:String(e.sentAt), sentVia:String(e.sentVia ?? "")} : {}),
    crmProjectId:e.crmProjectId || null,
    signatures:normalizeSignatures(e.signatures),
    // Options: estimates offered together as choices (Option A, B, C) share an optionGroup.
    optionGroup:String(e.optionGroup ?? ""),
    optionLabel:String(e.optionLabel ?? ""),
    // Change orders: the original estimate's id and the change order's number (1, 2, 3…).
    changeOrderOf:String(e.changeOrderOf ?? ""),
    changeOrderSeq:e.changeOrderOf ? Math.max(1,parseInt(e.changeOrderSeq,10) || 1) : 0,
    createdAt:e.createdAt || nowISO(),
    updatedAt:e.updatedAt || e.createdAt || nowISO(),
    legacy
  };
}

function loadEstimates(){
  const list=readStore(STORAGE_KEYS.estimates,[]);
  return Array.isArray(list) ? list.filter(e=>e && e.id).map(normalizeEstimate) : [];
}

function saveEstimates(list){
  const before=readStore(STORAGE_KEYS.estimates,[]);
  const ok=writeStore(STORAGE_KEYS.estimates,list.map(({legacy,...e})=>e));
  if(ok) recordListChanges("estimates",before,list); // the lead's activity history (js/activity.js)
  return ok;
}

function getEstimate(id){
  return id ? loadEstimates().find(e=>e.id===id) || null : null;
}

function updateEstimate(id, changes){
  const list=loadEstimates();
  const est=list.find(e=>e.id===id);
  if(!est) return null;
  Object.assign(est,changes);
  return saveEstimates(list) ? est : null;
}

function buildEstimateRecord(d, existing){
  const now=nowISO();
  return {
    id:existing ? existing.id : uid("est"),
    estimateNumber:d.estimateNumber,
    date:d.date,
    clientName:d.clientName,
    clientEmail:d.clientEmail,
    clientPhone:d.clientPhone,
    clientMessage:d.clientMessage,
    ...d.addressData,
    address:d.address,
    items:d.items.map(({id,category,serviceId,name,description,quantity,price,total})=>
      ({id,category,categoryName:builderCategoryLabel(category),serviceId,name,description,quantity,price,total})),
    drywallTotal:d.categoryTotals.drywall,
    stuccoTotal:d.categoryTotals.stucco,
    paintingTotal:d.categoryTotals.painting,
    // Sum of all custom categories; per-category amounts are in categoryTotals.
    otherTotal:round2(Object.keys(d.categoryTotals).filter(k=>!isMainCategory(k) && k!==CREDIT_CATEGORY).reduce((s,k)=>s+d.categoryTotals[k],0)),
    customCategories:d.customCategories,
    categoryTotals:d.categoryTotals,
    subtotal:d.subtotal,
    markup:d.markup,
    markupAmount:d.markupAmount,
    taxRate:d.taxRate,
    taxMode:d.taxMode,
    taxAmount:d.taxAmount,
    customerTotal:d.grandTotal,
    status:existing ? existing.status : "draft",
    crmProjectId:BUILDER.crmProjectId || (existing && existing.crmProjectId) || null,
    signatures:existing ? existing.signatures : [],
    optionGroup:d.changeOrderOf ? "" : d.optionGroup || "",
    optionLabel:d.changeOrderOf ? "" : d.optionLabel || "",
    changeOrderOf:d.changeOrderOf || "",
    changeOrderSeq:d.changeOrderOf ? d.changeOrderSeq : 0,
    createdAt:existing ? existing.createdAt : now,
    updatedAt:now
  };
}

function saveEstimate(){
  if(!$("estimateNumber").value.trim()) $("estimateNumber").value=nextAvailableEstimateNumber();
  const d=getEstimateData();

  if(!d.clientName && !d.address){
    alert("Please enter at least a Client Name or a Project Address before saving.");
    $("clientName").focus();
    return false;
  }
  if(d.items.some(it=>!it.name)){
    alert("Please choose a service for every line, or delete the empty lines.");
    return false;
  }

  const list=loadEstimates();
  const index=BUILDER.id ? list.findIndex(e=>e.id===BUILDER.id) : -1;
  const existing=index>=0 ? list[index] : null;

  // Estimate numbers are never duplicated.
  if(list.some(e=>e.estimateNumber===d.estimateNumber && e.id!==(existing && existing.id))){
    const parent=BUILDER.changeOrderOf ? getEstimate(BUILDER.changeOrderOf) : null;
    if(parent){
      // Another change order took this number meanwhile: this one takes the next.
      BUILDER.changeOrderSeq=nextChangeOrderSeq(parent);
      $("estimateNumber").value=changeOrderNumber(parent,BUILDER.changeOrderSeq);
      return saveEstimate();
    }
    const next=nextAvailableEstimateNumber();
    if(!confirm(`Estimate # ${d.estimateNumber} is already used by another saved estimate.\nUse ${next} instead?`)) return false;
    $("estimateNumber").value=next;
    return saveEstimate();
  }

  const record=buildEstimateRecord(d,existing);
  // A link to a CRM project that no longer exists is dropped.
  if(record.crmProjectId && !getProject(record.crmProjectId)) record.crmProjectId=null;

  if(existing) list[index]=record; else list.push(record);
  if(!saveEstimates(list)) return false;

  BUILDER.id=record.id;
  BUILDER.status=record.status;
  BUILDER.taxMode=record.taxMode;
  BUILDER.crmProjectId=record.crmProjectId;
  issueEstimateNumber(record.estimateNumber);
  const project=record.crmProjectId ? getProject(record.crmProjectId) : null;
  // Options share one CRM project; it stays on the option it shows until the client chooses one.
  const onSibling=project && project.estimateId && project.estimateId!==record.id && record.optionGroup &&
    (getEstimate(project.estimateId)||{}).optionGroup===record.optionGroup;
  if(record.changeOrderOf){
    // The project stays on the original estimate; its total follows the accepted change orders.
    if(record.crmProjectId) refreshProjectContract(record.crmProjectId);
  }else if(record.crmProjectId && !onSibling && estimateBecomesMain(project,record)){
    const link=linkProjectToEstimate(record.crmProjectId,record);
    if(link && link.addressBlocked) setTimeout(()=>showToast("The CRM project keeps its verified address. Verify this address to update both."),2700);
  }
  // Another estimate of a project that has a main estimate already: kept next to it (js/projects.js).
  const extra=!!(project && !record.changeOrderOf && !onSibling && !estimateBecomesMain(getProject(project.id),record));

  markClean();
  renderSavedEstimates();
  renderCrmBoard();
  const what=record.changeOrderOf ? changeOrderLabel(record) : "Estimate";
  showToast((existing ? `${what} ${record.estimateNumber} updated.` : `${what} ${record.estimateNumber} saved.`)
    +(extra && !existing ? ` Added to project "${projectTitle(project)}" (main estimate ${project.estimateNumber} unchanged).` : ""));
  return true;
}

/* ---------- Saved estimates actions ---------- */

/* ---------- Options: several estimates offered to one client as choices ---------- */

const MAX_OPTIONS = 26; // Option A … Option Z

// The saved estimates of one offer (Option A, B, C…), in order.
function estimateOptions(est){
  if(!est || !est.optionGroup) return est ? [est] : [];
  return loadEstimates().filter(e=>e.optionGroup===est.optionGroup)
    .sort((a,b)=>a.optionLabel.localeCompare(b.optionLabel) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

// Data for the PDF / email of a saved estimate (totals from the same engine as the builder).
function estimateDataFromRecord(est){
  return {...est, ...computeEstimateTotals({items:est.items,taxRate:est.taxRate})};
}

function optionsBarHtml(est){
  const options=estimateOptions(est);
  if(options.length<2){
    return `<div class="opt-bar"><button class="btn btn-link" data-action="add-option" title="Make a second version of this estimate (other services or prices) and send both as choices">+ Add Option B (give the client a choice)</button></div>`;
  }
  const pills=options.map(o=>`<button type="button" class="opt-pill${o.id===est.id?" on":""}" data-action="open-option" data-id="${escapeHtml(o.id)}">${escapeHtml(o.optionLabel||"Option")} · ${escapeHtml(o.estimateNumber)} · ${money(o.customerTotal)}</button>`).join("");
  return `<div class="opt-bar"><span class="small">Options sent together:</span> ${pills}
    ${options.length<MAX_OPTIONS?`<button class="btn btn-link" data-action="add-option">+ Add option</button>`:""}
    <button class="btn btn-link opt-remove" data-action="remove-option" title="Delete this option; the other options stay">🗑 Remove ${escapeHtml(est.optionLabel || "this option")}</button></div>`;
}

// Makes another option of the estimate in the builder (saved first) and opens it.
function addEstimateOption(){
  if(BUILDER.changeOrderOf){ alert("A change order has no options. Make another change order instead."); return; }
  if(!BUILDER.id || hasUnsavedChanges()){
    if(!confirm("The estimate is saved first, then a copy is made as the next option. Save now?")) return;
    if(!saveEstimate()) return;
  }
  const est=getEstimate(BUILDER.id);
  if(!est) return;
  const group=est.optionGroup || uid("opt");
  if(!est.optionGroup) updateEstimate(est.id,{optionGroup:group,optionLabel:"Option A",updatedAt:nowISO()});
  const options=estimateOptions({...est,optionGroup:group});
  if(options.length>=MAX_OPTIONS){ alert(`An offer can have at most ${MAX_OPTIONS} options.`); return; }
  const used=new Set(options.map(o=>o.optionLabel));
  const label=[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map(l=>"Option "+l).find(l=>!used.has(l));
  const now=nowISO();
  const copy={
    ...clone(getEstimate(est.id)),
    id:uid("est"),
    estimateNumber:takeEstimateNumber(),
    status:"draft",
    signatures:[],
    optionGroup:group,
    optionLabel:label,
    items:est.items.map(it=>({...it,id:uid("li")})),
    createdAt:now,
    updatedAt:now
  };
  const list=loadEstimates();
  list.push(copy);
  if(!saveEstimates(list)) return;
  loadEstimateIntoBuilder(copy);
  updateBuilderMeta();
  renderSavedEstimates();
  showToast(`${label} made as ${copy.estimateNumber}: change its services or prices, then Save.`);
}

function duplicateEstimate(id){
  const original=getEstimate(id);
  if(!original) return;
  const builderWasClean=!hasUnsavedChanges();
  const builderWasAuto=isBuilderAutoNumber();

  // A copy of a change order is the next change order of the same estimate.
  const parent=changeOrderParent(original);
  const seq=parent ? nextChangeOrderSeq(parent) : 0;
  const number=parent ? changeOrderNumber(parent,seq) : takeEstimateNumber();
  const now=nowISO();
  const copy={
    ...clone(original),
    id:uid("est"),
    estimateNumber:number,
    status:"draft",
    crmProjectId:parent ? original.crmProjectId : null,
    signatures:[],
    optionGroup:"",
    optionLabel:"",
    changeOrderOf:parent ? parent.id : "",
    changeOrderSeq:seq,
    items:original.items.filter(it=>parent || it.category!==CREDIT_CATEGORY).map(it=>({...it,id:uid("li")})),
    createdAt:now,
    updatedAt:now
  };
  const list=loadEstimates();
  list.push(copy);
  if(!saveEstimates(list)) return;

  // An unsaved new estimate in the builder must not keep the number just taken.
  if(builderWasAuto){
    $("estimateNumber").value=nextAvailableEstimateNumber();
    if(builderWasClean) markClean();
  }
  renderSavedEstimates();
  showToast(parent ? `Duplicated as ${changeOrderLabel(copy)} (${number}, draft).` : `Duplicated as ${number} (draft).`);
}

function deleteEstimate(id){
  const est=getEstimate(id);
  if(!est) return;
  if(typeof cloudDeleteRefused==="function" && cloudDeleteRefused()) return;
  const others=estimateOptions(est).filter(o=>o.id!==id);
  const ownCos=loadEstimates().filter(e=>e.changeOrderOf===id);
  const question=isChangeOrder(est)
    ? `Delete ${changeOrderLabel(est)} (${est.estimateNumber})? This cannot be undone.`
    : ownCos.length && !others.length
    ? `Delete estimate ${est.estimateNumber} for ${est.clientName || est.address || "this client"}? Its ${ownCos.length} change order${ownCos.length===1?" is":"s are"} kept as separate estimates. This cannot be undone.`
    : others.length
    ? `Delete ${est.optionLabel || "this option"} (estimate ${est.estimateNumber})? The other ${others.length===1?"option stays":`${others.length} options stay`}. This cannot be undone.`
    : `Delete estimate ${est.estimateNumber} for ${est.clientName || est.address || "this client"}? This cannot be undone.`;
  if(!confirm(question)) return;
  // Change orders of a deleted option move to a remaining option; otherwise they stand alone.
  const rest=loadEstimates().filter(e=>e.id!==id);
  rest.forEach(e=>{ if(e.changeOrderOf===id) Object.assign(e,others.length ? {changeOrderOf:others[0].id} : {changeOrderOf:"",changeOrderSeq:0},{updatedAt:nowISO()}); });
  if(!saveEstimates(rest)) return;
  if(isChangeOrder(est)){
    if(est.crmProjectId) refreshProjectContract(est.crmProjectId);
  }else if(others.length){
    // The CRM project moves to a remaining option; a single remaining one is a normal estimate again.
    if(others.length===1) updateEstimate(others[0].id,{optionGroup:"",optionLabel:"",updatedAt:nowISO()});
    const project=loadProjects().find(p=>p.estimateId===id);
    if(project) linkProjectToEstimate(project.id,getEstimate(others[0].id));
  }else{
    unlinkEstimateFromProjects(id);
  }
  if(BUILDER.id===id && others.length){
    loadEstimateIntoBuilder(getEstimate(others[0].id));
  }else if(BUILDER.id===id){
    // The builder keeps its content as a new, unsaved estimate.
    BUILDER.id=null;
    BUILDER.status=null;
    CLEAN_SNAPSHOT="";
    updateBuilderMeta();
  }
  renderSavedEstimates();
  renderCrmBoard();
  showToast(isChangeOrder(est) ? `${changeOrderLabel(est)} (${est.estimateNumber}) deleted.`
    : others.length ? `${est.optionLabel || "Option"} (${est.estimateNumber}) deleted.` : `Estimate ${est.estimateNumber} deleted.`);
}

function setEstimateStatus(id, status){
  if(!ESTIMATE_STATUSES.includes(status)) return;
  const est=updateEstimate(id,{status,updatedAt:nowISO()});
  if(!est) return;
  refreshAfterEstimateStatus(est);
}

// After a saved status change: the builder, the Saved Estimates list (its dropdown reads the
// saved record) and the CRM project show the new status at once, without a reload.
function refreshAfterEstimateStatus(est){
  if(BUILDER.id===est.id) BUILDER.status=est.status;
  if(isChangeOrder(est)){ if(est.crmProjectId) refreshProjectContract(est.crmProjectId); }
  else syncProjectFromEstimateStatus(est);
  updateBuilderMeta();
  renderSavedEstimates();
  renderCrmBoard();
}

/* ---------- "Sent" after a successful send ---------- */

// Called once a send succeeded: the email went out from the CRM, it was handed to Gmail, or a
// signing link was created. Only a Draft becomes Sent: Sent, Accepted (signed), Rejected
// (declined) and Completed are never changed. Calling it again changes nothing and logs nothing.
// The lead's history gets "<estimate> sent to the client · Sent via <how>" (activity.js).
function markEstimateSent(estimateId, via="email"){
  const est=getEstimate(estimateId);
  if(!est || est.status!=="draft") return false;
  const now=nowISO();
  const saved=updateEstimate(est.id,{status:"sent",sentAt:now,sentVia:String(via || "email"),updatedAt:now});
  if(!saved) return false;
  refreshAfterEstimateStatus(saved);
  return true;
}

// One-time repair: estimates still Draft although they were sent (a signing link was created
// for them, or the history records an email with them) become Sent. Runs once per browser and
// data copy, when the data is complete: at start without the cloud, after the first sync with it.
const SENT_BACKFILL_KEY = storageKey("evercraftEstimateSentBackfill1");

function estimateSendEvidence(est, emails){
  const sig=(est.signatures || []).filter(s=>s.type==="estimate").sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)))[0];
  if(sig) return {via:"signature request", at:sig.createdAt};
  if(est.estimateNumber){
    const num=est.estimateNumber.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const re=new RegExp(`(^|[^\\w-])${num}(?![\\w-])`);
    const mail=emails.find(a=>re.test(a.title) || re.test(a.details));
    if(mail) return {via:"email", at:mail.at};
  }
  return null;
}

function backfillSentEstimates(){
  if(readStore(SENT_BACKFILL_KEY,false)) return 0;
  const emails=(typeof loadActivity==="function" ? loadActivity() : []).filter(a=>a.kind==="email")
    .sort((a,b)=>a.at.localeCompare(b.at));
  const list=loadEstimates(), now=nowISO(), changed=[];
  for(const e of list){
    if(e.status!=="draft") continue;
    const ev=estimateSendEvidence(e,emails);
    if(!ev) continue;
    Object.assign(e,{status:"sent", sentAt:ev.at || now, sentVia:ev.via, updatedAt:now});
    changed.push(e);
  }
  if(changed.length && !saveEstimates(list)) return 0;
  writeStore(SENT_BACKFILL_KEY,true);
  changed.forEach(e=>{ if(!isChangeOrder(e)) syncProjectFromEstimateStatus(e); });
  return changed.length;
}

function printSavedEstimate(id){
  if(openEstimate(id)) printEstimate();
}

function estimatePdfName(d){
  if(d.changeOrderOf) return `${companyName()} Change Order ${d.estimateNumber}.pdf`.trim();
  if(d.optionLabel) return `${companyName()} Estimate ${d.estimateNumber} ${d.optionLabel}.pdf`.trim();
  return `${companyName()} Estimate ${d.estimateNumber}.pdf`.trim();
}

function downloadEstimatePdf(){
  const d=getEstimateData();
  issueEstimateNumber(d.estimateNumber);
  return downloadPdf(()=>renderPrintView(d),estimatePdfName(d));
}

function pdfSavedEstimate(id){
  if(openEstimate(id)) downloadEstimatePdf();
}

function emailSavedEstimate(id){
  if(openEstimate(id)) emailEstimate();
}

/* ---------- Saved estimates page ---------- */

function renderSavedEstimates(){
  refreshSignatures();
  const all=loadEstimates();
  const query=$("estimateSearch").value.trim().toLowerCase();
  const status=$("estimateStatusFilter").value;
  const projects=loadProjects();
  const addressFilter=$("estimateAddressFilter").value;
  $("estimateAddressFilter").innerHTML=addressFilterOptions(all,addressFilter);

  const list=all
    .filter(e=>status==="all" || e.status===status)
    .filter(e=>matchesAddressFilter(e,addressFilter))
    .filter(e=>!query || [e.clientName,e.address,e.estimateNumber,e.clientEmail,e.clientPhone].some(v=>v.toLowerCase().includes(query)))
    .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));

  $("estimatesBody").innerHTML=list.map(e=>{
    const proj=e.crmProjectId ? projects.find(p=>p.id===e.crmProjectId) : null;
    const hasProject=!!proj;
    return `
    <tr data-id="${escapeHtml(e.id)}" class="${e.id===BUILDER.id?"row-current":""}">
      <td data-label="Estimate #" class="nowrap"><b>${escapeHtml(e.estimateNumber)}</b>${e.optionLabel?`<div><span class="opt-badge">${escapeHtml(e.optionLabel)}</span></div>`:""}${e.changeOrderOf?`<div><span class="co-badge">🔁 ${escapeHtml(changeOrderLabel(e))}</span></div>`:""}${e.legacy?`<div class="small">old calculator</div>`:""}</td>
      <td data-label="Client">${escapeHtml(e.clientName||"—")}<div class="small">${escapeHtml([e.clientEmail,e.clientPhone].filter(Boolean).join(" · "))}</div>${proj && proj.projectName ? `<div class="small">📁 ${escapeHtml(proj.projectName)}</div>` : ""}</td>
      <td data-label="Address">${escapeHtml(e.address||"—")}<div>${addressBadgeHtml(e)}</div></td>
      <td data-label="Date" class="nowrap">${escapeHtml(formatDate(e.date))}</td>
      <td data-label="Status">
        <select data-action="status" aria-label="Status" class="status-select status-${e.status}">
          ${ESTIMATE_STATUSES.map(s=>`<option value="${s}" ${s===e.status?"selected":""}>${capitalize(s)}</option>`).join("")}
        </select>
        ${estimateSignBadgeHtml(e)}
      </td>
      <td data-label="Total" class="nowrap"><b>${money(e.customerTotal)}</b></td>
      <td data-label="Updated" class="small nowrap">${escapeHtml(formatDateTime(e.updatedAt))}</td>
      <td data-label="Actions">
        <div class="row-actions">
          <button class="btn btn-primary btn-sm" data-action="open">Open / Edit</button>
          <button class="btn btn-light btn-sm" data-action="duplicate">Duplicate</button>
          <button class="btn btn-light btn-sm" data-action="print">Print</button>
          <button class="btn btn-light btn-sm" data-action="pdf">PDF</button>
          <button class="btn btn-light btn-sm" data-action="email">Email</button>
          <button class="btn btn-light btn-sm" data-action="crm">${hasProject?"Open CRM Project":"Create CRM Project"}</button>
          <button class="btn btn-light btn-sm" data-action="invoice">${(e.changeOrderOf ? changeOrderBilledOn(e) : invoiceForEstimate(e.id))?"View Invoice":"Make Invoice"}</button>
          ${!e.changeOrderOf && !e.legacy && ["accepted","completed"].includes(e.status) ? `<button class="btn btn-light btn-sm" data-action="change-order">+ Change Order</button>` : ""}
          <button class="btn btn-danger btn-sm" data-action="delete">Delete</button>
        </div>
      </td>
    </tr>`;
  }).join("");

  const empty=$("estimatesEmpty");
  empty.hidden=list.length>0;
  empty.textContent=all.length ? "No estimates match your search." : "No saved estimates yet. Build an estimate and press Save Estimate.";
}

function handleEstimatesAction(event){
  const el=event.target.closest("[data-action]");
  const id=el?.closest("tr")?.dataset.id;
  if(!id) return;
  const action=el.dataset.action;
  if(action==="status"){
    if(event.type==="change") setEstimateStatus(id,el.value);
    return;
  }
  if(event.type!=="click") return;
  ({
    open:()=>openEstimate(id),
    duplicate:()=>duplicateEstimate(id),
    print:()=>printSavedEstimate(id),
    pdf:()=>pdfSavedEstimate(id),
    email:()=>emailSavedEstimate(id),
    crm:()=>createOrOpenCrmFromEstimate(id),
    invoice:()=>createOrOpenInvoiceForEstimate(id),
    "change-order":()=>createChangeOrder(id),
    delete:()=>deleteEstimate(id)
  })[action]?.();
}

/* ---------- Print / PDF ---------- */

// Categories of an estimate in display order: main ones, then its custom categories.
function estimateCategories(d){
  const list=MAIN_CATEGORIES.map(c=>({key:c.key,label:c.label}));
  const add=(key,label)=>{ if(!list.some(c=>c.key===key)) list.push({key,label}); };
  (d.customCategories||[]).forEach(c=>add(c.id,c.name));
  d.items.filter(it=>it.category!==CREDIT_CATEGORY).forEach(it=>add(it.category,categoryLabel(it.category,it.categoryName)));
  if(d.items.some(it=>it.category===CREDIT_CATEGORY)) add(CREDIT_CATEGORY,categoryLabel(CREDIT_CATEGORY));
  return list;
}

function renderPrintView(d){
  const companyLine=companyContactParts().map(escapeHtml).join(" · ");
  const clientItems=clientPricedLines(d.items,d.grandTotal); // tax built into the prices
  const sections=estimateCategories(d).map(c=>{
    const lines=clientItems.filter(it=>it.category===c.key);
    if(!lines.length) return "";
    return `
      <section class="pv-section">
        <h3>${escapeHtml(c.label.toUpperCase())}</h3>
        <table class="pv-table">
          <thead><tr><th>Service</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Total</th></tr></thead>
          <tbody>${lines.map(it=>`
            <tr>
              <td>${escapeHtml(it.name||"Service")}${it.description?`<div class="pv-desc">${escapeHtml(it.description)}</div>`:""}</td>
              <td class="num">${formatQty(it.quantity)}</td>
              <td class="num">${clientUnitPrice(it)}</td>
              <td class="num">${money(it.total)}</td>
            </tr>`).join("")}
          </tbody>
          <tfoot><tr><td colspan="3">${escapeHtml(c.label)} total</td><td class="num">${money(lines.reduce((t,it)=>t+it.total,0))}</td></tr></tfoot>
        </table>
      </section>`;
  }).join("");

  const co=!!d.changeOrderOf;
  const parent=co ? changeOrderParent(d) : null;
  $("printView").innerHTML=`
    <div class="pv">
      <header class="pv-header">
        ${docBrandHtml(companyLine)}
        <div class="pv-title">
          <div class="pv-doc">${co?"CHANGE ORDER":"ESTIMATE"}</div>
          <table class="pv-meta">
            ${d.optionLabel && !co?`<tr><td>Option</td><td><b>${escapeHtml(d.optionLabel)}</b></td></tr>`:""}
            <tr><td>${co?"Change Order #":"Estimate #"}</td><td>${escapeHtml(d.estimateNumber)}</td></tr>
            ${parent?`<tr><td>Original Estimate #</td><td>${escapeHtml(parent.estimateNumber)}</td></tr>`:""}
            <tr><td>Date</td><td>${escapeHtml(formatDate(d.date))}</td></tr>
          </table>
        </div>
      </header>
      <div class="pv-parties">
        <div><h4>Client</h4>
          <div><b>${escapeHtml(d.clientName||"—")}</b></div>
          ${d.clientEmail?`<div>${escapeHtml(d.clientEmail)}</div>`:""}
          ${d.clientPhone?`<div>${escapeHtml(d.clientPhone)}</div>`:""}
        </div>
        <div><h4>Project Address</h4><div>${escapeHtml(d.address||"—")}</div></div>
      </div>
      ${d.clientMessage?`<section class="pv-message">${escapeHtml(d.clientMessage)}</section>`:""}
      ${sections || `<p class="pv-muted">No services added.</p>`}
      <table class="pv-totals">
        <tr class="pv-grand"><td>${co?"CHANGE ORDER TOTAL":"TOTAL"}</td><td class="num">${money(d.grandTotal)}</td></tr>
        <tr><td colspan="2" class="pv-muted">All taxes included</td></tr>
      </table>
      ${co?changeOrderPrintSummary(d):""}
      ${SETTINGS.terms.trim()?`
      <section class="pv-terms">
        <h3>TERMS AND CONDITIONS</h3>
        <div class="pv-terms-text">${formatTermsHtml(SETTINGS.terms.trim())}</div>
      </section>`:""}
      ${SETTINGS.estimateFooter?`<footer class="pv-footer">${escapeHtml(SETTINGS.estimateFooter)}</footer>`:""}
    </div>`;
}

// Terms are plain text. Headings ("PAYMENT SCHEDULE", "1. Deposit") are shown in bold.
function formatTermsHtml(text){
  return text.split("\n").map(line=>{
    const t=line.trim();
    const heading=/^\d+\.\s+\S.{0,48}$/.test(t) && !/[.:]$/.test(t) || (/^[A-Z][A-Z &/-]{3,}$/.test(t));
    return heading ? `<b>${escapeHtml(line)}</b>` : escapeHtml(line);
  }).join("\n");
}

function printEstimate(){
  const d=getEstimateData();
  renderPrintView(d);
  const originalTitle=document.title;
  document.title=`${companyName()} ${d.changeOrderOf?"Change Order":"Estimate"} ${d.estimateNumber}`.trim();
  issueEstimateNumber(d.estimateNumber);
  window.print();
  document.title=originalTitle;
}

/* ---------- Email ---------- */

// Deposit percentage from the payment schedule in the Terms ("a deposit of ten percent (10%)"),
// so the email always matches them. null when the Terms name no deposit.
function termsDepositPercent(){
  const t=String(SETTINGS.terms || "");
  // "deposit of ten percent (10%)" or "25% deposit"
  const m=t.match(/deposit[^%]{0,160}?(\d+(?:\.\d+)?)\s*%/i) || t.match(/(\d+(?:\.\d+)?)\s*%\s*(?:non-refundable\s+)?deposit/i);
  const pct=m ? Number(m[1]) : NaN;
  return pct>0 && pct<100 ? pct : null;
}

function emailSignature(){
  return ["Best regards,",SETTINGS.companyName,...companyContactParts()];
}

// The email sent from the CRM with the PDF attached: only the basics. Everything else
// (services, prices, terms) is in the PDF.
function buildEmailSummary(d){
  if(d.changeOrderOf) return buildChangeOrderEmail(d);
  const pct=termsDepositPercent();
  const lines=[`Hello ${d.clientName || "there"},`,"",
    `Thank you for asking ${companyName()} to quote your project${d.address ? ` at ${d.address}` : ""}.`,""];
  if(d.clientMessage) lines.push(d.clientMessage,"");
  lines.push(`Estimate #: ${d.estimateNumber || "N/A"} (${formatDate(d.date) || "N/A"})`);
  lines.push(`TOTAL: ${money(d.grandTotal)} (all taxes included)`);
  if(pct) lines.push(`Required deposit (${formatQty(pct)}%): ${money(round2(d.grandTotal*pct/100))}`);
  lines.push("","The full estimate with all the details and our terms is in the attached PDF.","",
    "If you have any questions, just reply to this email or give us a call.","",...emailSignature());
  return lines.join("\n");
}

// One line per option: "Option B - Estimate EST-2026-1261: $4,200.00 (deposit 10%: $420.00)".
function optionLine(d){
  const pct=termsDepositPercent();
  return `${d.optionLabel || "Option"} - Estimate ${d.estimateNumber}: ${money(d.grandTotal)}`+
    (pct ? ` (deposit ${formatQty(pct)}%: ${money(round2(d.grandTotal*pct/100))})` : "");
}

function optionsIntro(ds){
  const d=ds[0];
  return [`Hello ${d.clientName || "there"},`,"",
    `Thank you for asking ${companyName()} to quote your project${d.address ? ` at ${d.address}` : ""}. `+
    `We prepared ${ds.length} options for you to choose from:`,""];
}

// Several options in one email, with their PDFs attached: only the basics.
function buildOptionsEmailSummary(ds){
  const lines=optionsIntro(ds);
  ds.forEach(d=>lines.push(optionLine(d)));
  lines.push("","All prices include taxes. The full details of each option and our terms are in the attached PDFs.","",
    "If you have any questions, just reply to this email or give us a call.","",...emailSignature());
  return lines.join("\n");
}

// The saved options of the estimate in the builder, ready to send (saved first if needed).
// null when it is not part of an offer with several options.
function builderOptionsForSending(action){
  const est=BUILDER.id ? getEstimate(BUILDER.id) : null;
  if(!est || estimateOptions(est).length<2) return null;
  if(hasUnsavedChanges()){
    if(!confirm(`All options are ${action} together, as they are saved. Save this one first?`)) return false;
    if(!saveEstimate()) return false;
  }
  return estimateOptions(getEstimate(BUILDER.id)).map(estimateDataFromRecord);
}

/* Which options to send: a window with one checkbox per option (all ticked at first). Resolves
   with the chosen options (in their order), or null when cancelled. */
let OPTION_PICK = null;

function pickOptionsToSend(ds, action){
  if(OPTION_PICK) return Promise.resolve(null);
  const current=BUILDER.id;
  $("optPickTitle").textContent=`Which options do you want to ${action}?`;
  // For signature, options the client already signed start unticked (signing again is a re-signing).
  const signedOf=d=>{ const s=latestSignature((getEstimate(d.id) || d).signatures || [],"estimate"); return s && s.status==="signed" ? s : null; };
  $("optPickList").innerHTML=ds.map(d=>{
    const s=signedOf(d);
    return `<label class="check opt-pick">
      <input type="checkbox" value="${escapeHtml(d.id)}" ${s && /sign/.test(action) ? "" : "checked"}>
      <span><b>${escapeHtml(d.optionLabel || "Estimate")}</b> · ${escapeHtml(d.estimateNumber)} · ${money(d.grandTotal)}${d.id===current?` <span class="small">(open now)</span>`:""}
        ${s ? `<span class="sign-badge sign-done">signed ✓ ${escapeHtml(formatDate(String(s.signedAt).slice(0,10)))}</span>` : ""}</span>
    </label>`;
  }).join("");
  $("optPickStatus").textContent="";
  openModal("optionPickModal");
  $("optPickList").querySelector("input").focus();
  return new Promise(resolve=>{ OPTION_PICK={ds,resolve}; });
}

function answerOptionPick(send){
  if(!OPTION_PICK) return;
  const {ds,resolve}=OPTION_PICK;
  let chosen=null;
  if(send){
    const ids=new Set([...$("optPickList").querySelectorAll("input:checked")].map(i=>i.value));
    chosen=ds.filter(d=>ids.has(d.id));
    if(!chosen.length){ $("optPickStatus").textContent="Tick at least one option."; return; }
  }
  OPTION_PICK=null;
  closeModal("optionPickModal");
  resolve(chosen);
}

function wireOptionPick(){
  $("optPickSend").addEventListener("click",()=>answerOptionPick(true));
  $("optPickCancel").addEventListener("click",()=>answerOptionPick(false));
  $("optPickClose").addEventListener("click",()=>answerOptionPick(false));
  $("optPickOnly").addEventListener("click",()=>{
    $("optPickList").querySelectorAll("input").forEach(i=>{ i.checked=i.value===BUILDER.id; });
  });
  document.addEventListener("keydown",e=>{ if(e.key==="Escape" && OPTION_PICK){ e.stopImmediatePropagation(); answerOptionPick(false); } },true);
}

function emailEstimateOptions(ds){
  const first=ds[0];
  const subject=`${companyName()} Estimate - ${ds.length} options - ${first.address || first.clientName || "Project"}`;
  ds.forEach(d=>issueEstimateNumber(d.estimateNumber));
  const files=ds.map(d=>({filename:estimatePdfName(d),render:()=>renderPrintView(d)}));
  const markSent=via=>ds.forEach(d=>markEstimateSent(d.id,via));
  const viaGmail=(to=first.clientEmail,subj=subject)=>{ openMailto(to,subj,buildOptionsEmailSummary(ds)); markSent("Gmail"); downloadPdfsForGmail(files); };
  if(!canSendFromCrm()) return viaGmail();
  openSendMail({
    title:`Send ${ds.length} options (${ds.map(d=>d.estimateNumber).join(", ")})`,
    to:first.clientEmail, subject, text:buildOptionsEmailSummary(ds),
    attachments:files,
    activity:{projectId:activityProjectFor(first,loadProjects()),what:`Estimate options ${ds.map(d=>d.optionLabel || d.estimateNumber).join(", ")} (${first.estimateNumber})`},
    fallback:({to,subject:subj})=>viaGmail(to,subj),
    onSent:()=>markSent("email")
  });
}

async function emailEstimate(){
  const d=getEstimateData();
  if(!d.clientEmail){
    alert("Please enter the client's email address.");
    showPage("builder");
    $("clientEmail").focus();
    return;
  }
  const options=builderOptionsForSending("emailed");
  if(options===false) return;
  if(options){
    // Send all the options together, or only some of them (one = a normal single estimate).
    const chosen=await pickOptionsToSend(options,"send");
    if(!chosen) return;
    return chosen.length===1 ? emailOneEstimate(chosen[0]) : emailEstimateOptions(chosen);
  }
  emailOneEstimate(d);
}

// One estimate (or one option of an offer) by email, with its PDF.
function emailOneEstimate(d){
  const kind=d.changeOrderOf ? "Change Order" : "Estimate";
  const subject=`${companyName()} ${kind} ${d.estimateNumber}${d.optionLabel && d.optionGroup ? ` (${d.optionLabel})` : ""} - ${d.address || d.clientName || "Project"}`;
  issueEstimateNumber(d.estimateNumber);
  const pdf={filename:estimatePdfName(d),render:()=>renderPrintView(d)};
  const viaGmail=(to=d.clientEmail,subj=subject)=>{ openMailto(to,subj,buildEmailSummary(d)); markEstimateSent(d.id,"Gmail"); downloadPdfsForGmail([pdf]); };
  if(!canSendFromCrm()) return viaGmail();
  openSendMail({
    title:`Send ${kind.toLowerCase()} ${d.estimateNumber}`,
    to:d.clientEmail, subject, text:buildEmailSummary(d),
    filename:estimatePdfName(d),
    render:()=>renderPrintView(d),
    activity:{projectId:activityProjectFor(d,loadProjects()),what:estimateDocLabel(d)},
    fallback:({to,subject:subj})=>viaGmail(to,subj),
    onSent:()=>markEstimateSent(d.id,"email")
  });
}
