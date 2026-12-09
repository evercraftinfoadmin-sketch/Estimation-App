// New invoice: pick an existing CRM client (searchable list), details filled in, editable, no duplicate client.
const { launch, FILE } = require('../helpers');
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m);};
(async()=>{
  const b=await launch(); const p=await b.newPage({viewport:{width:1360,height:1000}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  p.on('dialog',d=>d.accept());
  await p.goto(FILE);
  const ev=(fn,a)=>p.evaluate(fn,a);
  const mary=await ev(()=>{ const c=createClient({clientName:'Mary Stone',clientEmail:'mary@x.com',clientPhone:'(818) 555-0101'}); addProperty(c.id,{address:'12 Pine Rd, Glendale, CA 91201'}); return c.id; });
  const bob=await ev(()=>{ const c=createClient({clientName:'Bob Ray',clientEmail:'bob@x.com',clientPhone:'818-555-0202'}); addProperty(c.id,{address:'1 Oak St'}); addProperty(c.id,{address:'2 Elm St'}); return c.id; });
  const nClients=()=>ev(()=>loadClients().length);

  await p.click('#mainNav [data-page=invoices]');
  await p.click('#btnNewInvoice');
  ok(await p.isVisible('#invClientSearch'),'New Invoice shows the existing-client search');
  const opts=await p.$$eval('#invClientList option',o=>o.map(x=>x.value));
  ok(opts.length===2 && opts.some(v=>v.startsWith('Mary Stone')),'list holds the CRM clients');

  await p.fill('#invClientSearch',opts.find(v=>v.startsWith('Mary')));
  ok(await p.inputValue('#invClientName')==='Mary Stone' && await p.inputValue('#invClientEmail')==='mary@x.com' && await p.inputValue('#invClientPhone')==='(818) 555-0101' && await p.inputValue('#invAddress')==='12 Pine Rd, Glendale, CA 91201','picking Mary fills name, email, phone, address');
  ok(await p.isVisible('#invClientClear'),'"New client" button shown once linked');

  await p.fill('#invClientPhone','818-555-9999'); // manual edit
  await p.click('[data-inv=add-line]'); await p.locator('#invItems [data-f=name]').last().fill('Painting');
  await p.click('#invoiceForm button[type=submit]');
  let inv=(await ev(()=>loadInvoices()))[0];
  ok(inv.client_id===mary && inv.propertyId && inv.clientPhone==='818-555-9999','saved: linked to Mary and her property; edited phone kept on the invoice');
  ok(await nClients()===2 && (await ev(id=>getClient(id).clientPhone,mary))==='(818) 555-0101','no new client record, client record unchanged');
  ok(await ev(id=>clientInvoices(id).length,mary)===1,'invoice listed under the client');

  // client with several addresses: choose one
  await p.click('#btnNewInvoice');
  ok(await p.inputValue('#invClientSearch')==='' && await p.inputValue('#invClientName')==='','a second new invoice starts blank');
  await p.fill('#invClientSearch',opts.find(v=>v.startsWith('Bob')));
  ok(await p.isVisible('#invPropertyPick') && await p.inputValue('#invAddress')==='','several addresses: choose one');
  await p.selectOption('#invPropertyPick',{label:'2 Elm St'});
  ok(await p.inputValue('#invAddress')==='2 Elm St','chosen address filled in');

  // back to manual entry
  await p.click('#invClientClear');
  ok(await p.inputValue('#invClientName')==='' && await p.inputValue('#invClientSearch')==='','"New client" clears for manual entry');
  await p.fill('#invClientName','Zed New'); await p.fill('#invClientEmail','bob@x.com');
  ok(await p.isVisible('#invClientMatch') && (await p.innerText('#invClientMatch')).includes('Bob Ray'),'typed email of an existing client: suggestion shown');
  await p.fill('#invClientEmail','zed@x.com');
  await p.click('#invoiceForm button[type=submit]');
  inv=(await ev(()=>loadInvoices())).find(i=>i.clientName==='Zed New');
  ok(inv && inv.client_id==='' && await nClients()===2,'manual new client: invoice saved, not linked, no client created');

  // estimate invoices do not show the picker
  await ev(()=>openInvoiceEditor(null,newInvoiceRecord({estimateId:'e1',estimateNumber:'EST-1'})));
  ok(await p.isHidden('#invClientPickBox'),'invoice from an estimate: no client picker');

  ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail?1:0);
})().catch(e=>{console.error(e);console.log(`\n${pass} passed, ${fail+1} failed`);process.exit(1);});
