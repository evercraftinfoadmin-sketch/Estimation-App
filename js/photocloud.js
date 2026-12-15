"use strict";

/* Shared photos (Base44): CRM project photos and the Financial Dashboard's attachments.
   - The image files go to the Base44 app's PRIVATE file storage (Core.UploadPrivateFile); a
     "Photo" record (docs/base44-photo-entity.json) holds who it belongs to (owner), its name,
     caption, size and the private file address (file_uri). Nobody can open a file without
     signing in: the app asks Base44 for a short-lived signed link (Core.CreateFileSignedUrl).
   - Each device keeps its photos in IndexedDB as before (js/photos.js). A photo from another
     device first arrives without its image (blob:null, only file_uri); the image is downloaded
     the first time it is shown and kept, so it is fetched once per device.
   - New photos, and photos taken before this existed, are uploaded a few at a time
     (PHOTO_CLOUD_UPLOADS_PER_SYNC per sync) to stay within the Base44 request limit.
   - Caption changes are sent; a photo deleted here is marked deleted (deletedAt) in Base44 and
     disappears from the other devices. As for other shared records, only owners and admins delete.
   - Until the Photo table exists in a Base44 app, the CRM keeps working and photos stay on
     each device (the sync shows "Photo: … is the table set up in Base44?"). */

const PHOTO_ENTITY = "Photo";
const PHOTO_CLOUD_FIELDS = ["owner","name","caption","type","size","width","height","file_uri","createdAt"];
const PHOTO_CLOUD_PAGE = 50;
const PHOTO_CLOUD_UPLOADS_PER_SYNC = 3;
const PHOTO_SIGNED_URL_SECONDS = 3600;
// Photos deleted here, waiting to be marked deleted in Base44: {rid: deletedAt}.
const PHOTO_TOMBSTONES_KEY = storageKey("evercraftPhotoTombstones");

const PHOTO_SIGNED = new Map(); // file_uri → {url, until}

function photoCloudOn(){
  return typeof CLOUD!=="undefined" && !!CLOUD.client && !!CLOUD.role;
}

function photoTombstones(){
  const t=readStore(PHOTO_TOMBSTONES_KEY,{});
  return t && typeof t==="object" && !Array.isArray(t) ? t : {};
}

function savePhotoTombstones(t){
  try{ localStorage.setItem(PHOTO_TOMBSTONES_KEY,JSON.stringify(t)); }catch(e){ /* storage full: retried next time */ }
}

// Called by deletePhotoIds (js/photos.js) with the records being deleted.
function notePhotosDeleted(records){
  const done=records.filter(r=>r && r.rid);
  if(!done.length) return;
  const t=photoTombstones();
  for(const r of done) t[r.rid]=nowISO();
  savePhotoTombstones(t);
  photoCloudChanged();
}

// Something to send: run the sync soon (only when signed in to the shared CRM).
function photoCloudChanged(){
  if(typeof scheduleCloudSync==="function" && photoCloudOn()) scheduleCloudSync(1500);
}

async function photoSignedUrl(uri){
  const hit=PHOTO_SIGNED.get(uri);
  if(hit && hit.until>Date.now()) return hit.url;
  const res=await CLOUD.client.integrations.Core.CreateFileSignedUrl({file_uri:uri, expires_in:PHOTO_SIGNED_URL_SECONDS});
  const url=res && res.signed_url;
  if(!url) throw new Error("No signed link");
  PHOTO_SIGNED.set(uri,{url, until:Date.now()+(PHOTO_SIGNED_URL_SECONDS-120)*1000});
  return url;
}

/* The image of a photo, for showing or opening: {url, revoke} or null.
   A photo from another device is downloaded once and kept on this device. When the download
   itself is not allowed by the browser, the signed link is used as it is. */
async function photoImageUrl(p){
  if(!p) return null;
  if(p.blob) return {url:URL.createObjectURL(p.blob), revoke:true};
  if(!p.file_uri || !photoCloudOn()) return null;
  const signed=await photoSignedUrl(p.file_uri);
  try{
    const r=await fetch(signed);
    if(!r.ok) throw new Error("HTTP "+r.status);
    const blob=await r.blob();
    const now=await getPhoto(p.id);
    if(now && !now.blob){ now.blob=blob; await putPhotos([now]); }
    return {url:URL.createObjectURL(blob), revoke:true};
  }catch(e){
    return {url:signed, revoke:false};
  }
}

/* ---------- sync (called by cloudSyncOnce in js/cloud.js) ---------- */

function photoFromRemote(r, local){
  const x=(r.extra && typeof r.extra==="object") ? r.extra : {};
  const out={...(local || {}), id:String(r.legacy_id), rid:r.id, rv:Number(r.version) || 1};
  for(const k of PHOTO_CLOUD_FIELDS){
    const v=r[k]!==undefined && r[k]!==null ? r[k] : x[k];
    if(v===undefined || v===null) continue;
    if(k==="caption" && local && local.captionDirty) continue; // a caption typed here wins until it is sent
    out[k]=v;
  }
  if(!local) out.blob=null;
  return out;
}

function photoToRemote(p){
  const out={legacy_id:String(p.id)};
  for(const k of PHOTO_CLOUD_FIELDS){
    let v=p[k];
    if(k==="caption" || k==="name" || k==="type") v=String(v ?? "");
    if(k==="size" || k==="width" || k==="height") v=Number(v) || 0;
    if(v!==undefined) out[k]=v;
  }
  return out;
}

