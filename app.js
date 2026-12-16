const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => Array.from(root.querySelectorAll(s));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const clone = v => JSON.parse(JSON.stringify(v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (seconds, fps) => {
  const f = Math.max(1, fps || 30), n = Math.max(0, Math.floor(seconds * f + .0001));
  const ff = n % f, total = Math.floor(n / f), ss = total % 60, mm = Math.floor(total / 60) % 60, hh = Math.floor(total / 3600);
  return [hh,mm,ss,ff].map((v,i)=>String(v).padStart(i===0?2:2,'0')).join(':');
};
const DB_NAME = 'editool-studio-db';
let db;
let project = null;
let selectedId = null;
let selectedIds = new Set();
let quickImportAfterCreate = false;
let activeTab = 'layer';
let zoom = 55;
let playing = false;
let playbackDirection = 1;
let raf = 0;
let lastTick = 0;
let saveTimer = 0;
let undoStack = [];
let redoStack = [];
let media = new Map();
let imageCache = new Map();
let audioContext = null;
let audioNodes = new Map();
let dragState = null;
let canvas, ctx;

function openDB() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects',{keyPath:'id'});
      if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets',{keyPath:'id'});
      if (!d.objectStoreNames.contains('templates')) d.createObjectStore('templates',{keyPath:'id'});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function dbReq(store, mode, action) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction(store,mode), os = tx.objectStore(store);
    let req;
    try { req = action(os); } catch(e) { reject(e); return; }
    if (req) { req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); }
    else { tx.oncomplete=()=>resolve(true); tx.onerror=()=>reject(tx.error); }
  });
}
const dbGet = (store,key) => dbReq(store,'readonly',os=>os.get(key));
const dbAll = store => dbReq(store,'readonly',os=>os.getAll());
const dbPut = (store,value) => dbReq(store,'readwrite',os=>os.put(value));
const dbDelete = (store,key) => dbReq(store,'readwrite',os=>os.delete(key));

