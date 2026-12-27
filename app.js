'use strict';
{
const $=i=>document.getElementById(i), $$=(q,r=document)=>[...r.querySelectorAll(q)];
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,9);
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const FIELDS=['title','fore','body','after','memo'];
const pick=e=>Object.fromEntries(FIELDS.map(f=>[f,e[f]||'']));
const same=(a,b)=>FIELDS.every(f=>(a[f]||'')===(b[f]||''));
const when=t=>new Date(t).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const num=n=>n.toLocaleString('ja-JP');

/* ── 端末内の保存（IndexedDB） ─────────────────── */
let db=null;
const openDb=()=>new Promise((ok,ng)=>{const r=indexedDB.open('web-novel-editor',1);
  r.onupgradeneeded=()=>{const d=r.result;for(const s of['works','eps','chars'])d.createObjectStore(s,{keyPath:'id'});
    d.createObjectStore('vers',{keyPath:'id'}).createIndex('ep','ep');d.createObjectStore('kv',{keyPath:'id'})};
  r.onsuccess=()=>{r.result.onversionchange=()=>r.result.close();ok(r.result)};r.onerror=()=>ng(r.error);r.onblocked=()=>ng(new Error('blocked'))});
let writes=0;
const tx=(stores,mode,run)=>new Promise((ok,ng)=>{if(mode==='readwrite')writes++;if(!db)return ng(new Error('保存領域がありません'));
  const t=db.transaction(stores,mode,{durability:'strict'}),out={};run(t,out);
  t.oncomplete=()=>ok(out.v);t.onabort=t.onerror=()=>ng(t.error||new Error('保存に失敗しました'))});
const all=s=>tx([s],'readonly',(t,o)=>{t.objectStore(s).getAll().onsuccess=e=>o.v=e.target.result});
const put=(s,...xs)=>tx([s],'readwrite',t=>xs.forEach(x=>t.objectStore(s).put(x)));
const versOf=ep=>tx(['vers'],'readonly',(t,o)=>{t.objectStore('vers').index('ep').getAll(ep).onsuccess=e=>o.v=e.target.result}).then(v=>v.sort((a,b)=>b.time-a.time));

const S={works:new Map,eps:new Map,chars:new Map};
let set={font:'serif',size:'17',lh:'2',width:'phone',kb:'0.565',memo:'open',work:null,ep:null,seeded:false,backup:0};
const saveSet=()=>put('kv',{id:'set',...set}).catch(()=>{});
const loadAll=async()=>{for(const s in S)S[s]=new Map((await all(s)).map(x=>[x.id,x]))};
const work=()=>S.works.get(set.work), epsOf=w=>[...S.eps.values()].filter(e=>e.work===w&&!e.deleted).sort((a,b)=>a.order-b.order);
const charsOf=w=>[...S.chars.values()].filter(c=>c.work===w&&!c.deleted);

/* ── ルビと文字数 ───────────────────────────── */
const RUBY=/[｜|]([^｜|《》\n]+)《([^《》\n]+)》|([\u3400-\u9fff々〆ヶ]+)《([^《》\n]+)》/g;
const plain=s=>s.replace(RUBY,(m,a,b,c)=>a||c);
const len=s=>[...plain(s||'').replace(/\s/g,'')].length;

/* ── 自動保存 ───────────────────────────────── */
let ep=null,field='body',dirty=false,timer=0,chain=Promise.resolve(),stamp=0,lastVer={time:0,data:null};
const state=(t,bad)=>{$('state').textContent=t;$('state').classList.toggle('bad',!!bad)};
// 直前の入力は同期的にも控える。保存前にアプリが落ちても次回の起動で拾う
const journal=()=>{try{localStorage.setItem('wne-draft',JSON.stringify({id:ep.id,rev:ep.rev,time:Date.now(),...pick(ep)}))}catch{}};
const clearJournal=()=>{try{localStorage.removeItem('wne-draft')}catch{}};
const verRow=(e,kind,time=Date.now())=>({id:uid(),ep:e.id,time,kind,...pick(e)});
const touch=()=>{dirty=true;stamp++;ep.updated=Date.now();journal();state('入力中');clearTimeout(timer);timer=setTimeout(save,450)};
const save=(kind='')=>{clearTimeout(timer);const force=typeof kind==='string'&&kind;
  return chain=chain.then(async()=>{
    if(!ep)return;const me=ep,mine=stamp,wasDirty=dirty;
    const makeVer=(force||Date.now()-lastVer.time>18e4)&&!(lastVer.data&&same(lastVer.data,me))&&FIELDS.some(f=>me[f]);
    if(!wasDirty&&!makeVer)return;
    const next={...me,rev:(me.rev||0)+1},ver=makeVer?verRow(me,force||'自動'):null;
    try{
      await tx(['eps','vers'],'readwrite',t=>{const E=t.objectStore('eps'),V=t.objectStore('vers');
        E.get(me.id).onsuccess=e=>{const cur=e.target.result;
          // 別のタブが先に書いていたら、上書きする前にそちらも版として残す
          if(cur&&(cur.rev||0)!==(me.rev||0)&&!same(cur,me)){V.put(verRow(cur,'別の画面での編集',Date.now()-1));next.rev=(cur.rev||0)+1}
          if(wasDirty)E.put(next);if(ver)V.put(ver)}});
      if(wasDirty)me.rev=next.rev;if(ver&&me===ep)lastVer={time:ver.time,data:pick(ver)};
      if(mine===stamp){dirty=false;clearJournal()}
      state('保存済み '+new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}));
    }catch(err){state('保存できません',true);$('nostore').hidden=false}
  })};
