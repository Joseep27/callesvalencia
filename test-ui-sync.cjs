// npm install --prefix /tmp/callesval-test jsdom
// NODE_PATH=/tmp/callesval-test/node_modules node test-ui-sync.cjs
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const html=fs.readFileSync('index.html','utf8');
const dom=new JSDOM(html,{url:'https://test.invalid/callesvalencia/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window,c=dom.getInternalVMContext(),d=w.document;
w.alert=msg=>{throw Error(msg)};
const run=s=>vm.runInContext(s,c),p='quiz_calles_vlc_v2_',ck=p+'CONSOLIDATION_Tudón',pk=p+'Tudón',jk=p+'Josep';
const S=values=>({version:1,values:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)]))});
let row=null,rev=0,writes=0,conflict=null,fail=false;const transfers=[];
const replace=v=>{row={payload:structuredClone(v),updated_at:String(++rev)}};
w.mockSupabase={auth:{getSession:async()=>({data:{session:{user:{id:'fake',email:'test@example.invalid'}}},error:null})},
 rpc(name,args){assert.equal(name,'save_calles_sync_delta');return {async maybeSingle(){
  transfers.push('delta');if(conflict){replace(conflict);conflict=null;}
  if(args.expected_updated_at!==row?.updated_at)return {data:null,error:{code:'40001'}};
  const next=structuredClone(row.payload);for(const key of args.removed_keys)delete next.values[key];Object.assign(next.values,args.changed_values);replace(next);writes++;return {data:{updated_at:row.updated_at},error:null};
 }}},
 from(){let op='read',payload,where={},fields;const q={select(f){fields=f;return q},update(d){op='update';payload=d.payload;return q},insert(d){op='insert';payload=d.payload;return q},eq(k,v){where[k]=v;return q},maybeSingle(){return go()},single(){return go()}};
 async function go(){if(op==='read'){if(fail)throw Error('offline');transfers.push(fields==='updated_at'?'meta':'full');return {data:structuredClone(fields==='updated_at'&&row?{updated_at:row.updated_at}:row),error:null}}
 if(conflict){replace(conflict);conflict=null}if(op==='update'&&where.updated_at!==row?.updated_at)return {data:null,error:null};
 if(op==='insert'&&row)return {data:null,error:{code:'23505'}};replace(payload);writes++;return {data:{updated_at:row.updated_at},error:null}}
 return q;}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(check){for(let i=0;i<80;i++){if(check())return;await sleep(50)}throw Error('timeout '+d.getElementById('header-sync-button').textContent)}
const click=s=>{const e=d.querySelector(s);assert(e,s);e.click()};
const synched=()=>d.getElementById('header-sync-button').textContent.includes('Sincronizado');
const question=()=>d.getElementById('calle-nombre').textContent;
function answer(){const [a,b]=run('validAnswersForQuestion(queue[qIndex])[0]');d.getElementById('sel-primero').value=a;d.getElementById('sel-apoyo').value=b;click('#btn-check')}
(async()=>{
 run(fs.readFileSync('image-notes.js','utf8'));
 for(const script of d.querySelectorAll('script:not([src])'))run(script.textContent);
 const streets=run('uniqueStreetEntries(activeEntries()).slice(0,5).map(e=>e.calle)');
 const learned=Object.fromEntries(streets.map(x=>[x,{ok:10,fail:0,streak:5,aprendida:true,manual:false,nota:'',porGrupo:{},recent:[]}]));
 const round={version:1,round:1,order:streets,done:[],skipped:[],days:{},target:50};
 replace(S({[pk]:learned,[ck]:round,[jk]:{[streets[0]]:learned[streets[0]]}}));
 const sync=fs.readFileSync('sync.js','utf8').replace(/^import .*?;\n/,'').replace(/const supabase = createClient\([\s\S]*?\n\);/,'const supabase=window.mockSupabase;');
 await run('(async()=>{'+sync+'\n})()');
 click('.user-btn[data-user="Tudón"]');click('.tab[data-zone="consolidacion"]');assert.equal(question(),streets[0]);
 const remote=structuredClone(row.payload);const other={...round,done:[streets[1]]};remote.values[ck]=JSON.stringify(other);replace(remote);
 answer();await wait(()=>synched() && JSON.parse(row.payload.values[ck]).done.length===2);
 assert.equal(run('CURRENT_USER'),'Tudón');assert.equal(run('currentZone'),'consolidacion');assert.equal(d.getElementById('app').style.display,'block');assert(d.getElementById('btn-check').textContent.startsWith('Siguiente'));
 assert.deepEqual(new Set(JSON.parse(w.localStorage.getItem(ck)).done),new Set(streets.slice(0,2)));
 click('#btn-check');assert.equal(question(),streets[2]);
 fail=true;answer();await wait(()=>d.getElementById('header-sync-button').textContent.includes('Pendiente'));
 assert(JSON.parse(w.localStorage.getItem(ck)).done.includes(streets[2]));
 fail=false;click('#sync-now');await wait(synched);assert(JSON.parse(row.payload.values[ck]).done.includes(streets[2]));
 click('#btn-check');assert.equal(question(),streets[3]);
 conflict=structuredClone(row.payload);const next=JSON.parse(conflict.values[ck]);next.done.push(streets[4]);conflict.values[ck]=JSON.stringify(next);
 answer();await wait(()=>synched() && JSON.parse(row.payload.values[ck]).done.length===5);assert.deepEqual(new Set(JSON.parse(row.payload.values[ck]).done),new Set(streets));assert.equal(run('CURRENT_USER'),'Tudón');
 for(const zone of ['todas','no-aprendidas','repaso','norte','central','oeste','campanar','saler','stats','historial','consolidacion']){
  click('.tab[data-zone="'+zone+'"]');assert.equal(d.getElementById('app').style.display,'block');
 }
 click('#switch-user-btn');click('.user-btn[data-user="Josep"]');click('.tab[data-zone="plan"]');assert.equal(run('CURRENT_USER'),'Josep');assert.equal(d.getElementById('study-plan').style.display,'block');
 await sleep(2700);await wait(synched);const before=writes,mark=transfers.length;click('#sync-now');await wait(synched);assert.equal(writes,before);assert.deepEqual(transfers.slice(mark),['meta']);
 console.log('PASS: full DOM quiz, both profiles, all tabs, consolidation feedback maintained, conflict retry, offline recovery, no redundant upload');dom.window.close();
})().catch(err=>{console.error(err);dom.window.close();process.exitCode=1});
