const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const sync = fs.readFileSync('sync.js','utf8');
const html = fs.readFileSync('index.html','utf8');
function extract(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const p='quiz_calles_vlc_v2_', ck=p+'CONSOLIDATION_Tudón', pk=p+'Tudón', jk=p+'Josep';
const S=values=>({version:1,values:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)]))});
const R=(done=[],round=1)=>({version:1,round,order:['A','B','C','D','E'],done,skipped:[],days:{'2026-12-26':{ok:done.length,fail:0}},target:50});
function vmTest() {
 const data=new Map(), elements=new Map(), changes=[], timers=new Map();let tid=0, seq=0, writes=0, row=null, fail=false, conflict=null,onRead=null,onWrite=null,rpcError=null;const transfers=[];
 const ls={get length(){return data.size},key:i=>[...data.keys()][i],getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
 const node=id=>{if(!elements.has(id))elements.set(id,{textContent:'',className:'',hidden:false,addEventListener(){}});return elements.get(id)};
 function replace(payload){row={payload:structuredClone(payload),updated_at:String(++seq)};}
 function record(kind,data){transfers.push({kind,bytes:Buffer.byteLength(JSON.stringify(data))});}
 const database={rpc(name,args){assert.equal(name,'save_calles_sync_delta');return {async maybeSingle(){
  record('delta',args);
  if(rpcError)return {data:null,error:{code:rpcError}};
  if(conflict){replace(conflict); conflict=null;}
  if(args.expected_updated_at!==row?.updated_at)return {data:null,error:{code:'40001'}};
  const next=structuredClone(row.payload);for(const key of args.removed_keys)delete next.values[key];
  Object.assign(next.values,args.changed_values);replace(next);writes++;
  if(onWrite){const f=onWrite;onWrite=null;await f();}
  return {data:{updated_at:row.updated_at},error:null};
 }}},from(){let op='read',payload,where={},fields;const q={
  select(f){fields=f;return q},update(d){op='update';payload=d.payload;return q},insert(d){op='insert';payload=d.payload;return q},
  eq(k,v){where[k]=v;return q},maybeSingle(){return run()},single(){return run()}};
  async function run(){
   if(op==='read'){if(fail)throw Error('offline');if(onRead){const f=onRead;onRead=null;await f();}const result=fields==='updated_at'&&row?{updated_at:row.updated_at}:row;record(fields==='updated_at'?'meta':'full',result);return {data:structuredClone(result),error:null};}
   if(conflict){replace(conflict); conflict=null;}
   if(op==='update'&&where.updated_at!==row?.updated_at)return {data:null,error:null};
   if(op==='insert'&&row)return {data:null,error:{code:'23505'}};
   record('upload',payload);replace(payload);writes++;if(onWrite){const f=onWrite;onWrite=null;await f();}
   return {data:{updated_at:row.updated_at},error:null};
  } return q;
 }};
 const context={console,localStorage:ls,sessionStorage:ls,window:{addEventListener(){},dispatchEvent(){},refreshAfterCloudSync(keys){changes.push(...keys)},migrateUserData(){}},
  document:{getElementById:node,addEventListener(){}},navigator:{onLine:true},supabase:database,
  Event:class{},setTimeout(fn){const id=++tid;timers.set(id,fn);return id},clearTimeout:id=>timers.delete(id),
  indexedDB:{open(){throw Error('mock no IDB')}},location:{reload(){throw Error('unexpected reload')}}
 };
 vm.createContext(context);
 vm.runInContext(extract(html,'mergeConsolidation')+'\nwindow.mergeConsolidation=mergeConsolidation;',context);
 const start=sync.indexOf('const TABLE ='),end=sync.indexOf('window.addEventListener(\'image-notes-change\'');
 vm.runInContext(sync.slice(start,end)+'\nsession={user:{id:"fake"}};',context);
 return {context,ls,changes,node,replace,row:()=>row,writes:()=>writes,setFail:v=>fail=v,conflict:v=>conflict=v,onRead:f=>onRead=f,onWrite:f=>onWrite=f,
  run:()=>vm.runInContext('initialSync()',context),restart:()=>vm.runInContext('baselineCache=null;baselineUser=null;ready=false;deltaAvailable=true;',context),rpcError:v=>rpcError=v,transfers,timers};
}
(async()=>{
 const t=vmTest(), image='data:image/png;base64,'+'A'.repeat(1_200_000);
 // First sync from an existing snapshot; unrelated profile survives.
 t.replace(S({[ck]:R(),[pk]:{A:{ok:8}},[jk]:{X:{ok:10}},[p+'IMAGES_Tudón']:{A:{data:image,updatedAt:10}}}));
 await t.run();assert.equal(t.writes(),0);assert.equal(t.node('header-sync-button').textContent,'☁ Sincronizado');
 assert(t.changes.includes(ck));assert.equal(t.ls.getItem(jk),JSON.stringify({X:{ok:10}}));
 const baselineBytes=t.transfers.find(x=>x.kind==='full').bytes;
 let mark=t.transfers.length;
 for(let i=0;i<10;i++) await t.run();
 assert.deepEqual(t.transfers.slice(mark).map(x=>x.kind),Array(10).fill('meta'));
 const idleBytes=t.transfers.slice(mark).reduce((a,x)=>a+x.bytes,0);
 assert(idleBytes*1000<baselineBytes*10);
 // A page reload reuses the saved revision, not the current editable local state.
 t.restart();mark=t.transfers.length;await t.run();
 assert.deepEqual(t.transfers.slice(mark).map(x=>x.kind),['meta']);
 // One genuine local change after the small revision check sends a small delta.
 t.ls.setItem(p+'EXIT_COUNT_Tudón','1');mark=t.transfers.length;await t.run();
 const localOnly=t.transfers.slice(mark);assert.deepEqual(localOnly.map(x=>x.kind),['meta','delta']);
 assert(localOnly[1].bytes<1000);assert.equal(JSON.parse(t.row().payload.values[p+'IMAGES_Tudón']).A.data,image);
 console.log('TRANSFER: full='+baselineBytes+' B, 10 idle='+idleBytes+' B, simple edit='+localOnly[1].bytes+' B delta');
 // Local and remote consolidate two different streets, no forced reload.
 t.ls.setItem(ck,JSON.stringify(R(['A'])));
 const remote=S({[ck]:R(['B']),[pk]:{A:{ok:8}},[jk]:{X:{ok:10}},[p+'IMAGES_Tudón']:{A:{data:image,updatedAt:10}},[p+'EXIT_COUNT_Tudón']:'1'});
 t.replace(remote);await t.run();assert.deepEqual(new Set(JSON.parse(t.ls.getItem(ck)).done),new Set(['A','B']));
 assert.equal(t.node('header-sync-button').textContent,'☁ Sincronizado');assert.equal(t.writes(),2);
 assert(t.changes.includes(ck));
 // Simultaneous remote revision: retry from current cloud rather than clobbering.
 let n=JSON.parse(t.ls.getItem(ck));n.done.push('C');t.ls.setItem(ck,JSON.stringify(n));
 const concurrent=structuredClone(t.row().payload);const rn=JSON.parse(concurrent.values[ck]);rn.done.push('D');concurrent.values[ck]=JSON.stringify(rn);
 t.conflict(concurrent);await t.run();
 assert.deepEqual(new Set(JSON.parse(t.row().payload.values[ck]).done),new Set(['A','B','C','D']));
 // Capture after network read; changes while read is outstanding must survive.
 t.onRead(async()=>{t.ls.setItem(p+'EXIT_COUNT_Tudón','3')});
 await t.run();assert.equal(t.row().payload.values[p+'EXIT_COUNT_Tudón'],'3');
 // During upload, pending local edit survives and remains marked dirty.
 t.ls.setItem(p+'ANSWER_MODE_Tudón','buttons');
 t.onWrite(async()=>{t.ls.setItem(p+'EXIT_COUNT_Tudón','2')});
 await t.run();assert.equal(t.ls.getItem('calles_cloud_dirty_v1'),'1');assert.equal(t.ls.getItem(p+'EXIT_COUNT_Tudón'),'2');
 await t.run();assert.equal(t.row().payload.values[p+'EXIT_COUNT_Tudón'],'2');assert.equal(t.ls.getItem('calles_cloud_dirty_v1'),null);
 // Error does not delete local data; next sync recovers.
 t.ls.setItem(ck,JSON.stringify(R(['A','B','C','D','E'])));t.setFail(true);await t.run();
 assert.equal(t.node('header-sync-button').textContent,'☁ Pendiente');assert.equal(t.ls.getItem('calles_cloud_dirty_v1'),'1');
 assert.equal(JSON.parse(t.ls.getItem(ck)).done.length,5);t.setFail(false);await t.run();
 assert.equal(JSON.parse(t.row().payload.values[ck]).done.length,5);
 // Identical snapshot, different outer key order: no redundant upload.
 const before=t.writes();const reverse=Object.fromEntries(Object.entries(t.row().payload.values).reverse());
 t.replace({version:1,values:reverse});await t.run();assert.equal(t.writes(),before);
 assert.equal(JSON.parse(t.ls.getItem(jk)).X.ok,10);
 assert.equal(JSON.parse(t.ls.getItem(p+'IMAGES_Tudón')).A.data,image);
 // Old installations without the optional delta function keep atomic full PATCH fallback.
 t.rpcError('PGRST202');t.ls.setItem(p+'EXIT_COUNT_Tudón','9');mark=t.transfers.length;await t.run();
 assert.deepEqual(t.transfers.slice(mark).map(x=>x.kind),['meta','delta','upload']);
 assert.equal(t.row().payload.values[p+'EXIT_COUNT_Tudón'],'9');
 // Unknown/permission errors never silently downgrade a potentially ambiguous write.
 t.restart();t.rpcError('42501');t.ls.setItem(p+'EXIT_COUNT_Tudón','10');mark=t.transfers.length;await t.run();
 assert.deepEqual(t.transfers.slice(mark).map(x=>x.kind),['meta','delta']);
 assert.equal(t.row().payload.values[p+'EXIT_COUNT_Tudón'],'9');
 assert.equal(t.ls.getItem('calles_cloud_dirty_v1'),'1');
 t.rpcError(null);await t.run();assert.equal(t.row().payload.values[p+'EXIT_COUNT_Tudón'],'10');
 // Legacy baseline with no verified revision requests a full snapshot once.
 const oldBase=JSON.parse(t.ls.getItem('calles_cloud_base_v1'));delete oldBase.cloudUpdatedAt;
 t.ls.setItem('calles_cloud_base_v1',JSON.stringify(oldBase));t.restart();mark=t.transfers.length;await t.run();
 assert.deepEqual(t.transfers.slice(mark).map(x=>x.kind),['full']);
 assert(!sync.includes('location.reload()'));
 // Verify hook with actual extracted UI code: updates model while retaining current answer.
 const h=html.slice(html.indexOf('window.refreshAfterCloudSync ='),html.indexOf('// Start on user select screen'));
 const note={value:'draft'},ui={current:'Tudón',rendered:0};let viewStore={A:{nota:'old'}};
 const x={window:{},Set,OVR_KEY:p+'OVERRIDES',DELETED_KEY:p+'DELETED',STREET_OVERRIDES_KEY:p+'STREET_OVERRIDES',ADDED_STREETS_KEY:p+'ADDED_STREETS',CURRENT_USER:'Tudón',
  store:viewStore,queue:[{calle:'A'}],qIndex:0,currentZone:'consolidacion',persistentAllQueueActive:false,cloudConsolidationQueueChanged:false,
  getLSKey:()=>pk,loadStorage:()=>({A:{nota:'remote',ok:12}}),consolidationKey:()=>ck,
  document:{getElementById:()=>note,querySelector:()=>({dataset:{zone:'consolidacion'}})},
  updateNoteFlag(){},renderConsolidation(){ui.rendered++},renderMastery(){ui.rendered++}
 };vm.createContext(x);vm.runInContext(h,x);x.window.refreshAfterCloudSync([pk,ck]);
 assert.equal(x.CURRENT_USER,'Tudón');assert.equal(x.qIndex,0);assert.equal(note.value,'draft');assert.equal(x.store.A.ok,12);assert.equal(x.cloudConsolidationQueueChanged,true);assert.equal(ui.rendered,2);
 console.log('PASS: sync no reload, two-device merge, revision race, changes during reads/writes, offline retry, no redundant upload, progress/images/profile retained, UI and unsaved draft preserved.');
})().catch(err=>{console.error(err);process.exit(1)});