const recover=async()=>{let j;try{j=JSON.parse(localStorage.getItem('wne-draft'))}catch{}
  const e=j&&S.eps.get(j.id);if(!e){return}
  if(!same(e,j)){await put('vers',verRow(e,'復旧する前'));Object.assign(e,pick(j),{rev:(e.rev||0)+1,updated:j.time});await put('eps',e);toast('前回保存しきれなかった入力を復旧しました')}
  clearJournal()};

/* ── 画面の切り替え（端末の戻るボタンが効くようにハッシュを使う） ── */
let shown='';
const framed=(()=>{try{return self!==top}catch{return true}})();
// 階層：一覧0 → 編集1 → 確認・人物など2。戻るボタンを押すと必ず1つ上へ行くよう、履歴も階層どおりに積む
const LV={home:0,edit:1,episodes:2,support:2,preview:2,history:2,person:2};
const go=h=>{const url='#'+h;
  if(framed){if(location.hash!==url){shown=url;location.hash=h}}
  else{const d=history.state?.d??LV[location.hash.slice(1)]??0,to=LV[h];
    if(to>d)history.pushState({d:to},'',url);else if(to===d)history.replaceState({d},'',url);else{shown=url;history.go(to-d)}}
  route(h)};
const route=want=>{let h=want||location.hash.slice(1)||'home';
  if(!['home','edit','episodes','support','preview','history','person'].includes(h))h='home';
  if(h!=='home'&&!ep)h='home';if(h==='person'&&!editing)h='edit';
  const v=h==='episodes'||h==='support'?'edit':h;
  $$('.view').forEach(x=>x.classList.toggle('on',x.id===v));
  const E=$('edit');E.classList.toggle('p-left',h==='episodes');E.classList.toggle('p-right',h==='support');$('shade').hidden=!(h==='episodes'||h==='support');
  if($('dlg').open)$('dlg').close();
  if(v==='home'){resume=false;save('話を閉じた');drawHome()}
  if(v==='edit'){drawEps();drawSide();if(resume){resume=false;comeBack()}}
  if(v==='preview')drawPreview();if(v==='history')drawHistory();fit()};
// 編集から戻ったら、同じ位置で続きを書けるようにする
const back=()=>{const w=resume===true;go('edit');if(w)$('ta').focus()};

/* ── お知らせとダイアログ ─────────────────────── */
let tt=0;const toast=(msg,label,fn)=>{const t=$('toast');t.replaceChildren(msg);if(label)t.append(el('button',{textContent:label,onclick:()=>{t.hidden=true;fn()}}));t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,label?8000:3000)};
const dialog=(title,body,acts)=>{const d=$('dlg');d.replaceChildren(el('h2',{textContent:title}),...body,el('div',{className:'acts'},...acts.map(([t,fn,main])=>el('button',{textContent:t,className:main?'main':'',onclick:()=>{d.close();fn&&fn()}}))));if(!d.open)d.showModal();return d};
const ask=(title,label,value,ok,yes='決定',hint='')=>{const i=el('input',{id:'askInput',value,autocomplete:'off',placeholder:hint});const done=()=>ok(i.value.trim());
  i.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('dlg').close();done()}};dialog(title,[el('label',{},label,i)],[[yes,done,1],['やめる']]);i.focus();i.select()};

/* ── 作品一覧 ───────────────────────────────── */
const newEpObj=(w,title='')=>({id:uid(),work:w,order:Math.max(0,...epsOf(w).map(e=>e.order))+1,title,fore:'',body:'',after:'',memo:'',goal:2000,updated:Date.now(),rev:1});
const drawHome=()=>{
  const ws=[...S.works.values()].filter(w=>!w.deleted).map(w=>{const es=epsOf(w.id);return{w,es,t:Math.max(w.updated||0,...es.map(e=>e.updated))}}).sort((a,b)=>b.t-a.t);
  $('works').replaceChildren(...ws.map(({w,es,t})=>el('div',{className:'work',oncontextmenu:e=>{e.preventDefault();workMenu(w)}},el('button',{className:'open',onclick:()=>openWork(w.id)},el('strong',{textContent:w.title||'無題の作品'}),el('span',{className:'sub',textContent:`全${es.length}話　${num(es.reduce((n,e)=>n+len(e.body),0))}文字　${when(t)}に編集`})),el('button',{className:'more',ariaLabel:`${w.title||'無題の作品'}の操作`,innerHTML:'<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="4" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="10" cy="16" r="1.7"/></svg>',onclick:()=>workMenu(w)}))));
  if(!ws.length)$('works').append(el('p',{className:'sub',textContent:'まだ作品がありません。上のボタンからすぐ書き始められます。'}));
  const bl=ws.filter(({w})=>blank(w)).length;$('tidy').hidden=bl<2;$('tidy').textContent=`空の作品${bl}件をまとめて片づける`;
  $('bkInfo').textContent=(set.backup?`最後に書き出した日時：${when(set.backup)}。`:'まだ一度も書き出していません。')+'ブラウザのデータを消すと原稿も消えるので、ときどき書き出してください。';
  const dead=trashed();
  $('trashBox').hidden=!dead.length;
  $('trash').replaceChildren(...dead.map(([s,x,t])=>el('div',{className:'row'},el('span',{className:'grow'},t,el('span',{className:'sub',textContent:`　あと${Math.max(1,Math.ceil((x.deleted+KEEP-Date.now())/864e5))}日`})),el('button',{textContent:'元に戻す',onclick:async()=>{await setDeleted(s,x,0);drawHome()}}))));
};
const KEEP=30*864e5;
const trashed=()=>[...[...S.works.values()].filter(w=>w.deleted).map(w=>['works',w,w.title||'無題の作品']),...[...S.eps.values()].filter(e=>e.deleted&&S.works.get(e.work)&&!S.works.get(e.work).deleted).map(e=>['eps',e,`${S.works.get(e.work).title||'無題の作品'}：${e.title||'無題の話'}`])];
// 完全に削除する。作品なら話・人物・過去の版まで、まとめて1回の処理で消す
const purge=async list=>{const W=new Set(list.filter(([s])=>s==='works').map(([,x])=>x.id)),E=[...S.eps.values()].filter(e=>W.has(e.work)||list.some(([s,x])=>s==='eps'&&x.id===e.id)).map(e=>e.id),C=[...S.chars.values()].filter(c=>W.has(c.work)||list.some(([s,x])=>s==='chars'&&x.id===c.id)).map(c=>c.id);
  await tx(['works','eps','chars','vers'],'readwrite',t=>{for(const[s,ids]of[['works',W],['eps',E],['chars',C]])ids.forEach(i=>t.objectStore(s).delete(i));
    const V=t.objectStore('vers');E.forEach(i=>V.index('ep').getAllKeys(i).onsuccess=e=>e.target.result.forEach(k=>V.delete(k)))});
  W.forEach(i=>S.works.delete(i));E.forEach(i=>{S.eps.delete(i);delete POS[i]});C.forEach(i=>S.chars.delete(i));if(ep&&!S.eps.has(ep.id))ep=null;
  try{localStorage.setItem('wne-pos',JSON.stringify(POS))}catch{}};