function toast(message, type='') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = message;
  $('#toast-root').append(el);
  setTimeout(()=>el.remove(), 2800);
}
function setSaveState(text, status='') {
  const el = $('#save-state');
  if (!el) return;
  el.textContent = text;
  el.className = status;
}
function snapshot() {
  return {project:clone(project),selectedId,selectedIds:Array.from(selectedIds)};
}
function pushUndo() {
  if (!project) return;
  undoStack.push(snapshot());
  if (undoStack.length>45) undoStack.shift();
  redoStack.length=0;
  updateUndoButtons();
}
function restoreSnapshot(s) {
  project=s.project; selectedId=s.selectedId; selectedIds=new Set(s.selectedIds||[s.selectedId].filter(Boolean));
  renderAll(); scheduleSave();
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restoreSnapshot(undoStack.pop());
  updateUndoButtons();
  toast('操作を元に戻しました');
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restoreSnapshot(redoStack.pop());
  updateUndoButtons();
  toast('操作をやり直しました');
}
function updateUndoButtons() {
  const u=$('[data-act="undo"]'), r=$('[data-act="redo"]');
  if(u) u.disabled=!undoStack.length;
  if(r) r.disabled=!redoStack.length;
}
function newProjectData(name, width, height, fps) {
  return {
    id:uid(), title:name||'Untitled Project', width, height, fps, duration:15,
    background:'#101116', createdAt:Date.now(), updatedAt:Date.now(),
    tracks:[
      {id:uid(),name:'テキスト / オーバーレイ',type:'visual',locked:false,visible:true},
      {id:uid(),name:'ビデオ',type:'visual',locked:false,visible:true},
      {id:uid(),name:'オーディオ',type:'audio',locked:false,visible:true}
    ],
    clips:[], settings:{quality:'1080',previewQuality:'auto',snap:true}
  };
}
function projectEnd() {
  if (!project) return 15;
  return Math.max(5, project.duration || 0, ...project.clips.map(c=>c.start+clipDuration(c)), 0);
}
function clipDuration(c) {
  if (c.type==='null') return Math.max(5, c.out-c.in);
  return Math.max(.05,((c.out??c.sourceDuration??5)-(c.in||0))/Math.max(.05,c.speed||1));
}
function saveNow() {
  if (!project) return;
  project.updatedAt=Date.now();
  setSaveState('● 保存中…','saving');
  dbPut('projects',clone(project)).then(()=>{
    setSaveState('● 自動保存済み','saved');
  }).catch(e=>{
    console.error(e); setSaveState('● 保存エラー','error');
    toast('保存に失敗しました。空き容量を確認してください','error');
  });
}
function scheduleSave() {
  setSaveState('● 未保存の変更','dirty');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveNow,650);
}
function requestPersistence() {
  if (navigator.storage && navigator.storage.persist) {
    Promise.resolve(navigator.storage.persisted?.()).then(persisted=>persisted?true:navigator.storage.persist())
      .then(ok=>{if(ok) console.info('Persistent storage granted');})
      .catch(()=>{});
  }
}
async function loadAsset(assetId) {
  if (media.has(assetId)) return media.get(assetId);
  const asset=await dbGet('assets',assetId);
  if (!asset || !asset.blob) return null;
  const url=URL.createObjectURL(asset.blob);
  const item={...asset,url,element:null};
  media.set(assetId,item);
  return item;
}
function makeMediaElement(item, type) {
  if (item.element) return item.element;
  const el=document.createElement(type==='audio'?'audio':'video');
  el.src=item.url; el.preload='auto'; el.playsInline=true;
  el.crossOrigin='anonymous';
  if(type==='video') { el.muted=false; el.controls=false; }
  el.style.display='none';
  document.body.append(el);
  item.element=el;
  el.addEventListener('loadedmetadata',()=> {
    if(item.duration==null || !Number.isFinite(item.duration)) item.duration=el.duration||0;
  });
  return el;
}
async function importFiles(files) {
  if (!project) return;
  const list=Array.from(files||[]);
  if(!list.length) return;
  for(const file of list) {
    const kind=file.type.startsWith('video/')?'video':file.type.startsWith('audio/')?'audio':file.type.startsWith('image/')?'image':null;
    if(!kind) { toast('対応していないファイル: '+file.name,'error'); continue; }
    const assetId=uid();
    const asset={id:assetId,name:file.name,type:kind,mime:file.type,size:file.size,blob:file,createdAt:Date.now()};
    try {
      await dbPut('assets',asset);
      const url=URL.createObjectURL(file);
      const item={...asset,url,element:null};
      media.set(assetId,item);
      let duration=kind==='image'?5:0;
      if(kind!=='image') {
        const el=makeMediaElement(item,kind);
        duration=await new Promise(resolve=>{
          let done=false;
          const finish=v=>{if(done)return;done=true;resolve(v||5);};
          el.addEventListener('loadedmetadata',()=>finish(Number.isFinite(el.duration)?el.duration:5),{once:true});
          el.addEventListener('error',()=>finish(5),{once:true});
          setTimeout(()=>finish(5),2200);
        });
      }
      pushUndo();
      const track=project.tracks.find(t=>t.type===(kind==='audio'?'audio':'visual'))||project.tracks[0];
      const clip={
        id:uid(),assetId,type:kind,name:file.name,trackId:track.id,
        start:project.currentTime||0,in:0,out:duration,sourceDuration:duration,
        x:0,y:0,scale:1,rotation:0,opacity:1,speed:1,reverse:false,
        parentId:null,effects:[],keyframes:[],fit:'contain',volume:1
      };
      project.clips.push(clip);
      project.duration=Math.max(project.duration,clip.start+clipDuration(clip));
      selectedId=clip.id; selectedIds=new Set([clip.id]);
    } catch(e) {
      console.error(e); toast('素材の保存に失敗しました: '+file.name,'error');
    }
  }
  renderAll(); scheduleSave();
  toast(list.length+'個の素材を読み込みました');
}
function getClip(id=selectedId) { return project?.clips.find(c=>c.id===id)||null; }
function getTrack(id) { return project?.tracks.find(t=>t.id===id); }
function selectClip(id,multi=false) {
  if(multi) {
    if(selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id);
    selectedId=selectedIds.has(id)?id:(Array.from(selectedIds).slice(-1)[0]||null);
  } else { selectedId=id; selectedIds=new Set(id?[id]:[]); }
  renderInspector(); renderTimeline();
}
function getMediaElement(c) {
  const item=media.get(c.assetId);
  if(!item) return null;
  return makeMediaElement(item,c.type);
}
function addClip(data) {
  if(!project) return;
  pushUndo();
  const track=project.tracks.find(t=>t.type==='visual')||project.tracks[0];
  const clip=Object.assign({
    id:uid(),trackId:track.id,start:project.currentTime||0,in:0,out:5,
    x:0,y:0,scale:1,rotation:0,opacity:1,speed:1,reverse:false,
    parentId:null,effects:[],keyframes:[],fit:'contain'
  },data);
  project.clips.push(clip);
  project.duration=Math.max(project.duration,clip.start+clipDuration(clip));
  selectedId=clip.id; selectedIds=new Set([clip.id]);
  renderAll(); scheduleSave();
  return clip;
}
function addText() {
  const text=prompt('表示する文字を入力してください','新しいテキスト');
  if(text===null) return;
  addClip({type:'text',name:'テキスト',text, color:'#ffffff',fontSize:92,fontFamily:'Arial, sans-serif',align:'center',stroke:'#101116',strokeWidth:0});
}
function addShape() {
  showModal('図形を追加',[
    '<label>図形<select id="shape-kind"><option value="rect">四角形</option><option value="circle">円</option><option value="triangle">三角形</option><option value="line">線</option><option value="star">星</option></select></label>',
    '<label>塗り色<input id="shape-color" type="color" value="#73a7ff"></label>',
    '<label>大きさ<select id="shape-size"><option value="0.5">小</option><option value="1" selected>標準</option><option value="1.5">大</option></select></label>'
  ].join(''), '追加',()=>{
    addClip({type:'shape',name:'図形',shape:$('#shape-kind').value,color:$('#shape-color').value,scale:Number($('#shape-size').value),stroke:'#ffffff',strokeWidth:0});
    closeModal();
  });
}
function addNull() {
  const nullClip=addClip({type:'null',name:'Null Object',out:project.duration||15,x:0,y:0,scale:1,rotation:0,opacity:1});
  const target=getClip();
  toast('Nullを追加しました。レイヤー設定から子レイヤーに割り当てられます。');
  return target;
}
function addParticle() {
  addClip({type:'particle',name:'パーティクル',particle:{shape:'glow',count:70,life:2.2,spread:1,gravity:0.4,color:'#8cc8ff',size:8},out:5});
}
function addTrack() {
  pushUndo();
  const n=project.tracks.length+1;
  project.tracks.unshift({id:uid(),name:'トラック '+n,type:'visual',locked:false,visible:true});
  renderAll(); scheduleSave();
}
function deleteSelected() {
  if(!selectedIds.size && !selectedId) return;
  pushUndo();
  const ids=selectedIds.size?selectedIds:new Set([selectedId]);
  project.clips=project.clips.filter(c=>!ids.has(c.id));
  selectedId=null; selectedIds.clear(); renderAll(); scheduleSave();
}
function splitSelected() {
  const c=getClip();
  if(!c) { toast('分割するレイヤーを選択してください'); return; }
  const t=project.currentTime;
  if(t<=c.start+.02 || t>=c.start+clipDuration(c)-.02) { toast('再生ヘッドをクリップの途中に置いてください'); return; }
  pushUndo();
  const local=(t-c.start)*(c.speed||1);
  const right=clone(c); right.id=uid(); right.start=t; right.in=c.in+local;
  c.out=right.in;
  project.clips.push(right); selectedId=right.id; selectedIds=new Set([right.id]);
  renderAll(); scheduleSave(); toast('クリップを分割しました');
}
function setPlayhead(t) {
  project.currentTime=clamp(t,0,projectEnd());
  syncMediaToTime(true); drawStage(); updateTransport();
  updatePlayheadVisual();
}
function setClipReverse(c,value) {
  c.reverse=!!value;
  const el=media.get(c.assetId)?.element;
  if(el && c.reverse) el.pause();
}
function syncMediaToTime(seek=false) {
  if(!project) return;
  for(const c of project.clips) {
    if(c.type!=='video' && c.type!=='audio') continue;
    const el=getMediaElement(c);
    if(!el) continue;
    const local=project.currentTime-c.start;
    const active=local>=0 && local<clipDuration(c);
    if(!active) { if(!el.paused) el.pause(); continue; }
    const src=c.reverse ? (c.out-local*(c.speed||1)) : (c.in+local*(c.speed||1));
    if(seek || c.reverse || playbackDirection<0 || Math.abs((el.currentTime||0)-src)>.35) {
      try { el.currentTime=clamp(src,0,Math.max(.01,(c.sourceDuration||c.out||5)-.02)); } catch(e){}
    }
    el.playbackRate=clamp(c.speed||1,.25,4);
    const node=audioNodes.get(c.assetId); if(node) node.gain.gain.value=c.volume??1;
    if(c.type==='video' && !c.reverse && playing && playbackDirection>0 && el.paused) el.play().catch(()=>{});
    if(c.type==='audio' && !c.reverse && playing && playbackDirection>0 && el.paused) el.play().catch(()=>{});
    if((c.type==='video'||c.type==='audio') && (!playing||c.reverse||playbackDirection<0) && !el.paused) el.pause();
  }
}
function ensureAudioGraph(c, el) {
  if(!audioContext || audioNodes.has(c.assetId)) return;
  try {
    const source=audioContext.createMediaElementSource(el);
    const gain=audioContext.createGain(); gain.gain.value=c.volume??1;
    source.connect(gain); gain.connect(audioContext.destination);
    audioNodes.set(c.assetId,{source,gain});
  } catch(e) { console.warn('Audio graph unavailable',e); }
}
function startPlayback() {
  if(!project || playing) return;
  playbackDirection=1;
  playing=true; lastTick=performance.now();
  if(!audioContext) { try { audioContext=new (window.AudioContext||window.webkitAudioContext)(); } catch(e){} }
  if(audioContext?.state==='suspended') audioContext.resume().catch(()=>{});
  for(const c of project.clips) {
    if(c.type==='video'||c.type==='audio') {
      const el=getMediaElement(c);
      if(el) {
        ensureAudioGraph(c,el);
        if(c.reverse) el.pause();
        else if(project.currentTime>=c.start && project.currentTime<c.start+clipDuration(c)) el.play().catch(()=>{});
      }
    }
  }
  $('[data-act="play"]').textContent='Ⅱ';
  cancelAnimationFrame(raf); raf=requestAnimationFrame(tick);
}
function startRewind() {
  if(!project) return;
  pausePlayback(); playbackDirection=-2; playing=true; lastTick=performance.now();
  for(const c of project.clips) { const el=media.get(c.assetId)?.element; if(el&&!el.paused)el.pause(); }
  $('[data-act="play"]').textContent='↶';
  cancelAnimationFrame(raf); raf=requestAnimationFrame(tick);
}
function pausePlayback() {
  playing=false; playbackDirection=1; cancelAnimationFrame(raf);
  for(const c of project?.clips||[]) {
    const el=media.get(c.assetId)?.element;
    if(el && !el.paused) el.pause();
  }
  $('[data-act="play"]').textContent='▶';
}
function tick(now) {
  if(!playing || !project) return;
  const dt=Math.min(.08,(now-lastTick)/1000); lastTick=now;
  project.currentTime+=dt*playbackDirection;
  if(playbackDirection>0 && project.currentTime>=projectEnd()) {
    project.currentTime=projectEnd(); pausePlayback();
  } else if(playbackDirection<0 && project.currentTime<=0) {
    project.currentTime=0; pausePlayback();
  }
  syncMediaToTime(false);
  drawStage(); updateTransport(); updatePlayheadVisual();
  raf=requestAnimationFrame(tick);
}
function getKeyframeValue(c,key,t,base) {
  const frames=(c.keyframes||[]).filter(f=>f.key===key).sort((a,b)=>a.time-b.time);
  if(!frames.length) return base;
  const local=t-c.start;
  if(local<=frames[0].time) return frames[0].value;
  if(local>=frames[frames.length-1].time) return frames[frames.length-1].value;
  for(let i=0;i<frames.length-1;i++) {
    const a=frames[i],b=frames[i+1];
    if(local>=a.time&&local<=b.time) {
      const p=(local-a.time)/Math.max(.0001,b.time-a.time);
      return Number(a.value)+(Number(b.value)-Number(a.value))*p;
    }
  }
  return base;
}
function resolvedTransform(c, depth=0) {
  const t={x:c.x||0,y:c.y||0,scale:c.scale||1,rotation:c.rotation||0,opacity:c.opacity??1};
  if(c.parentId && depth<8) {
    const p=getClip(c.parentId);
    if(p && p.type==='null') {
      const pt=resolvedTransform(p,depth+1);
      t.x+=pt.x; t.y+=pt.y; t.scale*=pt.scale; t.rotation+=pt.rotation; t.opacity*=pt.opacity;
    }
  }
  const time=project.currentTime;
  t.x=getKeyframeValue(c,'x',time,t.x);
  t.y=getKeyframeValue(c,'y',time,t.y);
  t.scale=getKeyframeValue(c,'scale',time,t.scale);
  t.rotation=getKeyframeValue(c,'rotation',time,t.rotation);
  t.opacity=getKeyframeValue(c,'opacity',time,t.opacity);
  return t;
}
function effectFilter(c) {
  const map={brightness:v=>'brightness('+v+'%)',contrast:v=>'contrast('+v+'%)',saturate:v=>'saturate('+v+'%)',blur:v=>'blur('+v+'px)',grayscale:v=>'grayscale('+v+'%)',sepia:v=>'sepia('+v+'%)',hue:v=>'hue-rotate('+v+'deg)'};
  return (c.effects||[]).map(e=>map[e.name]?.(e.value)).filter(Boolean).join(' ')||'none';
}
function drawStage() {
  if(!project||!ctx) return;
  const w=project.width,h=project.height,pw=canvas.width,ph=canvas.height;
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,pw,ph);
  ctx.setTransform(pw/w,0,0,ph/h,0,0);
  ctx.fillStyle=project.background||'#101116'; ctx.fillRect(0,0,w,h);
  const ordered=project.tracks.slice().reverse().filter(t=>t.visible!==false).flatMap(t=>project.clips.filter(c=>c.trackId===t.id));
  let visible=false;
  for(const c of ordered) {
    const local=project.currentTime-c.start;
    if(local<0||local>=clipDuration(c)||c.type==='null') continue;
    visible=true;
    const tr=resolvedTransform(c);
    ctx.save();
    ctx.globalAlpha=clamp(tr.opacity,0,1);
    ctx.translate(w/2+tr.x,h/2+tr.y);
    ctx.rotate((tr.rotation||0)*Math.PI/180);
    ctx.scale(tr.scale||1,tr.scale||1);
    ctx.filter=effectFilter(c);
    if(c.type==='video') {
      const el=media.get(c.assetId)?.element;
      if(el?.readyState>=2) {
        const iw=el.videoWidth||w,ih=el.videoHeight||h;
        drawFitted(el,iw,ih,w,h,c.fit);
      }
    } else if(c.type==='image') {
      const item=media.get(c.assetId);
      if(item) {
        let img=imageCache.get(c.assetId);
        if(!img) { img=new Image(); img.src=item.url; imageCache.set(c.assetId,img); }
        if(img.complete&&img.naturalWidth) drawFitted(img,img.naturalWidth,img.naturalHeight,w,h,c.fit);
      }
    } else if(c.type==='text') {
      const lines=String(c.text||'Text').split('\n');
      const fs=Number(c.fontSize)||90;
      ctx.textAlign=c.align||'center'; ctx.textBaseline='middle';
      ctx.font=(c.fontWeight||'700')+' '+fs+'px '+(c.fontFamily||'Arial, sans-serif');
      const lineH=fs*1.22, top=-(lines.length-1)*lineH/2;
      lines.forEach((line,i)=>{
        if(Number(c.strokeWidth)>0) { ctx.lineWidth=c.strokeWidth; ctx.strokeStyle=c.stroke||'#000'; ctx.strokeText(line,0,top+i*lineH); }
        ctx.fillStyle=c.color||'#fff'; ctx.fillText(line,0,top+i*lineH);
      });
    } else if(c.type==='shape') {
      const size=Number(c.size)||.4;
      const sw=w*size, sh=h*size;
      ctx.fillStyle=c.color||'#73a7ff'; ctx.strokeStyle=c.stroke||'#fff'; ctx.lineWidth=c.strokeWidth||0;
      ctx.beginPath();
      if(c.shape==='circle') ctx.ellipse(0,0,sw/2,sh/2,0,0,Math.PI*2);
      else if(c.shape==='triangle') {ctx.moveTo(0,-sh/2);ctx.lineTo(sw/2,sh/2);ctx.lineTo(-sw/2,sh/2);ctx.closePath();}
      else if(c.shape==='line') {ctx.moveTo(-sw/2,0);ctx.lineTo(sw/2,0);}
      else if(c.shape==='star') {for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,r=i%2?sw*.2:sw*.5;const x=Math.cos(a)*r,y=Math.sin(a)*r;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.closePath();}
      else ctx.rect(-sw/2,-sh/2,sw,sh);
      if(c.shape==='line') {ctx.strokeStyle=c.color||'#fff';ctx.lineWidth=Math.max(2,Number(c.strokeWidth)||8);ctx.stroke();}
      else {ctx.fill();if(c.strokeWidth>0)ctx.stroke();}
    } else if(c.type==='particle') {
      drawParticles(c,local,w,h);
    }
    ctx.restore();
  }
  $('#stage-empty').style.display=visible?'none':'grid';
  const c=getClip();
  const tr=c?resolvedTransform(c):{x:0,y:0};
  $('#stage-coordinates').textContent='X '+Math.round(tr.x)+'　Y '+Math.round(tr.y);
}
function drawFitted(image,iw,ih,w,h,fit) {
  let dw=w,dh=h;
  if(fit!=='cover') { const ratio=Math.min(w/iw,h/ih);dw=iw*ratio;dh=ih*ratio; }
  else { const ratio=Math.max(w/iw,h/ih);dw=iw*ratio;dh=ih*ratio; }
  ctx.drawImage(image,-dw/2,-dh/2,dw,dh);
}
function drawParticles(c,local,w,h) {
  const p=c.particle||{}, count=clamp(Number(p.count)||60,1,500), seed=(parseInt(c.id.replace(/\D/g,'').slice(0,7),10)||12345);
  const col=p.color||'#8cc8ff', life=Number(p.life)||2;
  ctx.fillStyle=col;
  for(let i=0;i<count;i++) {
    const n=Math.sin(seed*12.9898+i*78.233)*43758.5453, r=n-Math.floor(n);
    const n2=Math.sin(seed*39.346+i*11.135)*24634.6345, r2=n2-Math.floor(n2);
    const age=(local+(r*life))%life, progress=age/life;
    const x=(r-.5)*w*(p.spread||1), y=(r2-.5)*h + progress*h*.45;
    const size=(Number(p.size)||8)*(1-progress);
    ctx.globalAlpha=clamp((1-progress)*.9,0,1);
    ctx.beginPath();ctx.arc(x,y,size,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=1;
}
function updateTransport() {
  $('#time-current').textContent=fmt(project.currentTime,project.fps);
  $('#time-total').textContent=fmt(projectEnd(),project.fps);
}
function updatePlayheadVisual() {
  const ph=$('#playhead'); if(ph) ph.style.left=(project.currentTime*zoom+140)+'px';
}
function renderTimeline() {
  if(!project) return;
  const pps=zoom, end=projectEnd();
  const width=Math.max(700,end*pps+220);
  $('#timeline-content').style.width=width+'px';
  $('#timeline-ruler').innerHTML='';
  for(let t=0;t<=end;t+=1) {
    const tick=document.createElement('div');tick.className='ruler-tick';tick.style.left=(140+t*pps)+'px';
    tick.innerHTML='<span>'+Math.floor(t/60)+':'+String(t%60).padStart(2,'0')+'</span>';$('#timeline-ruler').append(tick);
  }
  $('#timeline-tracks').innerHTML='';
  for(let i=0;i<project.tracks.length;i++) {
    const track=project.tracks[i];
    const row=document.createElement('div');row.className='track-row';row.dataset.track=track.id;
    const label=document.createElement('div');label.className='track-label';
    label.innerHTML='<span class="track-name">'+esc(track.name)+'</span><span class="track-tools"><button data-track-action="hide" title="表示切替">'+(track.visible===false?'◌':'◉')+'</button><button data-track-action="lock" title="ロック">'+(track.locked?'▣':'◇')+'</button></span>';
    row.append(label);
    const lane=document.createElement('div');lane.className='track-lane';
    const items=project.clips.filter(c=>c.trackId===track.id);
    for(const c of items) {
      const el=document.createElement('div');el.className='clip-block '+c.type+(selectedIds.has(c.id)||c.id===selectedId?' selected':'');
      el.dataset.clip=c.id;
      el.style.left=(c.start*pps)+'px';
      el.style.width=Math.max(34,clipDuration(c)*pps)+'px';
      const symbol={video:'▣',image:'▧',audio:'♫',text:'T',shape:'◇',null:'◎',particle:'✷'}[c.type]||'•';
      el.innerHTML='<span class="trim-handle left" data-edge="left"></span><span class="clip-symbol">'+symbol+'</span><span class="clip-title">'+esc(c.name||c.type)+'</span><span class="trim-handle right" data-edge="right"></span>';
      lane.style.setProperty('--grid',pps+'px');
      lane.append(el);
    }
    row.append(lane);$('#timeline-tracks').append(row);
  }
  $('#clip-count').textContent=project.clips.length+' LAYERS';
  updatePlayheadVisual();
}
function field(label,key,value,type='number',extra='') {
  return '<label class="field"><span>'+label+'</span><input data-field="'+key+'" type="'+type+'" value="'+esc(value??'')+'" '+extra+'></label>';
}
function renderInspector() {
  if(!project) return;
  $$('.inspector-tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===activeTab));
  const c=getClip(), root=$('#inspector-content');
  if(!c && activeTab!=='project') {
    root.innerHTML='<div class="inspector-empty">レイヤーを選択すると、詳細な編集項目が表示されます。</div>';return;
  }
  if(activeTab==='layer') {
    if(!c) return;
    const parents=project.clips.filter(x=>x.type==='null'&&x.id!==c.id);
    root.innerHTML=[
      '<div class="inspector-group"><div class="group-title">レイヤー情報</div>',
      '<label class="field"><span>名前</span><input data-field="name" value="'+esc(c.name||'')+'"></label>',
      '<label class="field"><span>種類</span><input value="'+esc(c.type.toUpperCase())+'" disabled></label>',
      '<label class="field"><span>親 Null</span><select data-field="parentId"><option value="">なし</option>'+parents.map(p=>'<option value="'+p.id+'" '+(c.parentId===p.id?'selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></label>',
      field('開始位置 (秒)','start',c.start),
      field('イン点 (秒)','in',c.in),
      field('アウト点 (秒)','out',c.out),
      field('再生速度','speed',c.speed||1),
      '<label class="check-field"><input data-field="reverse" type="checkbox" '+(c.reverse?'checked':'')+'> 逆再生</label>',
      '<div class="hint">逆再生はプレビュー上でフレームを逆方向に参照します。音声は逆再生されません。</div>',
      (c.type==='audio'||c.type==='video'?field('音量','volume',c.volume??1):''),
      '</div>',
      c.type==='text'?'<div class="inspector-group"><div class="group-title">テキスト</div><label class="field"><span>内容</span><textarea data-field="text">'+esc(c.text||'')+'</textarea></label>'+field('文字サイズ','fontSize',c.fontSize||90)+field('文字色','color',c.color||'#ffffff','color')+'</div>':'',
      '<div class="inspector-group"><button class="wide-btn" data-act="save-template">このレイヤー構成をテンプレート化</button></div>'
    ].join('');
  } else if(activeTab==='transform') {
    const tr=resolvedTransform(c);
    root.innerHTML='<div class="inspector-group"><div class="group-title">位置・回転</div>'+field('X','x',tr.x)+field('Y','y',tr.y)+field('スケール','scale',tr.scale)+field('回転 (°)','rotation',tr.rotation)+field('不透明度 (0–1)','opacity',tr.opacity)+
      '<button class="wide-btn primary-small" data-act="keyframe">◇ 現在位置にキーフレーム</button><div class="hint">キーフレームは再生ヘッド位置の値を記録し、間を自動補間します。</div></div>'+
      '<div class="inspector-group"><div class="group-title">フレーム補間</div><div class="hint">現時点ではリニア補間。位置・拡大率・回転・不透明度に対応。</div></div>';
  } else if(activeTab==='effects') {
    root.innerHTML='<div class="inspector-group"><div class="group-title">エフェクトを追加</div><label class="field"><span>効果</span><select id="effect-kind"><option value="brightness">明るさ</option><option value="contrast">コントラスト</option><option value="saturate">彩度</option><option value="blur">ぼかし</option><option value="grayscale">モノクロ</option><option value="sepia">セピア</option><option value="hue">色相回転</option></select></label><button class="wide-btn" data-act="effect-add">＋ エフェクト追加</button></div>'+
      '<div class="inspector-group"><div class="group-title">適用中</div>'+((c.effects||[]).map((e,i)=>'<div class="effect-row"><span>'+esc(e.name)+'</span><input data-effect="'+i+'" type="range" min="'+(e.name==='blur'?0:0)+'" max="'+(e.name==='hue'?360:200)+'" value="'+e.value+'"><b>'+e.value+'</b><button data-effect-remove="'+i+'">×</button></div>').join('')||'<div class="hint">エフェクトはまだありません。</div>')+'</div>';
  } else if(activeTab==='project') {
    root.innerHTML='<div class="inspector-group"><div class="group-title">プロジェクト</div>'+
      '<label class="field"><span>プロジェクト名</span><input data-project-field="title" value="'+esc(project.title)+'"></label>'+
      '<label class="field"><span>フレームレート</span><select data-project-field="fps">'+[24,25,30,50,60].map(n=>'<option value="'+n+'" '+(project.fps===n?'selected':'')+'>'+n+' fps</option>').join('')+'</select></label>'+
      '<label class="field"><span>画面比率</span><select id="ratio-select"><option value="1920x1080">16:9 横</option><option value="1080x1920">9:16 縦</option><option value="1080x1080">1:1 正方形</option><option value="1440x1080">4:3</option><option value="custom">カスタム</option></select></label>'+
      '<label class="field"><span>書き出し解像度</span><select data-project-field="quality"><option value="720">720p</option><option value="1080" selected>1080p</option><option value="1440">1440p</option><option value="2160">4K</option></select></label>'+
      '<div class="project-size">'+project.width+' × '+project.height+'</div>'+
      '<button class="wide-btn" data-act="backup">⇩ プロジェクトをバックアップ</button><button class="wide-btn" data-act="import-backup">⇧ バックアップを復元</button>'+
      '<button class="wide-btn" data-act="save-template">✩ テンプレートとして保存</button><button class="wide-btn danger-outline" data-act="project-delete">プロジェクトを削除</button>'+
      '<div class="hint">編集内容と読み込んだ素材は、このブラウザの端末内データベースに自動保存されます。別端末との同期はされません。</div></div>';
    const ratioValue=project.width+'x'+project.height;
    $('#ratio-select').value=['1920x1080','1080x1920','1080x1080','1440x1080'].includes(ratioValue)?ratioValue:'custom';
    $('[data-project-field="quality"]').value=project.settings.quality||'1080';
  }
}
function renderAll() {
  if(!project) return;
  $('#home').classList.add('hidden');$('#editor').classList.remove('hidden');
  $('#project-title').textContent=project.title;
  $('#preview-quality').textContent=project.width+' × '+project.height;
  canvas.width=project.width;canvas.height=project.height;
  renderTimeline();renderInspector();drawStage();updateTransport();updateUndoButtons();
  fitStage();
}
function fitStage() {
  const wrap=$('#preview-stage-wrap');
  const aspect=project.width/project.height;
  const maxW=wrap.clientWidth-20,maxH=wrap.clientHeight-20;
  let w=maxW,h=w/aspect;if(h>maxH){h=maxH;w=h*aspect;}
  canvas.style.width=Math.max(1,w)+'px';canvas.style.height=Math.max(1,h)+'px';
}
function showHome() {
  pausePlayback();project=null;selectedId=null;
  $('#editor').classList.add('hidden');$('#home').classList.remove('hidden');
  loadHomeLists();
}
async function loadHomeLists() {
  const projects=(await dbAll('projects')).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  $('#project-count').textContent=String(projects.length);
  $('#project-list').innerHTML=projects.length?projects.map(p=>'<button class="project-card" data-open-project="'+p.id+'"><div class="project-thumb" style="aspect-ratio:'+(p.width/p.height)+'"><span>▶</span></div><b>'+esc(p.title)+'</b><small>'+p.width+' × '+p.height+'　•　'+new Date(p.updatedAt||p.createdAt).toLocaleDateString('ja-JP')+'</small></button>').join(''):'<div class="empty-state">まだプロジェクトがありません。<br>新しいプロジェクトから始めましょう。</div>';
  const templates=(await dbAll('templates')).sort((a,b)=>b.createdAt-a.createdAt);
  $('#template-list').innerHTML=templates.length?templates.map(t=>'<button class="template-card" data-use-template="'+t.id+'"><span>✩</span><b>'+esc(t.name)+'</b><small>テンプレートを使用</small></button>').join(''):'<div class="empty-state compact">保存したテンプレートはここに表示されます。</div>';
}
function showModal(title,body,okText='保存',onOk=null) {
  const root=$('#modal-root');
  root.innerHTML='<div class="modal-backdrop"><div class="modal-card"><div class="modal-heading"><b>'+title+'</b><button data-act="modal-close">×</button></div><div class="modal-body">'+body+'</div><div class="modal-footer"><button class="secondary-btn" data-act="modal-close">キャンセル</button><button class="primary-btn" id="modal-ok">'+okText+'</button></div></div></div>';
  $('#modal-ok').onclick=()=>{if(onOk)onOk();};
}
function closeModal(){ $('#modal-root').innerHTML=''; if(!project)quickImportAfterCreate=false; }
function newProjectModal() {
  showModal('新しいプロジェクト',[
    '<label>プロジェクト名<input id="new-name" value="Untitled Project"></label>',
    '<label>画面比率<select id="new-ratio"><option value="1080x1920">9:16　ショート動画</option><option value="1920x1080">16:9　YouTube</option><option value="1080x1080">1:1　正方形</option><option value="1440x1080">4:3　標準</option><option value="custom">カスタム</option></select></label>',
    '<div id="custom-size" class="custom-size hidden"><label>幅<input id="new-width" type="number" value="1080"></label><label>高さ<input id="new-height" type="number" value="1920"></label></div>',
    '<label>フレームレート<select id="new-fps"><option>30</option><option>24</option><option>25</option><option>50</option><option>60</option></select></label>'
  ].join(''),'作成',()=>{
    const ratio=$('#new-ratio').value;
    let w,h;
    if(ratio==='custom'){w=clamp(Number($('#new-width').value)||1080,240,3840);h=clamp(Number($('#new-height').value)||1920,240,3840);}
    else {[w,h]=ratio.split('x').map(Number);}
    createProject($('#new-name').value,w,h,Number($('#new-fps').value));
  });
  $('#new-ratio').onchange=()=>$('#custom-size').classList.toggle('hidden',$('#new-ratio').value!=='custom');
}
function createProject(name,w,h,fps,template=null) {
  project=newProjectData(name,w,h,fps);
  if(template) {
    project.clips=clone(template.clips||[]);
    project.tracks=clone(template.tracks||project.tracks);
    project.duration=template.duration||15;
    project.width=template.width||w;project.height=template.height||h;project.fps=template.fps||fps;
    project.clips.forEach(c=>{if(c.assetId&&!media.has(c.assetId))loadAsset(c.assetId);});
  }
  undoStack=[];redoStack=[];selectedId=project.clips[0]?.id||null;selectedIds=new Set(selectedId?[selectedId]:[]);
  project.currentTime=0;
  renderAll();scheduleSave();closeModal();
  if(quickImportAfterCreate){quickImportAfterCreate=false;setTimeout(()=>$('#media-input').click(),220);}
}
async function openProject(id) {
  const p=await dbGet('projects',id);
  if(!p) {toast('プロジェクトが見つかりません','error');return;}
  pausePlayback();
  project=p;project.currentTime=project.currentTime||0;
  undoStack=[];redoStack=[];selectedId=null;selectedIds.clear();
  const assets=[...new Set(project.clips.filter(c=>c.assetId).map(c=>c.assetId))];
  for(const id of assets) await loadAsset(id);
  renderAll();syncMediaToTime(true);
}
async function saveTemplate() {
  if(!project) return;
  const name=prompt('テンプレート名','My Template');
  if(name===null||!name.trim()) return;
  const t={id:uid(),name:name.trim(),projectId:project.id,createdAt:Date.now(),width:project.width,height:project.height,fps:project.fps,duration:project.duration,tracks:clone(project.tracks),clips:clone(project.clips)};
  await dbPut('templates',t);toast('テンプレートを保存しました');loadHomeLists();
}
async function useTemplate(id) {
  const t=await dbGet('templates',id);if(!t)return;
  for(const c of t.clips||[]) if(c.assetId) await loadAsset(c.assetId);
  createProject(t.name+' - Copy',t.width,t.height,t.fps,t);
  toast('テンプレートを適用しました');
}
async function deleteProject() {
  if(!confirm('このプロジェクトを削除しますか？')) return;
  await dbDelete('projects',project.id);showHome();toast('プロジェクトを削除しました');
}
function changeField(input) {
  const key=input.dataset.field,c=getClip();
  if(!c)return;
  pushUndo();
  let value;
  if(input.type==='checkbox') value=input.checked;
  else if(input.type==='number'||['start','in','out','speed','fontSize'].includes(key)) value=Number(input.value);
  else value=input.value;
  if(key==='parentId'&&value===c.id)value=null;
  c[key]=value;
  if(key==='reverse') setClipReverse(c,value);
  if(key==='volume'){const node=audioNodes.get(c.assetId);if(node)node.gain.gain.value=clamp(c.volume,0,2);}
  if(key==='start') c.start=Math.max(0,c.start);
  if(key==='in') c.in=Math.max(0,c.in);
  if(key==='out') c.out=Math.max(c.in+.05,c.out);
  if(key==='speed') c.speed=clamp(c.speed,.25,4);
  project.duration=Math.max(project.duration,projectEnd());
  renderTimeline();drawStage();scheduleSave();
}
function changeProjectField(input) {
  pushUndo();
  const key=input.dataset.projectField;
  if(key==='fps') project.fps=Number(input.value);
  else if(key==='quality') project.settings.quality=input.value;
  else project[key]=input.value;
  $('#project-title').textContent=project.title;
  $('#preview-quality').textContent=project.width+' × '+project.height;
  updateTransport();scheduleSave();
}
function addKeyframe() {
  const c=getClip();if(!c)return;
  pushUndo();
  const time=Math.max(0,project.currentTime-c.start),tr=resolvedTransform(c);
  for(const key of ['x','y','scale','rotation','opacity']) {
    c.keyframes=c.keyframes||[];
    c.keyframes=c.keyframes.filter(f=>!(f.key===key&&Math.abs(f.time-time)<.001));
    c.keyframes.push({key,time,value:tr[key]});
  }
  toast('現在位置に5つのキーフレームを追加しました');scheduleSave();
}
function addEffect() {
  const c=getClip();if(!c)return;
  const name=$('#effect-kind').value;
  const defaults={brightness:110,contrast:110,saturate:120,blur:3,grayscale:100,sepia:100,hue:90};
  pushUndo();c.effects=c.effects||[];c.effects.push({name,value:defaults[name]});
  renderInspector();drawStage();scheduleSave();
}
function drawTimelinePointer(e) {
  const rect=$('#timeline-content').getBoundingClientRect();
  const t=(e.clientX-rect.left-140)/zoom;
  setPlayhead(Math.max(0,t));
}
function timelinePointerDown(e) {
  const clipEl=e.target.closest('.clip-block');
  if(clipEl) {
    const c=getClip(clipEl.dataset.clip);if(!c)return;
    if(getTrack(c.trackId)?.locked){toast('このトラックはロックされています');return;}
    const edge=e.target.dataset.edge||null;
    if(!selectedIds.has(c.id)||e.ctrlKey||e.metaKey) selectClip(c.id,e.ctrlKey||e.metaKey);
    const items=selectedIds.size?Array.from(selectedIds).map(id=>{const item=getClip(id);return {id,start:item?.start||0,trackId:item?.trackId};}):[{id:c.id,start:c.start,trackId:c.trackId}];
    dragState={id:c.id,items,edge,startX:e.clientX,startY:e.clientY,startTime:c.start,startIn:c.in,startOut:c.out,trackId:c.trackId,mode:edge?'trim':'move',moved:false,preSnapshot:snapshot()};
    $('#timeline-content').setPointerCapture?.(e.pointerId);
    e.preventDefault();return;
  }
  if(e.target.closest('.track-label')) return;
  drawTimelinePointer(e);
}
function timelinePointerMove(e) {
  if(!dragState)return;
  const c=getClip(dragState.id);if(!c)return;
  const dx=(e.clientX-dragState.startX)/zoom;
  if(Math.abs(dx)>.015 && !dragState.moved) { dragState.moved=true; undoStack.push(dragState.preSnapshot); if(undoStack.length>45)undoStack.shift(); redoStack.length=0; updateUndoButtons(); }
  if(dragState.mode==='move') {
    for(const item of (dragState.items||[{id:c.id,start:dragState.startTime}])) { const moving=getClip(item.id); if(moving && !getTrack(moving.trackId)?.locked) moving.start=Math.max(0,item.start+dx); }
    const row=document.elementFromPoint(e.clientX,e.clientY)?.closest('.track-row');
    if(row && !getTrack(row.dataset.track)?.locked) c.trackId=row.dataset.track;
  } else if(dragState.edge==='left') {
    const delta=dx*(c.speed||1);
    const maxDelta=dragState.startOut-dragState.startIn-.05;
    const actual=clamp(delta,-dragState.startIn,maxDelta);
    c.in=dragState.startIn+actual;c.start=Math.max(0,dragState.startTime+actual/(c.speed||1));
  } else {
    c.out=Math.max(c.in+.05,dragState.startOut+dx*(c.speed||1));
    c.out=Math.min(c.sourceDuration||Infinity,c.out);
  }
  renderTimeline();drawStage();
}
function timelinePointerUp() {
  if(!dragState)return;
  if(dragState.moved){project.duration=Math.max(project.duration,projectEnd());scheduleSave();}
  dragState=null;renderTimeline();
}
function canvasPointerDown(e) {
  const c=getClip();if(!c||c.type==='null')return;
  const rect=canvas.getBoundingClientRect();
  dragState={mode:'canvas',id:c.id,startX:e.clientX,startY:e.clientY,startClipX:c.x||0,startClipY:c.y||0,moved:false,preSnapshot:snapshot()};
  canvas.setPointerCapture(e.pointerId);
}
function canvasPointerMove(e) {
  if(dragState?.mode!=='canvas')return;
  const sx=canvas.width/canvas.getBoundingClientRect().width,sy=canvas.height/canvas.getBoundingClientRect().height;
  const c=getClip(dragState.id);if(!c)return;
  if(Math.abs(e.clientX-dragState.startX)+Math.abs(e.clientY-dragState.startY)>2 && !dragState.moved){dragState.moved=true;undoStack.push(dragState.preSnapshot);if(undoStack.length>45)undoStack.shift();redoStack.length=0;updateUndoButtons();}
  c.x=dragState.startClipX+(e.clientX-dragState.startX)*sx;
  c.y=dragState.startClipY+(e.clientY-dragState.startY)*sy;
  drawStage();renderInspector();
}
function exportBlob(blob,name) {
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function backupProject() {
  if(!project)return;
  toast('バックアップを準備しています…');
  const out=clone(project);out.assets=[];
  for(const id of [...new Set(project.clips.filter(c=>c.assetId).map(c=>c.assetId))]) {
    const asset=await dbGet('assets',id);
    if(asset?.blob) out.assets.push({id:asset.id,name:asset.name,type:asset.type,mime:asset.mime,data:await blobToDataURL(asset.blob)});
  }
  exportBlob(new Blob([JSON.stringify({format:'EDITOOL_BACKUP_V1',project:out},null,2)],{type:'application/json'}),(project.title||'editool')+'.editool');
  toast('バックアップを書き出しました');
}
function blobToDataURL(blob) {
  return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob);});
}
function dataURLToBlob(data) {
  const parts=data.split(','),mime=(parts[0].match(/:(.*?);/)||[])[1]||'application/octet-stream';
  const raw=atob(parts[1]),arr=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)arr[i]=raw.charCodeAt(i);
  return new Blob([arr],{type:mime});
}
async function restoreBackup(file) {
  try {
    const pack=JSON.parse(await file.text());
    if(pack.format!=='EDITOOL_BACKUP_V1') throw new Error('形式が違います');
    const p=pack.project;
    for(const a of p.assets||[]) {
      const blob=dataURLToBlob(a.data);
      await dbPut('assets',{id:a.id,name:a.name,type:a.type,mime:a.mime,size:blob.size,blob,createdAt:Date.now()});
      await loadAsset(a.id);
    }
    delete p.assets;p.id=uid();p.title=(p.title||'Project')+' (復元)';
    await dbPut('projects',p);
    await openProject(p.id);toast('バックアップを復元しました');
  } catch(e){console.error(e);toast('バックアップを読み込めません: '+e.message,'error');}
}
function getExportMime() {
  if(!window.MediaRecorder)return '';
  const candidates=['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'];
  return candidates.find(m=>MediaRecorder.isTypeSupported(m))||'';
}
async function exportVideo() {
  if(!project)return;
  const mime=getExportMime();
  if(!mime){toast('このブラウザでは動画書き出しに対応していません。PC版Chromeなどをお試しください。','error');return;}
  const duration=projectEnd();
  if(!confirm('現在のプロジェクトを先頭から '+fmt(duration,project.fps)+' まで書き出します。画面を閉じずにお待ちください。')) return;
  pausePlayback();project.currentTime=0;syncMediaToTime(true);drawStage();
  const baseWidth=canvas.width,baseHeight=canvas.height;
  const scale=Number(project.settings.quality||1080)/1080;
  canvas.width=Math.round(project.width*scale);canvas.height=Math.round(project.height*scale);fitStage();drawStage();
  const stream=canvas.captureStream(project.fps||30);
  let audioDestination=null;
  if(!audioContext) {try{audioContext=new (window.AudioContext||window.webkitAudioContext)();}catch(e){}}
  if(audioContext) {
    try {
      audioDestination=audioContext.createMediaStreamDestination();
      for(const c of project.clips) if(c.type==='video'||c.type==='audio') {
        const el=getMediaElement(c);ensureAudioGraph(c,el);
        const node=audioNodes.get(c.assetId);
        if(node) node.gain.connect(audioDestination);
      }
      audioContext.resume();
      audioDestination.stream.getAudioTracks().forEach(track=>stream.addTrack(track));
    } catch(e){console.warn('Audio export route unavailable',e);}
  }
  let recorder;
  try {recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:Math.min(50000000,Math.max(8000000,canvas.width*canvas.height*(project.fps||30)*.22))});}
  catch(e){canvas.width=baseWidth;canvas.height=baseHeight;fitStage();drawStage();toast('書き出しを開始できません: '+e.message,'error');return;}
  const chunks=[];
  recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data);};
  recorder.onerror=e=>toast('書き出しエラー: '+(e.error?.message||'unknown'),'error');
  recorder.onstop=()=>{
    const type=mime.split(';')[0]||'video/webm';
    const ext=type.includes('mp4')?'mp4':'webm';
    const blob=new Blob(chunks,{type});
    const file=new File([blob],(project.title||'Editool')+'.'+ext,{type});
    if(navigator.canShare?.({files:[file]}) && navigator.share) {
      navigator.share({files:[file],title:file.name}).catch(()=>exportBlob(blob,file.name));
    } else exportBlob(blob,file.name);
    toast('動画を書き出しました');
    $('#export-progress').remove();
    canvas.width=baseWidth;canvas.height=baseHeight;fitStage();drawStage();
  };
  const progress=document.createElement('div');progress.id='export-progress';progress.innerHTML='<div><b>書き出し中</b><span id="export-percent">0%</span></div><div class="progress-track"><i></i></div><small>この画面を開いたままにしてください</small>';
  document.body.append(progress);
  const started=performance.now();
  recorder.start(500);
  playing=true;lastTick=performance.now();
  const exportTick=now=>{
    if(!playing)return;
    const dt=Math.min(.05,(now-lastTick)/1000);lastTick=now;
    project.currentTime+=dt;
    syncMediaToTime(false);drawStage();updateTransport();
    const pct=clamp(project.currentTime/duration*100,0,100);
    $('#export-percent').textContent=Math.floor(pct)+'%';
    $('#export-progress .progress-track i').style.width=pct+'%';
    if(project.currentTime>=duration||now-started>(duration+8)*1000) {
      playing=false;recorder.stop();
      for(const c of project.clips){const el=media.get(c.assetId)?.element;if(el&&!el.paused)el.pause();}
      return;
    }
    requestAnimationFrame(exportTick);
  };
  requestAnimationFrame(exportTick);
}
function storageInfo() {
  Promise.all([
    navigator.storage?.estimate?.()||Promise.resolve({}),
    dbAll('projects'),dbAll('assets'),
    navigator.storage?.persisted?.()||Promise.resolve(false)
  ]).then(([estimate,projects,assets,persisted])=>{
    const mb=n=>((n||0)/1024/1024).toFixed(1)+' MB';
    showModal('端末内の保存状況','<div class="storage-stat"><span>プロジェクト</span><b>'+projects.length+'</b></div><div class="storage-stat"><span>素材</span><b>'+assets.length+' 個</b></div><div class="storage-stat"><span>使用量</span><b>'+mb(estimate.usage)+'</b></div><div class="storage-stat"><span>保存領域の保護</span><b>'+(persisted?'有効':'未保証')+'</b></div><div class="storage-stat"><span>推定上限</span><b>'+mb(estimate.quota)+'</b></div><p class="hint">ブラウザのサイトデータ削除、プライベートブラウズ、端末の空き容量不足などで消える可能性があります。大切な作品は .editool 形式でバックアップしてください。</p>','閉じる',closeModal);
  });
}
function changeRatio() {
  const val=$('#ratio-select').value;
  if(val==='custom') {
    showModal('カスタム解像度','<label>幅<input id="ratio-w" type="number" value="'+project.width+'"></label><label>高さ<input id="ratio-h" type="number" value="'+project.height+'"></label>','適用',()=>{
      pushUndo();project.width=clamp(Number($('#ratio-w').value)||1080,240,3840);project.height=clamp(Number($('#ratio-h').value)||1920,240,3840);
      renderAll();scheduleSave();closeModal();
    });return;
  }
  const [w,h]=val.split('x').map(Number);
  pushUndo();project.width=w;project.height=h;renderAll();scheduleSave();
}
function handleAction(action) {
  switch(action) {
    case 'home': saveNow();showHome();break;
    case 'undo':undo();break;
    case 'redo':redo();break;
    case 'play':playing?pausePlayback():startPlayback();break;
    case 'rewind':(playing&&playbackDirection<0)?pausePlayback():startRewind();break;
    case 'to-start':pausePlayback();setPlayhead(0);break;
    case 'to-end':pausePlayback();setPlayhead(projectEnd());break;
    case 'step-back':pausePlayback();setPlayhead(project.currentTime-1/project.fps);break;
    case 'step-forward':pausePlayback();setPlayhead(project.currentTime+1/project.fps);break;
    case 'add-media':$('#media-input').click();break;
    case 'quick-import':quickImportAfterCreate=true;newProjectModal();break;
    case 'add-text':addText();break;
    case 'add-shape':addShape();break;
    case 'add-null':addNull();break;
    case 'add-particle':addParticle();break;
    case 'add-track':addTrack();break;
    case 'split':splitSelected();break;
    case 'delete-selected':deleteSelected();break;
    case 'save-template':saveTemplate();break;
    case 'add-template':saveTemplate();break;
    case 'effect-add':addEffect();break;
    case 'keyframe':addKeyframe();break;
    case 'export':exportVideo();break;
    case 'backup':backupProject();break;
    case 'import-backup':$('#project-input').click();break;
    case 'project-delete':deleteProject();break;
    case 'modal-close':closeModal();break;
    case 'storage-info':storageInfo();break;
    case 'fullscreen': {
      const el=$('#preview-stage-wrap');
      if(document.fullscreenElement)document.exitFullscreen?.();else el.requestFullscreen?.().catch(()=>{});
      break;
    }
    case 'fit-preview':fitStage();break;
    case 'zoom-in':zoom=clamp(zoom+10,20,130);$('#timeline-zoom').value=zoom;renderTimeline();break;
    case 'zoom-out':zoom=clamp(zoom-10,20,130);$('#timeline-zoom').value=zoom;renderTimeline();break;
  }
}
function wireEvents() {
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-act]')?.dataset.act;
    if(action){handleAction(action);return;}
    const tab=e.target.closest('[data-tab]')?.dataset.tab;
    if(tab){activeTab=tab;renderInspector();return;}
    const open=e.target.closest('[data-open-project]')?.dataset.openProject;
    if(open){openProject(open);return;}
    const use=e.target.closest('[data-use-template]')?.dataset.useTemplate;
    if(use){useTemplate(use);return;}
    const trackAction=e.target.closest('[data-track-action]');
    if(trackAction){
      const tr=getTrack(e.target.closest('.track-row').dataset.track);
      pushUndo();
      if(trackAction.dataset.trackAction==='hide')tr.visible=tr.visible===false?true:false;
      else tr.locked=!tr.locked;
      renderTimeline();drawStage();scheduleSave();return;
    }
    const remove=e.target.closest('[data-effect-remove]');
    if(remove){pushUndo();getClip().effects.splice(Number(remove.dataset.effectRemove),1);renderInspector();drawStage();scheduleSave();return;}
  });
  document.addEventListener('change',e=>{
    if(e.target.matches('[data-field]')) changeField(e.target);
    if(e.target.matches('[data-project-field]')) changeProjectField(e.target);
    if(e.target.id==='ratio-select')changeRatio();
    if(e.target.dataset.effect!==undefined){
      const c=getClip(),idx=Number(e.target.dataset.effect);if(c?.effects[idx]){c.effects[idx].value=Number(e.target.value);drawStage();scheduleSave();const b=e.target.parentElement.querySelector('b');if(b)b.textContent=e.target.value;}
    }
  });
  document.addEventListener('click',e=>{
    if(e.target.matches('.create-project'))newProjectModal();
    if(e.target.closest('.modal-backdrop')&&e.target.classList.contains('modal-backdrop'))closeModal();
  });
  $('#media-input').addEventListener('change',e=>{importFiles(e.target.files);e.target.value='';});
  $('#project-input').addEventListener('change',e=>{const f=e.target.files[0];if(f)restoreBackup(f);e.target.value='';});
  $('#timeline-zoom').addEventListener('input',e=>{zoom=Number(e.target.value);renderTimeline();});
  $('#timeline-content').addEventListener('pointerdown',timelinePointerDown);
  window.addEventListener('pointermove',timelinePointerMove);
  window.addEventListener('pointerup',timelinePointerUp);
  canvas.addEventListener('pointerdown',canvasPointerDown);
  canvas.addEventListener('pointermove',canvasPointerMove);
  canvas.addEventListener('pointerup',()=>{if(dragState?.mode==='canvas'){dragState=null;scheduleSave();}});
  canvas.addEventListener('pointercancel',()=>{dragState=null;});
  window.addEventListener('resize',fitStage);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && playing) {
      // Browsers may suspend rendering/audio while backgrounded; preserve the playhead.
      saveNow();
    }
  });
  document.addEventListener('keydown',e=>{
    if(e.target.matches('input,textarea,select'))return;
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}
    else if(e.code==='Space'&&!$('#editor').classList.contains('hidden')){e.preventDefault();playing?pausePlayback():startPlayback();}
    else if(e.key==='Delete'||e.key==='Backspace'){deleteSelected();}
    else if(e.key==='ArrowLeft'){pausePlayback();setPlayhead(project.currentTime-1/project.fps);}
    else if(e.key==='ArrowRight'){pausePlayback();setPlayhead(project.currentTime+1/project.fps);}
  });
}
async function init() {
  canvas=$('#stage');ctx=canvas.getContext('2d',{alpha:false});
  try {db=await openDB();} catch(e) {
    console.error(e);toast('このブラウザでは端末内保存を利用できません','error');
  }
  wireEvents();requestPersistence();
  await loadHomeLists();
  if(!db) toast('IndexedDBが使えません。プライベートブラウズを解除してください','error');
}
init();
