"use strict";

/* Navigation, event wiring and start-up. */

const PAGES = ["builder","estimates","services","crm","clients","calendar","invoices","financials","signatures","settings"];

function showPage(name){
  // "lead=<id>": one lead card on its own (a shared lead link, js/activity.js).
  const leadId=leadIdFromHash(name);
  const hash=leadId ? "lead="+encodeURIComponent(leadId) : name;
  if(leadId) name="lead";
  else if(!PAGES.includes(name)) name="builder";
  PAGES.forEach(p=>{ $(`page-${p}`).hidden=p!==name; });
  $("page-lead").hidden=name!=="lead";
  document.querySelectorAll("#mainNav [data-page]").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.page===name);
    btn.setAttribute("aria-current",btn.dataset.page===name ? "page" : "false");
  });
  // On a phone the menu is one scrolling row: bring the open page's button into view.
  const nav=$("mainNav"), current=nav.querySelector(".active");
  if(current && nav.scrollWidth>nav.clientWidth){
    const box=nav.getBoundingClientRect(), b=current.getBoundingClientRect();
    nav.scrollLeft+=(b.left-box.left)-(box.width-b.width)/2;
  }
  if(location.hash!=="#"+hash) history.replaceState(null,"","#"+hash);

  if(name==="estimates") renderSavedEstimates();
  else if(name==="services") renderServicesPage();
  else if(name==="crm") renderCrmBoard();
  else if(name==="calendar") renderCalendarPage();
  else if(name==="clients") renderClientsPage();
  else if(name==="invoices") renderInvoicesPage();
  else if(name==="financials") renderFinancialsPage();
  else if(name==="signatures") renderSignaturesPage();
  else if(name==="settings") loadSettingsForm();
  else if(name==="builder") updateBuilderMeta();
  else if(name==="lead"){ showLeadPage(leadId); refreshSignatures(); }
  window.scrollTo(0,0);
}