const purgeOld=async()=>{const old=x=>x.deleted&&Date.now()-x.deleted>KEEP,shown=trashed().filter(([,x])=>old(x));
  await purge([...shown,...[...S.chars.values()].filter(old).map(c=>['chars',c])]);if(shown.length)toast(`30日たった${shown.length}件を、ごみ箱から削除しました`)};
$('emptyTrash').onclick=()=>{const list=trashed();const d=dialog('ごみ箱を空にしますか？',[el('p',{textContent:`${list.length}件を今すぐ完全に削除します。過去の版も一緒に消え、元には戻せません。`}),el('p',{className:'sub',textContent:'そのままにしておくと、入れてから30日で自動的に削除されます。'})],[['やめる',null,1],['完全に削除する',async()=>{try{await purge(list);drawHome();toast(`${list.length}件を削除しました`)}catch{toast('削除できませんでした')}}]]);d.querySelector('.acts').lastChild.className='danger'};
const setDeleted=async(s,x,v)=>{x.deleted=v;if(s==='eps')x.rev=(x.rev||0)+1;try{await put(s,x)}catch{state('保存できません',true)}};
const openWork=async id=>{let es=epsOf(id);if(!es.length){const e=newEpObj(id);S.eps.set(e.id,e);await put('eps',e).catch(()=>{});es=[e]}
  const last=S.works.get(id).last;set.work=id;$('find').value='';await openEp((es.find(e=>e.id===last)||es[0]).id);go('edit')};
const openEp=async(id,hit)=>{
  if(ep&&ep.id!==id){remember();await save('話を切り替えた')}
  ep=S.eps.get(id);set.ep=id;set.work=ep.work;field='body';lastVer={time:0,data:null};
  try{const v=(await versOf(id))[0];if(v)lastVer={time:v.time,data:pick(v)}}catch{}
  if(!(lastVer.data&&same(lastVer.data,ep)))await save('開いたとき');
  lastVer.time=Date.now();
  const w=work();w.last=id;put('works',w).catch(()=>{});saveSet();fillEditor();state('保存済み');if(hit==null)resume='open';
  if(hit!=null)jump('body',hit[0],hit[1])};
// 話ごとに、最後に書いていた欄とカーソルの位置を覚えておく
let POS={},resume=false;try{POS=JSON.parse(localStorage.getItem('wne-pos'))||{}}catch{}
const remember=()=>{const t=$('ta');if(!ep||!$('edit').classList.contains('on'))return;POS[ep.id]={f:field,a:t.selectionStart,z:t.selectionEnd,y:t.scrollTop};try{localStorage.setItem('wne-pos',JSON.stringify(POS))}catch{}};
const comeBack=()=>{const p=POS[ep?.id],t=$('ta');if(!p||!['fore','body','after'].includes(p.f))return;if(p.f!==field)setField(p.f);t.setSelectionRange(p.a,p.z);t.scrollTop=p.y};
const fillEditor=()=>{const w=work();$('workName').textContent=w.title||'無題の作品';$('epNo').firstChild.textContent=`第${epsOf(set.work).indexOf(ep)+1}話`;$('epTitle').value=ep.title;$('memo').value=ep.memo||'';$('goal').value=ep.goal??2000;setField(field);$('ta').scrollTop=0;drawEps();drawSide()};
const setField=f=>{field=f;$('ta').value=ep[f]||'';$('ta').placeholder={fore:'前書き（空でもかまいません）',body:'ここから物語を書き始めましょう。',after:'後書き（空でもかまいません）'}[f];$$('#tabs button').forEach(b=>b.setAttribute('aria-selected',b.dataset.f===f));$('chip').hidden=true;drawCount()};
const jump=(f,i,n=0)=>{setField(f);const t=$('ta');requestAnimationFrame(()=>{t.focus();
  // 該当行が見える位置まで送る：同じ幅の控えで高さを測る
  const m=el('div',{textContent:t.value.slice(0,i)});m.style.cssText=`position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;width:${t.clientWidth}px;padding:16px 20px 0;font:${getComputedStyle(t).font}`;document.body.append(m);const y=m.scrollHeight;m.remove();
  t.setSelectionRange(i,i+n);t.scrollTop=Math.max(0,y-t.clientHeight/2)})};

