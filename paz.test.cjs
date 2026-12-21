// Run against a local Firestore emulator on 127.0.0.1:8189.
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
const fs=require('node:fs'),sdk=require('firebase/firestore'),{JSDOM}=require('jsdom'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const block=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const code=block('const datosIniciales =','\n};')+'\n};\n'+html.match(/^const esc=.*$/m)[0]+
  '\nconst $=id=>document.getElementById(id);\n'+block('const pzCriteria =','</script>')+
  '\nreturn {startP,pzId,pzNames,pzGet,pzDirty,conflicts,quickP,pick,commit,flagP,pzSave,pzBlank,pzKey,restoreP,init:x=>{api=x},backup:()=>backupDone=true};';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let i=0;i<150;i++){if(f())return;await sleep(80)}throw Error('Timeout '+f)}
async function run(){
 const env=await initializeTestEnvironment({projectId:'demo-hca',firestore:{host:'127.0.0.1',port:8189,rules:fs.readFileSync('paz.rules','utf8')}});
 await env.clearFirestore();
 function session(uid){
   const {window:w}=new JSDOM(html,{url:'https://example.test'});
   const nav={onLine:true};
   const p=new Function('window','document','localStorage','navigator','innerWidth','confirm',code)(w,w.document,w.localStorage,nav,1200,()=>true);
   const db=env.authenticatedContext(uid).firestore();
   p.init({...sdk,db});
   return {...p,db,w,nav,login:()=>p.startP({uid}),text:id=>w.document.getElementById(id).textContent};
 }
 const a=session('a'), b=session('b'),[n,m]=a.pzNames, id=a.pzId(n);
 await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   await sdk.setDoc(sdk.doc(db,'pazAccesos/a'),{coordinacion:true});
   await sdk.setDoc(sdk.doc(db,'pazAccesos/b'),{expediente:id});
 });
 await Promise.all([a.login(),b.login()]);
 await until(()=>a.text('pzStatus').includes('🟢')&&b.text('pzStatus').includes('🟢'));
 assert.equal(b.text('pcnt'),'1');
 const ref=(s,k)=>sdk.doc(s.db,'checklistIntegral',s.pzId(k));
 assert.equal((await sdk.getDocFromServer(ref(a,n))).exists(),false);
 await assertFails(sdk.setDoc(ref(b,n),a.pzBlank()));
 await assertFails(sdk.getDocFromServer(ref(b,m)));
 await assertFails(sdk.setDoc(sdk.doc(b.db,'pazAccesos/b'),{coordinacion:true}));
 console.log('OK access and no empty writes');
 a.quickP(0,'ok');
 await until(()=>b.text('profile').includes('1 de 14'));
 for(let i=1;i<7;i++)a.quickP(i,'ok');
 a.pzGet(n).items[0].obs='Revisado';a.commit();a.pick(1);a.quickP(2,'ok');
 await until(()=>b.text('profile').includes('50%')&&b.text('pzRows').includes('Revisado')&&!a.pzDirty.size);
 a.pick(0);assert.match(a.text('profile'),/50%/);
 assert.equal((await sdk.getDocFromServer(ref(a,m))).data().items[2].state,'ok');
 const guest=env.unauthenticatedContext().firestore();
 await assertFails(sdk.getDocFromServer(sdk.doc(guest,'checklistIntegral',id)));
 await assertFails(sdk.setDoc(sdk.doc(guest,'checklistIntegral',id),a.pzBlank()));
 const summary=sdk.doc(guest,'pazResumenQ12026',id);
 await assertFails(sdk.setDoc(summary,{nombre:n,porcentaje:0,aprobados:0}));
 const val=(await sdk.getDocFromServer(summary)).data();
 assert.deepEqual(val,{nombre:n,porcentaje:50,aprobados:7,estados:[...Array(7).fill('ok'),...Array(7).fill('sr')],indicaciones:Array(14).fill(0)});
 const adminSummary=sdk.doc(a.db,'pazResumenQ12026',id);
 await assertFails(sdk.setDoc(adminSummary,{...val,indicaciones:Array(14).fill('texto privado')}));
 await assertFails(sdk.setDoc(adminSummary,{...val,obs:'privado'}));
 await assertFails(sdk.setDoc(adminSummary,{...val,estados:Array(14).fill('texto privado')}));
 console.log('OK public read only');
 console.log('OK realtime, observations, 50%, switching');
 await b.startP(null);const c=session('b');await c.login();await until(()=>c.text('profile').includes('50%'));
 await sdk.disableNetwork(a.db);a.nav.onLine=false;await sleep(300);
 a.quickP(7,'ok');await sleep(650);assert(a.pzDirty.has(n));
 a.nav.onLine=true;await sdk.enableNetwork(a.db);a.w.dispatchEvent(new a.w.Event('online'));
 await until(()=>c.text('profile').includes('8 de 14')&&!a.pzDirty.size);
 console.log('OK reopen and offline');
 const other=session('a');await other.login();await until(()=>other.text('profile').includes('8 de 14'));
 other.nav.onLine=false;other.quickP(8,'ok');a.quickP(9,'ok');
 await until(()=>other.conflicts[n]&&c.text('profile').includes('9 de 14'));
 other.nav.onLine=true;other.pzSave();await sleep(700);
 assert.equal(c.pzGet(n).items[8].state,'sr');assert.equal(c.pzGet(n).items[9].state,'ok');
 const old=session('a'),d=a.pzBlank(),third=a.pzNames[2];d.items[0].state='ok';
 const raw=JSON.stringify({data:{[third]:d,[n]:d},dirty:[third,n]});
 old.w.localStorage.setItem(a.pzKey,raw);await old.login();await until(()=>old.text('pzStatus').includes('por recuperar')&&old.text('metrics').includes('Por corregir'));
 old.restoreP();assert(!old.pzDirty.size);old.backup();old.restoreP();
 await until(()=>old.conflicts[n]&&!old.pzDirty.has(third));
 assert.equal(old.w.localStorage.getItem(a.pzKey),raw);
 assert.equal((await sdk.getDocFromServer(ref(a,third))).data().items[0].state,'ok');
 console.log('OK stale conflict, legacy backup gate and recovery');
 await env.cleanup();
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