function wireEvents(){
  $("mainNav").addEventListener("click",e=>{
    const btn=e.target.closest("[data-page]");
    if(btn) showPage(btn.dataset.page);
  });

  // Estimate Builder
  $("builderSections").addEventListener("click",handleBuilderClick);
  $("builderSections").addEventListener("input",handleBuilderInput);
  $("builderSections").addEventListener("change",handleBuilderInput);
  $("estTaxRate").addEventListener("input",updateBuilderTotals);
  $("btnAddOption").addEventListener("click",addEstimateOption);
  $("btnRemoveOption").addEventListener("click",()=>{ if(BUILDER.id) deleteEstimate(BUILDER.id); });
  $("builderMeta").addEventListener("click",e=>{
    const btn=e.target.closest("[data-action]");
    if(!btn) return;
    if(btn.dataset.action==="open-crm" && BUILDER.crmProjectId){ showPage("crm"); openProjectModal(BUILDER.crmProjectId); }
    if(btn.dataset.action==="add-option") addEstimateOption();
    if(btn.dataset.action==="create-co" && BUILDER.id){
      if(hasUnsavedChanges() && !confirm("Save this estimate first, then start the change order?")) return;
      if(hasUnsavedChanges() && !saveEstimate()) return;
      createChangeOrder(BUILDER.id);
    }
    if(btn.dataset.action==="remove-option" && BUILDER.id) deleteEstimate(BUILDER.id);
    if(btn.dataset.action==="open-option" && btn.dataset.id!==BUILDER.id) openEstimate(btn.dataset.id);
    if(btn.dataset.action==="create-crm" && BUILDER.id){
      // The CRM project takes its estimate number and total from the saved estimate.
      if(hasUnsavedChanges() && !saveEstimate()) return;
      createOrOpenCrmFromEstimate(BUILDER.id);
    }
  });
  $("btnSaveEstimate").addEventListener("click",saveEstimate);
  $("btnPrint").addEventListener("click",printEstimate);
  $("btnPdf").addEventListener("click",downloadEstimatePdf);
  $("btnSign").hidden=!signServiceUrl();
  $("btnSign").addEventListener("click",sendEstimateForSignature);
  $("btnEmail").addEventListener("click",emailEstimate);
  $("btnInvoice").addEventListener("click",()=>{
    if(!BUILDER.id) return;
    // The invoice copies the saved estimate, so unsaved changes are saved first.
    if(hasUnsavedChanges()){
      if(!confirm("The invoice is made from the saved estimate. Save your changes first?")) return;
      if(!saveEstimate()) return;
    }
    makeInvoiceForEstimate(BUILDER.id);
  });
  $("btnReset").addEventListener("click",resetBuilder);
  $("pmPhotos").addEventListener("photos-changed",()=>fillCrmPhotoCounts());
  $("customServiceForm").addEventListener("submit",e=>{ e.preventDefault(); submitCustomService(); });
  $("lineEditForm").addEventListener("submit",e=>{ e.preventDefault(); submitLineEdit(); });
  $("categoryForm").addEventListener("submit",e=>{ e.preventDefault(); submitAddCategory(); });
  $("catExisting").addEventListener("change",()=>{ $("catNewField").hidden=!!$("catExisting").value; });

  // Saved Estimates
  $("estimateSearch").addEventListener("input",renderSavedEstimates);
  $("estimateStatusFilter").addEventListener("change",renderSavedEstimates);
  $("estimateAddressFilter").addEventListener("change",renderSavedEstimates);
  $("estimatesBody").addEventListener("click",handleEstimatesAction);
  $("estimatesBody").addEventListener("change",handleEstimatesAction);
  $("btnNewEstimate").addEventListener("click",()=>{
    if(!confirmDiscardChanges()) return;
    newEstimate();
    showPage("builder");
  });

  // Services
  $("serviceSearch").addEventListener("input",renderServicesPage);
  $("serviceCategoryFilter").addEventListener("change",renderServicesPage);
  $("servicesBody").addEventListener("click",handleServicesAction);
  $("btnAddService").addEventListener("click",()=>openServiceForm(null));
  $("btnAddCategory").addEventListener("click",addCategoryFromServicesPage);
  $("categoriesList").addEventListener("click",handleCategoriesCard);
  $("serviceForm").addEventListener("submit",e=>{ e.preventDefault(); submitServiceForm(); });

  // CRM
  $("crmSearch").addEventListener("input",renderCrmBoard);
  $("crmAddressFilter").addEventListener("change",renderCrmBoard);
  $("crmFolder").addEventListener("change",renderCrmBoard);
  $("crmSourceFilter").addEventListener("change",renderCrmBoard);
  $("crmMonthFilter").addEventListener("change",renderCrmBoard);
  $("crmBoard").addEventListener("click",handleCrmBoard);
  $("crmBoard").addEventListener("change",handleCrmBoard);
  $("crmStageTabs").addEventListener("click",e=>{ const t=e.target.closest(".kanban-tab"); if(t) selectCrmMobileStage(t.dataset.stage); });
  $("btnNewLead").addEventListener("click",()=>openProjectModal(null));
  $("projectForm").addEventListener("submit",e=>{ e.preventDefault(); saveProjectForm(); });
  $("projectModal").addEventListener("click",handleProjectModalClick);
  $("projectModal").addEventListener("change",handleProjectModalChange);
  $("pmDelete").addEventListener("click",()=>{ if(EDITING_PROJECT_ID) deleteProject(EDITING_PROJECT_ID); });

  // Settings
  $("settingsForm").addEventListener("submit",e=>{ e.preventDefault(); saveSettings(); });
  $("btnResetSettings").addEventListener("click",resetSettings);
  $("btnDefaultTerms").addEventListener("click",restoreDefaultTerms);
  $("btnDefaultSignTexts").addEventListener("click",restoreDefaultSignTexts);

  wireConfirmDialog();
  wireOptionPick();
  wireClientEvents();
  // Modals: close buttons and Escape
  document.querySelectorAll("[data-close]").forEach(btn=>btn.addEventListener("click",()=>closeModal(btn.dataset.close)));
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape") document.querySelectorAll(".modal.open").forEach(m=>closeModal(m.id));
  });

  window.addEventListener("hashchange",()=>showPage(location.hash.slice(1)));
  window.addEventListener("beforeunload",e=>{
    if(!MAILTO_OPENING && hasUnsavedChanges()){ e.preventDefault(); e.returnValue=""; }
  });
}

// Address fields with Google Places verification (one controller per field).
let BUILDER_ADDRESS = null;
let PROJECT_ADDRESS = null;

function init(){
  if(RESTORE_WAITING){ document.body.classList.add("restore-waiting"); return; } // reloads by itself in a moment
  BUILDER_ADDRESS=new AddressField($("projectAddress"));
  PROJECT_ADDRESS=new AddressField($("pmAddress"));
  renderBrand();
  loadServices(); // creates the default services on first run
  loadCustomCategories(); // migrates the old fixed "Other Services" category if it was used
  wireEvents();
  wirePhotoEvents();
  wireImportEvents();
  wireInvoiceEvents();
  wireFinanceEvents(); wireProjectsEvents();
  wireFinancialsPage();
  wireMailEvents();
  wireCalendarEvents();
  wireCalendarPage();
  wireSignEvents();
  wireActivityEvents();
  wireCloudEvents();
  // Estimates left at Draft although they were sent: fixed once. With the shared cloud data this
  // waits for the first sync (cloudSyncOnce), so the repair sees all the estimates.
  if(!cloudConfig().appId){ backfillSentEstimates(); backfillSignedEstimates(); }
  newEstimate();
  showPage(location.hash.slice(1) || "builder");
  cleanupOrphanPhotos();
  initCloud(); // shared cloud data (only when configured)
}

init();