/* ── エディタ ───────────────────────────────── */
const drawCount=()=>{const n=len(ep[field]);$('count').textContent=num(n)+'文字'};
const drawSide=()=>{const n=len(ep.body),g=+ep.goal||0;$('prog').textContent=g?`${num(n)} / ${num(g)}文字${n<g?`　あと${num(g-n)}文字`:'　達成しました'}`:`${num(n)}文字`;$('meter').style.width=(g?Math.min(100,n/g*100):0)+'%';
  $('people').replaceChildren(...charsOf(set.work).map(c=>el('button',{className:'person',onclick:()=>showChar(c)},el('strong',{textContent:c.name}),el('span',{className:'sub',textContent:c.first?`　一人称「${c.first}」`:''}))))};
const drawEps=()=>{const q=$('find').value.trim(),es=epsOf(set.work);
  $('eps').replaceChildren(...es.map((e,i)=>{let hits=0,at=-1;if(q){at=e.body.indexOf(q);for(let p=at;p>=0;p=e.body.indexOf(q,p+q.length))hits++;if(!hits&&!e.title.includes(q))return''}
    return el('div',{className:'ep'+(e===ep?' cur':'')},el('button',{onclick:async()=>{await openEp(e.id,at>=0?[at,q.length]:null);go('edit')}},el('span',{className:'sub',textContent:`第${i+1}話　${num(len(e.body))}文字${hits?`　${hits}件`:''}`}),el('strong',{textContent:e.title||'無題の話'})),el('button',{textContent:'操作',className:'sub',ariaLabel:`第${i+1}話の操作`,onclick:()=>epMenu(e,i,es)}))}).filter(Boolean));
  if(q&&!$('eps').children.length)$('eps').append(el('p',{className:'sub',textContent:'見つかりませんでした。'}));
  $('total').textContent=`全${es.length}話　合計${num(es.reduce((n,e)=>n+len(e.body),0))}文字`};
const swap=async(a,b)=>{[a.order,b.order]=[b.order,a.order];a.rev=(a.rev||0)+1;b.rev=(b.rev||0)+1;await put('eps',a,b).catch(()=>{});drawEps();$('epNo').firstChild.textContent=`第${epsOf(set.work).indexOf(ep)+1}話`};
const epMenu=(e,i,es)=>{const acts=[];if(i)acts.push(['上へ移動',()=>swap(e,es[i-1])]);if(i<es.length-1)acts.push(['下へ移動',()=>swap(e,es[i+1])]);
  acts.push(['ごみ箱に入れる',async()=>{await save('削除する前');await setDeleted('eps',e,Date.now());if(e===ep)await openWork(set.work);else drawEps();toast('ごみ箱に入れました','元に戻す',async()=>{await setDeleted('eps',e,0);drawEps()})}],['閉じる']);
  dialog(`第${i+1}話　${e.title||'無題の話'}`,[],acts)};
const insert=(s,b=0)=>{const t=$('ta');t.focus();if(!document.execCommand('insertText',false,s)){t.setRangeText(s,t.selectionStart,t.selectionEnd,'end');t.dispatchEvent(new Event('input'))}if(b)t.setSelectionRange(t.selectionStart-b,t.selectionStart-b)};
const sel=()=>{const t=$('ta');return[t.selectionStart,t.selectionEnd,t.value.slice(t.selectionStart,t.selectionEnd)]};
// 文字の大きさ。変えても、読んでいた場所がずれないようにする
const SIZES=[13,15,17,20,23,27,32];
const zoom=d=>{const t=$('ta'),at=t.scrollTop/t.scrollHeight,i=SIZES.findIndex(x=>x>=+set.size);set.size=String(SIZES[Math.max(0,Math.min(SIZES.length-1,i+d))]);$('chip').hidden=true;look();t.scrollTop=at*t.scrollHeight;saveSet()};
const KEYS={small(){zoom(-1)},big(){zoom(1)},
  ruby(){const[a,z,s]=sel();if(s.includes('\n'))return toast('ルビは1行の中で選んでください');
    const b=el('input',{id:'rbBase',value:s,autocomplete:'off'}),r=el('input',{id:'rbRead',autocomplete:'off'});
    const ok=()=>{if(!b.value||!r.value)return toast('文字とふりがなの両方を入れてください');const t=$('ta');t.focus();t.setSelectionRange(a,z);insert(`｜${b.value}《${r.value}》`)};
    r.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('dlg').close();ok()}};
    dialog('ルビを振る',[el('label',{},'ルビを振る文字（10文字まで）',b),el('label',{},'ふりがな（10文字まで）',r)],[['入れる',ok,1],['やめる']]);(s?r:b).focus()},
  dots(){const s=sel()[2];if(!s)return toast('傍点を付けたい文字を選んでから押してください');insert([...s].map(c=>/\s/.test(c)?c:`｜${c}《・》`).join(''))},
  quote(){const s=sel()[2];insert(`「${s}」`,s?0:1)},
  syms(){$('syms').hidden=!$('syms').hidden},
  undo(){$('ta').focus();document.execCommand('undo')},redo(){$('ta').focus();document.execCommand('redo')}};
$('syms').append(...['……','――','　','『』','（）','【】','〈〉','！？','！！','？','◇','◆','＊','♪','→'].map(s=>el('button',{textContent:s==='　'?'全角空白':s,onclick:()=>insert(s,/^[『（【〈]/.test(s)?1:0)})));
$('ta').addEventListener('input',()=>{ep[field]=$('ta').value;touch();drawCount();$('chip').hidden=true;try{navigator.storage?.persist?.().catch(()=>{})}catch{}});
$('ta').addEventListener('blur',()=>{remember();drawSide();drawEps()});
$('epTitle').addEventListener('input',()=>{ep.title=$('epTitle').value;touch()});
$('memo').addEventListener('input',()=>{ep.memo=$('memo').value;touch()});
$('goal').addEventListener('input',()=>{ep.goal=Math.max(0,+$('goal').value||0);touch();drawSide()});
$('bar').addEventListener('pointerdown',e=>{if(e.target.dataset.k)e.preventDefault()});$('syms').addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')e.preventDefault()});
$('bar').addEventListener('click',e=>KEYS[e.target.dataset.k]?.());