async function allLocalPhotos(){
  const db=await photoDb();
  return idbRequest(db.transaction(PHOTO_STORE).objectStore(PHOTO_STORE).getAll());
}

// Returns true when photos arrived, changed or left (the screen is then redrawn).
async function cloudSyncPhotos(meta){
  const api=CLOUD.client.entities[PHOTO_ENTITY];
  const st=meta.photos=meta.photos || {seen:""};
  let changed=false;

  // 1. Photos added, changed or deleted on other devices (newest changes first, down to the last seen).
  let local=await allLocalPhotos();
  const byId=new Map(local.map(p=>[String(p.id),p]));
  const tomb=photoTombstones();
  const put=[], remove=[];
  let newest=st.seen;
  for(let skip=0; skip<100000; skip+=PHOTO_CLOUD_PAGE){
    const page=await api.filter({}, "-updated_date", PHOTO_CLOUD_PAGE, skip);
    if(!Array.isArray(page) || !page.length) break;
    let older=false;
    for(const r of page){
      if(!r || !r.legacy_id) continue;
      const when=String(r.updated_date || r.created_date || "");
      if(st.seen && when && when<st.seen){ older=true; break; }
      if(when>newest) newest=when;
      const lid=String(r.legacy_id), mine=byId.get(lid);
      if(r.deletedAt){ if(mine){ remove.push(lid); byId.delete(lid); } continue; }
      if(tomb[r.id]) continue; // deleted here, not sent yet
      const next=photoFromRemote(r,mine);
      if(!mine || mine.rid!==next.rid || mine.caption!==next.caption || !mine.file_uri){ put.push(next); byId.set(lid,next); }
    }
    if(older || page.length<PHOTO_CLOUD_PAGE) break;
  }
  if(put.length) await putPhotos(put);
  if(remove.length) await photoWrite(store=>remove.forEach(id=>store.delete(id)));
  if(put.length || remove.length) changed=true;

  // 2. Deleted here → marked deleted in Base44 (members cannot: the record stays, see cloudCanDelete).
  for(const rid of Object.keys(tomb)){
    try{ await api.update(rid,{deletedAt:tomb[rid]}); delete tomb[rid]; }
    catch(err){
      if(cloudFatalError(err)) throw err;
      const status=err && (err.status || (err.response && err.response.status));
      if(status===404){ delete tomb[rid]; continue; }
      cloudRecordFailure(PHOTO_ENTITY,rid,`Photo: ${cloudErrorMessage(err)}`);
    }
  }
  savePhotoTombstones(tomb);

  // 3. Captions changed here.
  local=[...byId.values()];
  for(const p of local.filter(p=>p.rid && p.captionDirty)){
    try{
      const rv=(Number(p.rv) || 1)+1;
      await api.update(p.rid,{caption:String(p.caption || ""), version:rv});
      const now=await getPhoto(p.id);
      if(now){ now.captionDirty=false; now.rv=rv; await putPhotos([now]); }
    }catch(err){
      if(cloudFatalError(err)) throw err;
      cloudRecordFailure(PHOTO_ENTITY,p.id,`Photo caption: ${cloudErrorMessage(err)}`);
    }
  }

  // 4. Photos only on this device: uploaded a few at a time (the rest on the next syncs).
  const waiting=local.filter(p=>!p.rid && p.blob).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
  let sent=0;
  for(const p of waiting.slice(0,PHOTO_CLOUD_UPLOADS_PER_SYNC)){
    try{
      const file=new File([p.blob], p.name || `${p.id}.jpg`, {type:p.blob.type || p.type || "image/jpeg"});
      const up=await CLOUD.client.integrations.Core.UploadPrivateFile({file});
      if(!up || !up.file_uri) throw new Error("The photo file was not stored.");
      const created=await api.create({...photoToRemote({...p, file_uri:up.file_uri}), version:1});
      const now=await getPhoto(p.id);
      if(now && created && created.id){
        Object.assign(now,{rid:created.id, rv:1, file_uri:up.file_uri, captionDirty:false});
        await putPhotos([now]);
        if(String(now.caption || "")!==String(p.caption || "")){ now.captionDirty=true; await putPhotos([now]); }
      }
      // Deleted here while it was uploading: mark it deleted in Base44 too.
      if(!now && created && created.id) notePhotosDeleted([{rid:created.id}]);
      sent++;
    }catch(err){
      if(cloudFatalError(err)) throw err;
      cloudRecordFailure(PHOTO_ENTITY,p.id,`Photo upload: ${cloudErrorMessage(err)}`);
      break;
    }
  }
  CLOUD.photosWaiting=Math.max(0,waiting.length-sent);
  // More to upload: carry on soon instead of waiting for the next regular check.
  if(CLOUD.photosWaiting && sent) setTimeout(()=>scheduleCloudSync(1500),20000);

  // Only now: a page that failed half-way is read again next time.
  st.seen=newest;
  return changed;
}

// Redraw the photo galleries and counts that are on screen (they may be inside an open window).
function refreshPhotoViews(){
  document.querySelectorAll(".photo-gallery[data-owner-id]").forEach(g=>{ if(g.dataset.ownerId) renderPhotoGallery(g); });
  if(typeof fillCrmPhotoCounts==="function" && !$("page-crm").hidden) fillCrmPhotoCounts();
  if(typeof renderFinFormAttachments==="function" && $("finModal") && $("finModal").classList.contains("open")) renderFinFormAttachments();
}
