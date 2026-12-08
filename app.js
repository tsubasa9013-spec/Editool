const BRANDING = window.BRANDING || { appIcon:'', logo:'', watermark:'' };

const $ = (id) => document.getElementById(id);
const state = { assets: [], tracks: [{id:1,name:'V1',clips:[]},{id:2,name:'V2',clips:[]},{id:3,name:'A1',clips:[]}], selected:new Set(), lastSelected:null, zoom:80, duration:60, playhead:0, playing:false, undo:[], redo:[] };
const video=$('videoPreview'), image=$('imagePreview');
function resetProject(){
  for(const asset of state.assets)URL.revokeObjectURL(asset.url);
  state.assets=[];state.tracks=[{id:1,name:'V1',clips:[]},{id:2,name:'V2',clips:[]},{id:3,name:'A1',clips:[]}];
  state.selected.clear();state.lastSelected=null;state.zoom=80;state.duration=60;state.playhead=0;state.undo=[];state.redo=[];
  $('assetList').innerHTML='<div class="empty-state">読み込んだ素材が<br>ここに表示されます</div>';
  video.pause();video.removeAttribute('src');video.load();video.hidden=true;
  image.removeAttribute('src');image.hidden=true;
  $('previewStage').querySelector('.preview-placeholder').hidden=false;
  $('previewStage').querySelector('.preview-placeholder span').textContent='素材をタイムラインに追加すると、ここで確認できます';
  $('zoomSlider').value=80;$('timecode').textContent='00:00:00.00';$('playBtn').textContent='▶';
  renderTimeline();renderInspector();
}
function enterEditor(files){resetProject();$('homeScreen').hidden=true;$('appShell').hidden=false;if(files&&files.length)importFiles(files)}
$('newProjectBtn').onclick=()=>enterEditor();
$('homeImportBtn').onclick=()=>$('homeFileInput').click();
$('homeFileInput').onchange=e=>enterEditor(e.target.files);
$('homeBtn').onclick=()=>{$('appShell').hidden=true;$('homeScreen').hidden=false;};
const fmt=(s)=>{const h=Math.floor(s/3600),m=Math.floor(s/60)%60,sec=Math.floor(s%60),cs=Math.floor((s%1)*100);return [h,m,sec].map(n=>String(n).padStart(2,'0')).join(':')+'.'+String(cs).padStart(2,'0')};
const esc=(s)=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function snapshot(){state.undo.push(JSON.stringify(state.tracks));if(state.undo.length>40)state.undo.shift();state.redo=[];updateHistoryButtons()}
function updateHistoryButtons(){ $('undoBtn').disabled=!state.undo.length; $('redoBtn').disabled=!state.redo.length; $('undoBtn').style.opacity=state.undo.length?'1':'.35'; $('redoBtn').style.opacity=state.redo.length?'1':'.35'; }
function restoreHistory(from,to){
  if(!from.length)return;
  to.push(JSON.stringify(state.tracks));
  state.tracks=JSON.parse(from.pop());
  state.selected.clear();state.lastSelected=null;
  renderTimeline();renderInspector();updateHistoryButtons();
}
$('undoBtn').onclick=()=>restoreHistory(state.undo,state.redo);
$('redoBtn').onclick=()=>restoreHistory(state.redo,state.undo);
function activeTrack(asset){return asset.type==='audio'?state.tracks.find(t=>t.name.startsWith('A')):state.tracks.find(t=>t.name==='V1')}
function importFiles(files){for(const file of files){if(!file.type.startsWith('video/')&&!file.type.startsWith('audio/')&&!file.type.startsWith('image/'))continue;const asset={id:crypto.randomUUID(),file,url:URL.createObjectURL(file),name:file.name,type:file.type.startsWith('video/')?'video':file.type.startsWith('audio/')?'audio':'image',duration:file.type.startsWith('audio/')||file.type.startsWith('video/')?8:5};state.assets.push(asset);addAssetCard(asset);addClip(asset)}}
function addAssetCard(a){const el=document.createElement('div');el.className='asset-item';el.innerHTML=`<div class="asset-thumb">${a.type==='image'?'<span>▧</span>':a.type==='audio'?'♫':'▶'}</div><div class="asset-meta"><strong>${esc(a.name)}</strong><span>${a.type.toUpperCase()} · ${a.duration.toFixed(1)}秒</span></div>`;el.addEventListener('dblclick',()=>previewAsset(a));$('assetList').querySelector('.empty-state')?.remove();$('assetList').append(el)}
function addClip(a){snapshot();const track=activeTrack(a);const clip={id:crypto.randomUUID(),assetId:a.id,start:state.playhead,duration:a.duration};track.clips.push(clip);renderTimeline();selectClip(clip.id)}
function renderTimeline(){document.querySelectorAll('#timelineInner > .playhead').forEach(el=>el.remove());const host=$('tracks');host.innerHTML='';const width=Math.max(700,state.duration*state.zoom);$('timelineInner').style.width=(width+95)+'px';$('ruler').style.width=width+'px';$('ruler').style.setProperty('--tick',state.zoom+'px');$('ruler').innerHTML=Array.from({length:Math.ceil(state.duration/5)+1},(_,i)=>`<span style="left:${i*5*state.zoom+4}px">${fmt(i*5)}</span>`).join('');for(const t of state.tracks){const row=document.createElement('div');row.className='track-row';row.innerHTML=`<div class="track-label">${t.name}</div><div class="track-content" data-track="${t.id}" style="background-size:${state.zoom}px 100%"></div>`;const content=row.querySelector('.track-content');for(const c of t.clips){const a=state.assets.find(x=>x.id===c.assetId);if(!a)continue;const el=document.createElement('div');el.className='clip '+a.type+(state.selected.has(c.id)?' selected':'');el.dataset.clip=c.id;el.style.left=(c.start*state.zoom)+'px';el.style.width=Math.max(28,c.duration*state.zoom)+'px';el.textContent=a.name;el.addEventListener('click',(e)=>{e.stopPropagation();if(e.ctrlKey||e.metaKey){state.selected.has(c.id)?state.selected.delete(c.id):state.selected.add(c.id);state.lastSelected=c.id;renderTimeline();renderInspector()}else if(e.shiftKey&&state.lastSelected){selectRange(c.id)}else selectClip(c.id)});el.addEventListener('dblclick',()=>previewAsset(a));el.addEventListener('pointerdown',startClipDrag);content.append(el)}host.append(row)}const head=document.createElement('div');head.className='playhead';head.style.left='95px';head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`;$('timelineInner').append(head);$('selectionInfo').textContent=state.selected.size?state.selected.size+'個の素材を選択中':'素材を選択してください';}
function selectClip(id){state.selected=new Set([id]);state.lastSelected=id;const clip=state.tracks.flatMap(t=>t.clips).find(c=>c.id===id);const asset=clip&&state.assets.find(a=>a.id===clip.assetId);if(asset)previewAsset(asset,false);renderTimeline();renderInspector()}
function selectRange(id){const all=state.tracks.flatMap(t=>t.clips);const a=all.findIndex(c=>c.id===state.lastSelected),b=all.findIndex(c=>c.id===id);if(a<0||b<0){selectClip(id);return}state.selected=new Set(all.slice(Math.min(a,b),Math.max(a,b)+1).map(c=>c.id));renderTimeline();renderInspector()}
function startClipDrag(e){if(e.button!==0)return;const id=e.currentTarget.dataset.clip;if(!state.selected.has(id)&&!e.ctrlKey&&!e.metaKey)selectClip(id);snapshot();const startX=e.clientX,selected=[...state.selected],original=new Map();for(const t of state.tracks)for(const c of t.clips)if(state.selected.has(c.id))original.set(c.id,c.start);const move=(ev)=>{const delta=(ev.clientX-startX)/state.zoom;for(const t of state.tracks)for(const c of t.clips)if(original.has(c.id))c.start=Math.max(0,original.get(c.id)+delta);renderTimeline()};const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up)};window.addEventListener('pointermove',move);window.addEventListener('pointerup',up,{once:true})}
function renderInspector(){const box=$('inspectorContent');const clips=state.tracks.flatMap(t=>t.clips).filter(c=>state.selected.has(c.id));if(!clips.length){box.innerHTML='<div class="empty-state">タイムライン上の素材を<br>選択すると設定できます</div>';return}if(clips.length>1){box.innerHTML=`<div class="selection-count">${clips.length}個の素材を複数選択中</div><p class="field"><label>まとめて時間移動（秒）</label><input id="batchShift" type="number" step="0.1" value="0"></p><button class="export-btn" id="applyShift">まとめて移動</button><p class="field"><label>選択素材</label><span>${clips.map(c=>esc(state.assets.find(a=>a.id===c.assetId)?.name||'')).join('<br>')}</span></p>`; $('applyShift').onclick=()=>{const d=Number($('batchShift').value)||0;snapshot();for(const c of clips)c.start=Math.max(0,c.start+d);renderTimeline()};return}const c=clips[0],a=state.assets.find(x=>x.id===c.assetId);box.innerHTML=`<div class="selection-count">${esc(a?.name||'素材')}</div><div class="field-row"><div class="field"><label>開始位置（秒）</label><input id="clipStart" type="number" min="0" step=".1" value="${c.start.toFixed(1)}"></div><div class="field"><label>長さ（秒）</label><input id="clipDuration" type="number" min=".1" step=".1" value="${c.duration.toFixed(1)}"></div></div><div class="field"><label>素材タイプ</label><input disabled value="${a?.type||''}"></div><button class="tool-btn" id="duplicateClip">複製</button>`; $('clipStart').onchange=()=>{snapshot();c.start=Math.max(0,Number($('clipStart').value)||0);renderTimeline()};$('clipDuration').onchange=()=>{snapshot();c.duration=Math.max(.1,Number($('clipDuration').value)||.1);renderTimeline()};$('duplicateClip').onclick=()=>{snapshot();const copy={...c,id:crypto.randomUUID(),start:c.start+c.duration};for(const t of state.tracks)if(t.clips.includes(c))t.clips.push(copy);selectClip(copy.id)}}
function showPreviewMessage(message){
  video.pause();video.hidden=true;image.hidden=true;
  const placeholder=$('previewStage').querySelector('.preview-placeholder');
  placeholder.hidden=false;placeholder.querySelector('span').textContent=message;
}
function previewAsset(a,autoplay=false){
  video.pause();video.hidden=true;image.hidden=true;
  const placeholder=$('previewStage').querySelector('.preview-placeholder');
  placeholder.hidden=true;
  if(a.type==='video'){
    video.onerror=()=>showPreviewMessage('この動画を再生できません。形式またはコーデックを確認してください');
    video.onloadedmetadata=()=>{
      video.currentTime=0;
      if(autoplay)video.play().catch(()=>showPreviewMessage('動画の再生を開始できませんでした'));
    };
    video.src=a.url;video.hidden=false;video.load();
  }else if(a.type==='image'){
    image.onerror=()=>showPreviewMessage('この画像を表示できません');
    image.onload=()=>{placeholder.hidden=true};
    image.src=a.url;image.hidden=false;
  }else{
    showPreviewMessage('音声素材：'+a.name);
  }
}
function deleteSelected(){if(!state.selected.size)return;snapshot();for(const t of state.tracks)t.clips=t.clips.filter(c=>!state.selected.has(c.id));state.selected.clear();renderTimeline();renderInspector()}
$('importBtn').onclick=$('dropZone').onclick=()=>$('fileInput').click();$('fileInput').onchange=e=>importFiles(e.target.files);$('dropZone').addEventListener('dragover',e=>{e.preventDefault();$('dropZone').classList.add('dragover')});$('dropZone').addEventListener('dragleave',()=>$('dropZone').classList.remove('dragover'));$('dropZone').addEventListener('drop',e=>{e.preventDefault();$('dropZone').classList.remove('dragover');importFiles(e.dataTransfer.files)});
$('zoomSlider').oninput=e=>{state.zoom=Number(e.target.value);renderTimeline()};$('zoomInBtn').onclick=()=>{$('zoomSlider').value=Math.min(180,Number($('zoomSlider').value)+10);$('zoomSlider').oninput({target:$('zoomSlider')})};$('zoomOutBtn').onclick=()=>{$('zoomSlider').value=Math.max(30,Number($('zoomSlider').value)-10);$('zoomSlider').oninput({target:$('zoomSlider')})};$('deleteBtn').onclick=deleteSelected;
$('addTrackBtn').onclick=()=>{const n=state.tracks.filter(t=>t.name.startsWith('V')).length+1;state.tracks.push({id:Date.now(),name:'V'+n,clips:[]});renderTimeline()};
let playbackFrame=0;
function syncPlaybackFrame(){
  if(video.hidden||video.paused){playbackFrame=0;return}
  state.playhead=video.currentTime||0;
  $('timecode').textContent=fmt(state.playhead);
  const head=document.querySelector('#timelineInner > .playhead');
  if(head)head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`;
  playbackFrame=requestAnimationFrame(syncPlaybackFrame);
}
function startPlaybackSync(){if(!playbackFrame)playbackFrame=requestAnimationFrame(syncPlaybackFrame)}
function stopPlaybackSync(){if(playbackFrame){cancelAnimationFrame(playbackFrame);playbackFrame=0}state.playhead=video.currentTime||0;$('timecode').textContent=fmt(state.playhead);const head=document.querySelector('#timelineInner > .playhead');if(head)head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`}
$('playBtn').onclick=()=>{if(video.hidden){const clip=state.tracks.flatMap(t=>t.clips).find(c=>state.selected.has(c.id));const asset=clip&&state.assets.find(a=>a.id===clip.assetId);if(asset?.type==='video')previewAsset(asset,false);else return}if(video.paused)video.play().catch(()=>showPreviewMessage('動画の再生を開始できませんでした'));else video.pause()};
video.onplay=()=>{$('playBtn').textContent='Ⅱ';startPlaybackSync()};
video.onpause=()=>{$('playBtn').textContent='▶';stopPlaybackSync()};
video.onended=()=>{stopPlaybackSync();state.playhead=video.duration||state.playhead};
video.ontimeupdate=()=>{if(video.paused)stopPlaybackSync()};

$('toStartBtn').onclick=()=>{video.currentTime=0;state.playhead=0;$('timecode').textContent=fmt(0);const head=document.querySelector('#timelineInner > .playhead');if(head)head.style.transform='translate3d(0,0,0)'};$('toEndBtn').onclick=()=>{video.currentTime=Number.isFinite(video.duration)?video.duration:0;};$('fitBtn').onclick=()=>{$('previewStage').style.maxHeight='none'};
$('exportBtn').onclick=()=>alert('書き出し機能は次の開発段階で実装します。現在は編集画面の基礎プロトタイプです。');
$('saveBtn').onclick=()=>{const data={version:1,tracks:state.tracks.map(t=>({...t,clips:t.clips.map(c=>({...c}))}))};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='editool-project.json';a.click();URL.revokeObjectURL(a.href)};
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();state.selected=new Set(state.tracks.flatMap(t=>t.clips.map(c=>c.id)));renderTimeline();renderInspector()}if(e.key==='Delete'||e.key==='Backspace'){if(!['INPUT','TEXTAREA'].includes(document.activeElement.tagName))deleteSelected()}if(e.key==='Escape'){state.selected.clear();renderTimeline();renderInspector()}});
$('assetList').addEventListener('dblclick',e=>{const item=e.target.closest('.asset-item');if(item){const i=[...$('assetList').children].indexOf(item);if(state.assets[i])previewAsset(state.assets[i])}});
renderTimeline();updateHistoryButtons();

const iconLink=document.querySelector('link[rel="icon"]');
if(BRANDING.appIcon){
  const iconData=BRANDING.appIcon.replace(/\s/g,'').trim();
  iconLink.href=iconData.startsWith('data:')?iconData:`data:image/png;base64,${iconData}`;
}
const brandMark=document.querySelector('.brand-mark');
if(BRANDING.logo){brandMark.textContent='';brandMark.style.background='center/contain no-repeat';brandMark.style.backgroundImage=`url("${BRANDING.logo}")`;}
if(BRANDING.watermark){$('watermark').textContent='';$('watermark').style.width='120px';$('watermark').style.height='36px';$('watermark').style.background='right bottom/contain no-repeat';$('watermark').style.backgroundImage=`url("${BRANDING.watermark}")`;}


/* Resizable workspace panels */
(function setupResizablePanels(){
  const workspace=$('appShell').querySelector('.workspace');
  const media=workspace.querySelector('.media-panel');
  const center=workspace.querySelector('.center-panel');
  const inspector=workspace.querySelector('.inspector-panel');
  const makeHandle=(name,extra='')=>{const el=document.createElement('div');el.className='resize-handle '+name+' '+extra;el.setAttribute('role','separator');el.setAttribute('aria-orientation',name==='vertical'?'horizontal':'vertical');el.tabIndex=0;return el};
  const mediaHandle=makeHandle('horizontal','media-resizer');
  const inspectorHandle=makeHandle('horizontal','inspector-resizer');
  const previewHandle=makeHandle('vertical','preview-resizer');
  media.after(mediaHandle);
  center.after(inspectorHandle);
  center.querySelector('.preview-panel').after(previewHandle);
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  try{
    const saved=JSON.parse(localStorage.getItem('editool-panel-sizes')||'{}');
    if(saved.media)workspace.style.setProperty('--media-width',saved.media+'px');
    if(saved.inspector)workspace.style.setProperty('--inspector-width',saved.inspector+'px');
    if(saved.preview)center.style.setProperty('--preview-height',saved.preview+'px');
  }catch(_){}
  let sizes={media:245,inspector:260,preview:300};
  function beginDrag(e,type,handle){
    if(e.button!==0)return;
    e.preventDefault();handle.classList.add('dragging');
    const wsRect=workspace.getBoundingClientRect(),centerRect=center.getBoundingClientRect();
    const start={x:e.clientX,y:e.clientY,media:media.getBoundingClientRect().width,inspector:inspector.getBoundingClientRect().width,preview:center.querySelector('.preview-panel').getBoundingClientRect().height};
    const move=ev=>{
      if(type==='media'){sizes.media=clamp(start.media+ev.clientX-start.x,170,440);workspace.style.setProperty('--media-width',sizes.media+'px')}
      if(type==='inspector'){sizes.inspector=clamp(start.inspector-(ev.clientX-start.x),190,440);workspace.style.setProperty('--inspector-width',sizes.inspector+'px')}
      if(type==='preview'){sizes.preview=clamp(start.preview+ev.clientY-start.y,160,Math.max(160,centerRect.height-190));center.style.setProperty('--preview-height',sizes.preview+'px')}
    };
    const end=()=>{
      handle.classList.remove('dragging');window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);
      try{localStorage.setItem('editool-panel-sizes',JSON.stringify({media:sizes.media,inspector:sizes.inspector,preview:sizes.preview}))}catch(_){}
    };
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',end,{once:true});
  }
  mediaHandle.addEventListener('pointerdown',e=>beginDrag(e,'media',mediaHandle));
  inspectorHandle.addEventListener('pointerdown',e=>beginDrag(e,'inspector',inspectorHandle));
  previewHandle.addEventListener('pointerdown',e=>beginDrag(e,'preview',previewHandle));
  for(const [handle,key,min,max,step] of [[mediaHandle,'media',170,440,12],[inspectorHandle,'inspector',190,440,12],[previewHandle,'preview',160,700,12]]){
    handle.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();const dir=(e.key==='ArrowRight'||e.key==='ArrowDown')?1:-1;
      sizes[key]=clamp((sizes[key]||({media:245,inspector:260,preview:300}[key]))+dir*step,min,max);
      if(key==='media')workspace.style.setProperty('--media-width',sizes[key]+'px');
      if(key==='inspector')workspace.style.setProperty('--inspector-width',sizes[key]+'px');
      if(key==='preview')center.style.setProperty('--preview-height',sizes[key]+'px');
      try{localStorage.setItem('editool-panel-sizes',JSON.stringify(sizes))}catch(_){}
    });
  }
})();