/* ── 本文中の名前から人物メモを出す ─────────────── */
const nameAt=(s,p)=>{let hit=null,n=0;for(const c of charsOf(set.work))for(const w of[c.name,...(c.alias||'').split(/[、,，\s]+/)])if(w&&w.length>n){for(let i=Math.max(0,p-w.length);i<=p;i++)if(s.startsWith(w,i)){hit=c;n=w.length;break}}return hit};
let memoOf=null,spot=0;
const lookup=ev=>{const t=$('ta'),c=t.selectionStart===t.selectionEnd?nameAt(t.value,t.selectionStart):null;$('chip').hidden=!c;memoOf=c;if(!c)return;
  spot=ev?.clientY?ev.clientY-t.getBoundingClientRect().top:0;drawMemo()};
// 1行だけの表示と、全部の表示。どちらにしたかは次に出すときも引き継ぐ
const drawMemo=()=>{const c=memoOf,open=set.memo==='open',m=$('chipMain');$('chip').classList.toggle('open',open);$('chip').scrollTop=0;m.setAttribute('aria-expanded',open);m.children[0].textContent=c.name;
  const first=c.first&&`一人称「${c.first}」`;m.children[1].textContent=open?[first,c.tone&&`口調：${c.tone}`,c.note,c.alias&&`別名：${c.alias}`].filter(Boolean).join('\n'):[first,c.tone,c.note].filter(Boolean).join('　').replace(/\n/g,' ');place()};
$('chipMain').onclick=()=>{set.memo=set.memo==='open'?'min':'open';saveSet();drawMemo()};
$('chipEdit').onclick=()=>{remember();resume=true;$('chip').hidden=true;editChar(memoOf)};
// タップした行のすぐ上（入らなければ下）に、行の境目へそろえて出す
const place=()=>{const t=$('ta'),k=$('chip');if(k.hidden)return;k.style.maxHeight=t.clientHeight*.62+'px';const lh=parseFloat(getComputedStyle(t).lineHeight),h=k.offsetHeight,top=Math.floor((spot+t.scrollTop-16)/lh)*lh+16-t.scrollTop,up=top-h-2,down=top+lh+2;
  k.style.top=t.offsetTop+(up>=2?up:Math.max(2,Math.min(down,t.clientHeight-h-2)))+'px'};
// 書く場所が縮んだとき、タップした行が見える位置に残す
const keepSpot=()=>{const t=$('ta'),d=spot-(t.clientHeight-56);if(d>0){t.scrollTop+=d;spot-=d}place()};
$('ta').addEventListener('click',e=>{lookup(e);spot=e.clientY-$('ta').getBoundingClientRect().top});$('ta').addEventListener('keyup',e=>{if(/^(Arrow|Home|End)/.test(e.key))lookup()});
const showChar=c=>{const dl=el('dl');for(const[k,v]of[['別名',c.alias],['一人称',c.first],['口調',c.tone],['設定メモ',c.note]])if(v)dl.append(el('dt',{textContent:k}),el('dd',{textContent:v}));dialog(c.name,[dl],[['閉じる',null,1],['編集する',()=>editChar(c)]])};
let editing=null;
const editChar=c=>{editing=c||{id:uid(),work:set.work,name:'',alias:'',first:'',tone:'',note:''};for(const[i,k]of CF)$(i).value=editing[k]||'';$('cDel').hidden=!c;go('person');if(!c)$('cName').focus()};
const CF=[['cName','name'],['cAlias','alias'],['cFirst','first'],['cTone','tone'],['cNote','note']];
$('charForm').onsubmit=async e=>{e.preventDefault();if(!$('cName').value.trim())return toast('名前を入れてください');for(const[i,k]of CF)editing[k]=$(i).value.trim();try{await put('chars',editing);S.chars.set(editing.id,editing);toast('人物を保存しました');back()}catch{toast('保存できませんでした')}};
$('cDel').onclick=async()=>{const c=editing;await setDeleted('chars',c,Date.now());back();toast(`${c.name}を削除しました`,'元に戻す',async()=>{await setDeleted('chars',c,0);drawSide()})};

/* ── 投稿前の確認 ───────────────────────────── */
const paras=s=>s.split('\n').map(line=>{const p=el('p');let i=0;for(const m of line.matchAll(RUBY)){p.append(line.slice(i,m.index));p.append(el('ruby',{},m[1]||m[3],el('rt',{textContent:m[2]||m[4]})));i=m.index+m[0].length}p.append(line.slice(i));return p});
const check=e=>{const out=[],add=(t,f,i,n)=>out.push({t,f,i,n});
  if(!e.title.trim())add('タイトルが空です','title');
  if(!e.body.trim())add('本文が空です','body',0,0);else if(len(e.body)<200)add('本文が200文字未満です。なろうの下限に届かない可能性があります','body',e.body.length,0);
  for(const f of['fore','body','after']){const s=e[f]||'',name={fore:'前書き',body:'本文',after:'後書き'}[f];let pos=0;
    for(const line of s.split('\n')){
      const rest=line.replace(RUBY,m=>'\0'.repeat(m.length)),bad=rest.search(/[《》]/);
      if(bad>=0)add(`${name}：ルビの《 》が正しく閉じていないか、対象の文字がありません`,f,pos+bad,1);
      const bar=rest.search(/[｜]/);if(bar>=0&&bad<0)add(`${name}：ルビの記号「｜」だけが残っています`,f,pos+bar,1);
      for(const m of line.matchAll(RUBY)){if([...(m[1]||m[3])].length>10||[...(m[2]||m[4])].length>10)add(`${name}：ルビが10文字を超えています`,f,pos+m.index,m[0].length)}
      const dot=line.match(/(?<!…)…(?!…)/);if(dot)add(`${name}：三点リーダーが1つだけです（ふつうは「……」）`,f,pos+dot.index,1);
      pos+=line.length+1}
    const st=[];for(let i=0;i<s.length;i++){if(s[i]==='「')st.push(i);else if(s[i]==='」'&&st.pop()===undefined){add(`${name}：「 がない 」があります`,f,i,1);break}}
    if(st.length)add(`${name}：閉じていない「 があります`,f,st[0],1)}
  return out};
const drawPreview=()=>{const i=epsOf(set.work).indexOf(ep),pv=$('pv');pv.className=set.width;
  pv.replaceChildren(el('div',{className:'sub',textContent:`第${i+1}話`}),el('h2',{textContent:ep.title||'無題の話'}));
  if(ep.fore)pv.append(el('div',{className:'note'},...paras(ep.fore)));
  if(ep.body)pv.append(...paras(ep.body));else pv.append(el('p',{className:'sub',textContent:'本文はまだありません。'}));
  if(ep.after)pv.append(el('div',{className:'note a'},...paras(ep.after)));
  const cs=check(ep);
  $('checks').replaceChildren(...(cs.length?cs.slice(0,30).map(c=>el('div',{className:'chk'},el('div',{className:'bad',textContent:c.t}),el('button',{textContent:'直しに行く',onclick:()=>{go('edit');if(c.f==='title')setTimeout(()=>$('epTitle').focus(),50);else setTimeout(()=>jump(c.f,c.i,c.n),50)}}))):[el('p',{textContent:'問題は見つかりませんでした。誤字は見つけられないので、最後に一度読み返してください。'})]));
  if(cs.length>30)$('checks').append(el('p',{className:'sub',textContent:`ほかに${cs.length-30}件あります。`}));
  $('copies').replaceChildren(...[['title','タイトル'],['body','本文'],['fore','前書き'],['after','後書き']].map(([f,n])=>el('button',{textContent:n,className:f==='body'?'main':'',disabled:!ep[f],onclick:async()=>toast(await copy(ep[f])?`${n}をコピーしました`:'コピーできませんでした。エディタで全文を選んでコピーしてください')})));
  $$('.seg').forEach(g=>$$('button',g).forEach(b=>b.setAttribute('aria-pressed',set[g.dataset.s]===b.dataset.v)))};
const copy=async s=>{try{await navigator.clipboard.writeText(s);return true}catch{const t=el('textarea',{value:s});t.style.cssText='position:fixed;opacity:0';document.body.append(t);t.select();let ok=false;try{ok=document.execCommand('copy')}catch{}t.remove();return ok}};
$$('.seg').forEach(g=>g.onclick=e=>{if(e.target.dataset.v){set[g.dataset.s]=e.target.dataset.v;saveSet();look();fit();drawPreview()}});
const look=()=>{const r=document.documentElement.style;r.setProperty('--ed-font',set.font==='serif'?'"Hiragino Mincho ProN","Noto Serif JP","Noto Serif CJK JP","Yu Mincho",serif':'"Hiragino Sans","Noto Sans JP","Yu Gothic UI",sans-serif');r.setProperty('--ed-size',set.size+'px');r.setProperty('--ed-lh',set.lh);$('zoom').children[0].disabled=+set.size<=13;$('zoom').children[1].disabled=+set.size>=32};

/* ── 過去の版 ───────────────────────────────── */
const drawHistory=async()=>{await save('履歴を開いた');let vs=[];try{vs=await versOf(ep.id)}catch{}
  $('vers').replaceChildren(...vs.map((v,i)=>{const d=len(v.body)-(vs[i+1]?len(vs[i+1].body):0);return el('button',{onclick:()=>dialog(when(v.time),[el('p',{className:'sub',textContent:v.title||'無題の話'}),el('div',{id:'verText',textContent:v.body||'（本文なし）'})],[['この版に戻す',()=>restore(v),1],['閉じる']])},el('strong',{textContent:when(v.time)}),el('span',{className:'sub',textContent:`　${num(len(v.body))}文字（${d>=0?'+':''}${num(d)}）　${v.kind}`}))}));
  if(!vs.length)$('vers').append(el('p',{className:'sub',textContent:'まだ版がありません。書き始めると自動で残ります。'}))};
const restore=async v=>{await save('戻す前');Object.assign(ep,pick(v));touch();await save('版を戻した');fillEditor();go('edit');toast(`${when(v.time)}の版に戻しました`)};

/* ── バックアップ ───────────────────────────── */
let dl=null;if(window.claude?.use)claude.use('downloads').then(d=>dl=d).catch(()=>{});
const saveFile=async(name,text,type)=>{
  if(dl){try{await dl.save({filename:name,data:text});return'書き出しました'}catch(e){if(['declined','rate_limited'].includes(e?.code))throw e}}
  if(!framed){const u=URL.createObjectURL(new Blob([text],{type}));el('a',{href:u,download:name}).click();setTimeout(()=>URL.revokeObjectURL(u),1e4);return'書き出しました'}
  if(await copy(text))return'ここではファイルにできないため、内容をコピーしました。メモ帳などに貼って保存してください';throw new Error()};
const day=()=>{const d=new Date();return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
$('bkSave').onclick=async()=>{try{await save();const data={app:'web-novel-editor',version:1,time:Date.now(),works:[...S.works.values()],eps:[...S.eps.values()],chars:[...S.chars.values()],vers:db?await all('vers'):[]};
  const m=await saveFile(`novel-backup-${day()}.json`,JSON.stringify(data),'application/json');set.backup=Date.now();saveSet();drawHome();toast(m)}catch{toast('書き出しませんでした')}};
$('bkLoad').onclick=()=>$('bkFile').click();
$('bkFile').onchange=async()=>{const f=$('bkFile').files[0];$('bkFile').value='';if(!f)return;
  try{const d=JSON.parse(await f.text());if(d.app!=='web-novel-editor'||!Array.isArray(d.works)||!Array.isArray(d.eps))throw 0;
    // 今ある原稿は上書きせず、必ず別の作品として加える
    const str=v=>typeof v==='string'?v:'',n=v=>Number.isFinite(v)?v:0,W=new Map,E=new Map,titles=new Set([...S.works.values()].map(w=>w.title));
    const works=d.works.map(w=>{const id=uid();W.set(w.id,id);const t=str(w.title);return{id,title:titles.has(t)?t+'（復元）':t,updated:n(w.updated),deleted:w.deleted?Date.now():0}});
    const eps=d.eps.filter(e=>W.has(e.work)).map(e=>{const id=uid();E.set(e.id,id);const x={id,work:W.get(e.work),order:n(e.order),goal:n(e.goal),updated:n(e.updated),deleted:e.deleted?Date.now():0,rev:1};FIELDS.forEach(k=>x[k]=str(e[k]));return x});
    const chars=(d.chars||[]).filter(c=>W.has(c.work)).map(c=>({id:uid(),work:W.get(c.work),name:str(c.name),alias:str(c.alias),first:str(c.first),tone:str(c.tone),note:str(c.note),deleted:c.deleted?Date.now():0}));
    const vers=(d.vers||[]).filter(v=>E.has(v.ep)).map(v=>{const x={id:uid(),ep:E.get(v.ep),time:n(v.time),kind:str(v.kind)};FIELDS.forEach(k=>x[k]=str(v[k]));return x});
    await tx(['works','eps','chars','vers'],'readwrite',t=>{for(const[s,xs]of Object.entries({works,eps,chars,vers}))xs.forEach(x=>t.objectStore(s).put(x))});
    for(const[s,xs]of Object.entries({works,eps,chars}))xs.forEach(x=>S[s].set(x.id,x));drawHome();toast(`${works.length}作品を読み込みました`)
  }catch{toast('読み込めませんでした。このエディタで書き出したファイルを選んでください')}};
const exportTxt=async w=>{const t=epsOf(w.id).map((e,i)=>[`第${i+1}話　${e.title||'無題の話'}`,e.fore&&`【前書き】\n${e.fore}`,e.body,e.after&&`【後書き】\n${e.after}`].filter(Boolean).join('\n\n')).join('\n\n\n');try{toast(await saveFile(`${(w.title||'無題の作品').replace(/[\\/:*?"<>|]/g,'_')}.txt`,t,'text/plain'))}catch{toast('書き出しませんでした')}};

/* ── ボタン ─────────────────────────────────── */
// 何も書いていない無題の作品があれば、増やさずにそれを開く
const blank=w=>!w.deleted&&!w.title&&!charsOf(w.id).length&&epsOf(w.id).every(e=>FIELDS.every(f=>!e[f]));
$('tidy').onclick=async()=>{const xs=[...S.works.values()].filter(blank);for(const w of xs)await setDeleted('works',w,Date.now());if(ep&&xs.some(w=>w.id===ep.work))ep=null;drawHome();toast(`${xs.length}件をごみ箱に入れました`,'元に戻す',async()=>{for(const w of xs)await setDeleted('works',w,0);drawHome()})};
$('newWork').onclick=()=>ask('新しい作品','作品のタイトル','',async title=>{
  const w=[...S.works.values()].find(blank)||{id:uid()};Object.assign(w,{title,updated:Date.now()});S.works.set(w.id,w);await put('works',w).catch(()=>{});
  // 本文にいきなり入らず、前書きや話のタイトルが見える画面で止める
  await openWork(w.id)},'書き始める','空のままでも、あとで変えられます');
$('newEp').onclick=async()=>{const e=newEpObj(set.work);S.eps.set(e.id,e);await put('eps',e).catch(()=>{});$('find').value='';await openEp(e.id);go('edit');$('epTitle').focus()};
const rename=w=>ask('作品名を変える','作品名',w.title,async t=>{w.title=t;w.updated=Date.now();await put('works',w).catch(()=>toast('保存できませんでした'));if(w===work())$('workName').textContent=t||'無題の作品';if($('home').classList.contains('on'))drawHome()});
$('workBtn').onclick=()=>workMenu(work(),true);$('epNo').onclick=()=>go('episodes');
const workMenu=(w,inEdit)=>{
  const others=inEdit?[...S.works.values()].filter(x=>!x.deleted&&x!==w):[];
  const list=others.length?[el('p',{className:'sub',textContent:'ほかの作品に切り替える'}),...others.map(x=>el('button',{className:'person',textContent:x.title||'無題の作品',onclick:()=>{$('dlg').close();openWork(x.id)}}))]:[];
  dialog(w.title||'無題の作品',list,[['作品名を変える',()=>rename(w),1],['テキストで書き出す',()=>exportTxt(w)],['ごみ箱に入れる',async()=>{await save('削除する前');await setDeleted('works',w,Date.now());if(ep?.work===w.id)ep=null;go('home');toast('ごみ箱に入れました','元に戻す',async()=>{await setDeleted('works',w,0);drawHome()})}],['閉じる']])};
$('toHome').onclick=()=>go('home');$('toPreview').onclick=()=>{save();go('preview')};$('toHistory').onclick=()=>go('history');
$('openLeft').onclick=()=>go('episodes');$('openRight').onclick=()=>go('support');$('shade').onclick=back;$('newChar').onclick=()=>editChar();
$$('[data-back]').forEach(b=>b.onclick=back);$('find').oninput=drawEps;
$$('#tabs button').forEach(b=>b.onclick=()=>setField(b.dataset.f));
$('focusBtn').onclick=()=>{const on=$('edit').classList.toggle('focus');$('focusBtn').setAttribute('aria-pressed',on)};
addEventListener(framed?'hashchange':'popstate',()=>{if(!framed&&!history.state)history.replaceState({d:LV[location.hash.slice(1)]??0},'',location.hash||'#home');if(shown===location.hash){shown='';return}shown='';route()});
addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save('手動で保存')}});

/* ── キーボードが出たときの高さ ─────────────────── */
let typing=false,base=0;
const fit=()=>{const v=visualViewport,full=v&&v.scale===1?v.height:innerHeight,over=typing&&full>base*.8,h=over?Math.round(base*set.kb):full;$('wide').hidden=!over;document.documentElement.style.setProperty('--h',h+'px');$('edit').classList.toggle('kbd',h<520&&document.activeElement===$('ta'))};
visualViewport?.addEventListener('resize',fit);addEventListener('resize',fit);$('ta').addEventListener('focus',fit);
// アプリの枠内ではキーボードが重なるだけで高さが変わらない。その分を見込んで、書く場所をキーボードの上に収める
$('ta').addEventListener('focus',()=>{if(!framed||!matchMedia('(pointer:coarse)').matches||innerWidth>999)return;setTimeout(()=>{if(document.activeElement!==$('ta'))return;base=innerHeight;typing=true;fit();keepSpot()},80)});
$('ta').addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement!==$('ta')){typing=false;$('chip').hidden=true;fit()}},90));
// 押している途中で入力欄から外れ、メモが先に消えるのを防ぐ
$('chip').addEventListener('mousedown',e=>e.preventDefault());
$('wide').onclick=()=>$('ta').blur();

/* ── 画面を離れるとき／戻ったとき ───────────────── */
// 読み直している間に入力や保存があったら、読んだ内容は使わない（打った文字を古い内容で上書きしないため）
const refresh=()=>chain=chain.then(async()=>{if(dirty||!db)return;const me=ep,mine=stamp,n=writes,rows={};
  for(const s in S)rows[s]=new Map((await all(s)).map(x=>[x.id,x]));
  if(dirty||stamp!==mine||writes!==n||ep!==me)return;
  Object.assign(S,rows);if(!me)return drawHome();
  const e=S.eps.get(me.id);if(!e||e.deleted){ep=null;return go('home')}
  ep=e;if((e.rev||0)!==(me.rev||0)){const f=field;fillEditor();setField(f);if($('preview').classList.contains('on'))drawPreview()}}).catch(()=>{});
document.addEventListener('visibilitychange',()=>document.hidden?(remember(),save('画面を離れた')):refresh().catch(()=>{}));
addEventListener('pagehide',()=>{remember();save('画面を離れた')});

/* ── 起動 ───────────────────────────────────── */
const seed=async()=>{const w={id:uid(),title:'見本：灰の森の案内人',updated:Date.now()};S.works.set(w.id,w);
  const e={...newEpObj(w.id,'森の入口'),fore:'これは使い方を試すための見本です。いらなくなったらごみ箱に入れてください。',body:'　森の入口に立つと、風の匂いが変わった。\n\n「ここから先は、｜灰の森《はいのもり》です」\n\n　案内人のリネが、振り向かずに言った。\n\n「道を外れたら？」\n「戻れません。わたしでも」\n\n　カイは剣の柄に触れ、それから手を離した。｜絶《・》｜対《・》に抜くなと言われたばかりだ。\n\n「俺、方向音痴なんだけど」\n\n　リネが初めて足を止めた。\n\n「…それは、先に言ってください」',memo:'カイの剣は3話で折れる。ここで触れておく。'};
  S.eps.set(e.id,e);const cs=[{id:uid(),work:w.id,name:'リネ',alias:'案内人',first:'わたし',tone:'丁寧語。感情が動くと一拍黙る',note:'森で生まれ、外の町を知らない。'},{id:uid(),work:w.id,name:'カイ',alias:'',first:'俺',tone:'くだけた話し方。目上にも敬語が続かない',note:'折れかけの剣を隠している。'}];
  cs.forEach(c=>S.chars.set(c.id,c));set.seeded=true;await put('works',w);await put('eps',e);await put('chars',...cs);await saveSet()};
(async()=>{
  try{db=await openDb();await loadAll();const k=(await all('kv')).find(x=>x.id==='set');if(k)Object.assign(set,k);set.kb={'0.48':'0.5','0.54':'0.565','0.6':'0.63'}[set.kb]||set.kb;await recover();await purgeOld()}
  catch{db=null;$('nostore').hidden=false}
  look();
  try{if(!set.seeded&&!S.works.size)await seed()}catch{$('nostore').hidden=false}
  // 前回の続きをすぐ開く
  const last=S.eps.get(set.ep);if(last&&!last.deleted&&S.works.get(last.work)&&!S.works.get(last.work).deleted){await openEp(last.id);if(!location.hash){history.replaceState({d:0},'','#home');go('edit')}}
  if(!framed&&!history.state)history.replaceState({d:LV[location.hash.slice(1)]??0},'',location.hash||'#home');
  route();document.body.dataset.ready='1';
  // 自分のサーバーに置いたときだけ、圏外でも起動できるようにする
  if(!framed&&'serviceWorker'in navigator&&/^http/.test(location.protocol)){document.head.append(el('link',{rel:'manifest',href:'manifest.webmanifest'}));navigator.serviceWorker.register('sw.js').catch(()=>{})}
})();
}
