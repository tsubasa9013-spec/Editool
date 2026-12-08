const BRANDING = window.BRANDING || { appIcon:'', logo:'', watermark:'' };

const $ = (id) => document.getElementById(id);
const state = { assets: [], tracks: [{id:1,name:'V1',clips:[]},{id:2,name:'V2',clips:[]},{id:3,name:'A1',clips:[]}], selected:new Set(), lastSelected:null, zoom:80, duration:60, playhead:0, playing:false, undo:[], redo:[], aspect:{width:1920,height:1080}, projectId:null, projectName:'無題のプロジェクト' };
const video=$('videoPreview'), image=$('imagePreview'), canvas=$('previewCanvas'), ctx=$('previewCanvas').getContext('2d');
const mediaElements=new Map();
let compositeFrame=0, playbackStartedAt=0, playbackOffset=0;
function prepareAssetMedia(asset){
  if(mediaElements.has(asset.id))return mediaElements.get(asset.id);
  let el;
  if(asset.type==='video'||asset.type==='audio'){
    el=document.createElement(asset.type);
    el.preload='auto';el.playsInline=true;el.src=asset.url;
    if(asset.type==='video'){
      el.muted=false;
      el.addEventListener('loadedmetadata',()=>{
        if(Number.isFinite(el.duration)&&el.duration>0){
          asset.duration=el.duration;
          let changed=false;
          for(const clip of state.tracks.flatMap(t=>t.clips).filter(c=>c.assetId===asset.id&&c.durationAuto===true)){
            clip.duration=el.duration;clip.durationAuto=false;changed=true;
          }
          if(changed)renderTimeline();
          if([...state.selected].some(id=>state.tracks.some(t=>t.clips.some(c=>c.id===id&&c.assetId===asset.id))))renderInspector();
          drawComposite(state.playhead);
        }
      });
      for(const eventName of ['loadeddata','canplay','seeked'])el.addEventListener(eventName,()=>drawComposite(state.playhead));
      el.addEventListener('error',()=>{asset.mediaError=true;drawComposite(state.playhead)});
    }
    el.load();
  }else{
    el=new Image();
    el.onload=()=>drawComposite(state.playhead);
    el.onerror=()=>{asset.mediaError=true;drawComposite(state.playhead)};
    el.src=asset.url;
  }
  mediaElements.set(asset.id,el);return el;
}
function timelineEnd(){return Math.max(0,...state.tracks.flatMap(t=>t.clips.map(c=>c.start+c.duration)))}
function drawComposite(time){
  const w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#08090d';ctx.fillRect(0,0,w,h);
  let visible=0,activeVisual=0,loadingVideo=false,failedVideo=false;
  for(const track of state.tracks){
    for(const clip of track.clips){
      if(time<clip.start||time>=clip.start+clip.duration)continue;
      const asset=state.assets.find(a=>a.id===clip.assetId);if(!asset)continue;
      if(asset.type==='video'){
        activeVisual++;
        const el=prepareAssetMedia(asset);
        if(el.readyState>=2&&el.videoWidth&&el.videoHeight){if(drawMediaContain(el,el.videoWidth,el.videoHeight,w,h,clip))visible++}
        else if(asset.mediaError||el.error)failedVideo=true;
        else loadingVideo=true;
      }else if(asset.type==='image'){
        activeVisual++;
        const el=prepareAssetMedia(asset);
        if(el.complete&&el.naturalWidth){if(drawMediaContain(el,el.naturalWidth,el.naturalHeight,w,h,clip))visible++}
      }
    }
  }
  const placeholder=$('previewStage').querySelector('.preview-placeholder');
  placeholder.hidden=visible>0;
  if(!visible){
    const message=failedVideo?'動画を読み込めません。動画形式・コーデックに対応しているか確認してください':
      loadingVideo?'動画を読み込み中…':
      activeVisual?'画像を読み込んでいます…':
      state.assets.length?'この時間に表示する映像・画像クリップはありません':
      '素材をタイムラインに追加すると、ここで確認できます';
    placeholder.querySelector('span').textContent=message;
  }
}
function drawMediaContain(el,mw,mh,w,h,clip){
  const scale=Math.min(w/mw,h/mh),dw=mw*scale,dh=mh*scale;
  const x=Number.isFinite(clip?.x)?clip.x:(w-dw)/2;
  const y=Number.isFinite(clip?.y)?clip.y:(h-dh)/2;
  try{ctx.drawImage(el,x,y,dw,dh);return true}catch(_){return false}
}
function updateCompositePlayback(){
  if(!state.playing)return;
  state.playhead=Math.min(playbackOffset+(performance.now()-playbackStartedAt)/1000,timelineEnd());
  $('timecode').textContent=fmt(state.playhead);
  const head=document.querySelector('#timelineInner > .playhead');
  if(head)head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`;
  const activeIds=new Set();
  for(const track of state.tracks)for(const clip of track.clips){
    const asset=state.assets.find(a=>a.id===clip.assetId);if(!asset||!['video','audio'].includes(asset.type))continue;
    const el=prepareAssetMedia(asset),inside=state.playhead>=clip.start&&state.playhead<clip.start+clip.duration;
    if(inside){
      activeIds.add(asset.id);
      const target=state.playhead-clip.start;
      if(Math.abs((el.currentTime||0)-target)>.22){try{el.currentTime=target}catch(_){}}
      if(el.paused)el.play().catch(()=>{});
    }else if(!el.paused)el.pause();
  }
  drawComposite(state.playhead);
  if(state.playhead>=timelineEnd()){pauseComposite();state.playhead=timelineEnd();drawComposite(state.playhead);return}
  compositeFrame=requestAnimationFrame(updateCompositePlayback);
}
function playComposite(){
  if(state.playhead>=timelineEnd())state.playhead=0;
  state.playing=true;playbackOffset=state.playhead;playbackStartedAt=performance.now();
  $('playBtn').textContent='Ⅱ';updateCompositePlayback();
}
function pauseComposite(){
  state.playing=false;if(compositeFrame){cancelAnimationFrame(compositeFrame);compositeFrame=0}
  for(const el of mediaElements.values())if(el instanceof HTMLMediaElement)el.pause();
  $('playBtn').textContent='▶';$('timecode').textContent=fmt(state.playhead);
}
function seekComposite(time){
  state.playhead=Math.max(0,Math.min(Number(time)||0,timelineEnd()));
  if(state.playing){pauseComposite();playComposite()}
  else{
    for(const track of state.tracks)for(const clip of track.clips){const asset=state.assets.find(a=>a.id===clip.assetId);if(asset?.type==='video'){const el=prepareAssetMedia(asset);if(state.playhead>=clip.start&&state.playhead<clip.start+clip.duration){if(el.readyState>=1){try{el.currentTime=state.playhead-clip.start}catch(_){}}else el.addEventListener('loadedmetadata',()=>{if(state.playhead>=clip.start&&state.playhead<clip.start+clip.duration){try{el.currentTime=state.playhead-clip.start}catch(_){}}},{once:true})}}}
    drawComposite(state.playhead);
  }
  $('timecode').textContent=fmt(state.playhead);
  const head=document.querySelector('#timelineInner > .playhead');if(head)head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`;
}
function resetProject(){
  for(const asset of state.assets)URL.revokeObjectURL(asset.url);
  state.assets=[];state.tracks=[{id:1,name:'V1',clips:[]},{id:2,name:'V2',clips:[]},{id:3,name:'A1',clips:[]}];
  state.selected.clear();state.lastSelected=null;state.zoom=80;state.duration=60;state.playhead=0;state.undo=[];state.redo=[];
  $('assetList').innerHTML='<div class="empty-state">読み込んだ素材が<br>ここに表示されます</div>';
  pauseComposite();for(const el of mediaElements.values())if(el instanceof HTMLMediaElement){el.pause();el.removeAttribute('src');el.load()}mediaElements.clear();video.pause();video.removeAttribute('src');video.load();video.hidden=true;
  image.removeAttribute('src');image.hidden=true;ctx.clearRect(0,0,canvas.width,canvas.height);
  $('previewStage').querySelector('.preview-placeholder').hidden=false;
  $('previewStage').querySelector('.preview-placeholder span').textContent='素材をタイムラインに追加すると、ここで確認できます';
  $('zoomSlider').value=80;$('timecode').textContent='00:00:00.00';$('playBtn').textContent='▶';
  renderTimeline();renderInspector();
}
function enterEditor(files){resetProject();$('homeScreen').hidden=true;$('projectSetup').hidden=true;$('appShell').hidden=false;if(files&&files.length)importFiles(files)}
let selectedRatio='16:9';
function openProjectSetup(){ $('projectSetup').hidden=false;selectedRatio='16:9';document.querySelectorAll('.ratio-option').forEach(b=>b.classList.toggle('active',b.dataset.ratio===selectedRatio));$('customRatio').hidden=true }
$('newProjectBtn').onclick=openProjectSetup;
$('closeSetupBtn').onclick=$('cancelSetupBtn').onclick=()=>$('projectSetup').hidden=true;
document.querySelectorAll('.ratio-option').forEach(btn=>btn.onclick=()=>{selectedRatio=btn.dataset.ratio;document.querySelectorAll('.ratio-option').forEach(b=>b.classList.toggle('active',b===btn));$('customRatio').hidden=selectedRatio!=='custom'});
function applyProjectAspect(){canvas.width=state.aspect.width;canvas.height=state.aspect.height;const ratio=state.aspect.width/state.aspect.height;$('previewStage').style.aspectRatio=state.aspect.width+'/'+state.aspect.height;$('previewStage').style.setProperty('--preview-ratio',String(ratio));$('previewViewport').style.setProperty('--preview-ratio',String(ratio));$('previewResolution').textContent=state.aspect.width+' × '+state.aspect.height;drawComposite(state.playhead)}
$('createProjectBtn').onclick=()=>{let w=16,h=9;if(selectedRatio==='9:16'){w=1080;h=1920}else if(selectedRatio==='1:1'){w=1080;h=1080}else if(selectedRatio==='4:3'){w=1440;h=1080}else if(selectedRatio==='custom'){w=Math.max(1,Math.min(7680,Number($('customWidth').value)||1920));h=Math.max(1,Math.min(7680,Number($('customHeight').value)||1080))}state.aspect={width:w,height:h};state.projectId=null;state.projectName='無題のプロジェクト';enterEditor();applyProjectAspect()};
$('homeImportBtn').onclick=()=>$('homeFileInput').click();
$('homeFileInput').onchange=e=>enterEditor(e.target.files);
$('homeBtn').onclick=()=>{$('appShell').hidden=true;$('homeScreen').hidden=false;refreshHomeLibrary();};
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
function importFiles(files){for(const file of files){if(!file.type.startsWith('video/')&&!file.type.startsWith('audio/')&&!file.type.startsWith('image/'))continue;const asset={id:crypto.randomUUID(),file,url:URL.createObjectURL(file),name:file.name,type:file.type.startsWith('video/')?'video':file.type.startsWith('audio/')?'audio':'image',duration:file.type.startsWith('audio/')||file.type.startsWith('video/')?8:5};state.assets.push(asset);prepareAssetMedia(asset);addAssetCard(asset);addClip(asset)}}
function addAssetCard(a){const el=document.createElement('div');el.className='asset-item';el.innerHTML=`<div class="asset-thumb">${a.type==='image'?'<span>▧</span>':a.type==='audio'?'♫':'▶'}</div><div class="asset-meta"><strong>${esc(a.name)}</strong><span>${a.type.toUpperCase()} · ${a.duration.toFixed(1)}秒</span></div>`;$('assetList').querySelector('.empty-state')?.remove();$('assetList').append(el)}
function addClip(a){snapshot();const track=activeTrack(a);const clip={id:crypto.randomUUID(),assetId:a.id,start:state.playhead,duration:a.duration,durationAuto:true,x:null,y:null};track.clips.push(clip);renderTimeline();selectClip(clip.id)}
function renderTimeline(){document.querySelectorAll('#timelineInner > .playhead').forEach(el=>el.remove());const host=$('tracks');host.innerHTML='';const width=Math.max(700,state.duration*state.zoom);$('timelineInner').style.width=(width+95)+'px';$('ruler').style.width=width+'px';$('ruler').style.setProperty('--tick',state.zoom+'px');$('ruler').innerHTML=Array.from({length:Math.ceil(state.duration/5)+1},(_,i)=>`<span style="left:${i*5*state.zoom+4}px">${fmt(i*5)}</span>`).join('');for(const t of state.tracks){const row=document.createElement('div');row.className='track-row';row.dataset.track=t.id;row.innerHTML=`<div class="track-label">${t.name}</div><div class="track-content" data-track="${t.id}" style="background-size:${state.zoom}px 100%"></div>`;const content=row.querySelector('.track-content');content.addEventListener('click',e=>{if(e.target===content){const rect=content.getBoundingClientRect();seekComposite(Math.max(0,(e.clientX-rect.left)/state.zoom))}});for(const c of t.clips){const a=state.assets.find(x=>x.id===c.assetId);if(!a)continue;const el=document.createElement('div');el.className='clip '+a.type+(state.selected.has(c.id)?' selected':'');el.dataset.clip=c.id;el.style.left=(c.start*state.zoom)+'px';el.style.width=Math.max(28,c.duration*state.zoom)+'px';el.textContent=a.name;el.addEventListener('click',(e)=>{e.stopPropagation();if(e.ctrlKey||e.metaKey){state.selected.has(c.id)?state.selected.delete(c.id):state.selected.add(c.id);state.lastSelected=c.id;renderTimeline();renderInspector()}else if(e.shiftKey&&state.lastSelected){selectRange(c.id)}else selectClip(c.id)});el.addEventListener('dblclick',()=>seekComposite(c.start));el.addEventListener('pointerdown',startClipDrag);content.append(el)}host.append(row)}const head=document.createElement('div');head.className='playhead';head.style.left='95px';head.style.transform=`translate3d(${state.playhead*state.zoom}px,0,0)`;$('timelineInner').append(head);$('selectionInfo').textContent=state.selected.size?state.selected.size+'個の素材を選択中':'素材を選択してください';}
function selectClip(id){state.selected=new Set([id]);state.lastSelected=id;renderTimeline();renderInspector()}
function selectRange(id){const all=state.tracks.flatMap(t=>t.clips);const a=all.findIndex(c=>c.id===state.lastSelected),b=all.findIndex(c=>c.id===id);if(a<0||b<0){selectClip(id);return}state.selected=new Set(all.slice(Math.min(a,b),Math.max(a,b)+1).map(c=>c.id));renderTimeline();renderInspector()}
function startClipDrag(e){
  if(e.button!==0)return;e.preventDefault();
  const id=e.currentTarget.dataset.clip;
  if(!state.selected.has(id)&&!e.ctrlKey&&!e.metaKey)selectClip(id);
  snapshot();
  const startX=e.clientX,selected=[...state.selected],clipRefs=new Map(),original=new Map();
  let originTrackIndex=0,targetTrackIndex=0;
  state.tracks.forEach((track,index)=>track.clips.forEach(clip=>{
    if(state.selected.has(clip.id)){clipRefs.set(clip.id,clip);original.set(clip.id,{start:clip.start,trackIndex:index});}
    if(clip.id===id)originTrackIndex=index;
  }));
  targetTrackIndex=originTrackIndex;
  const move=ev=>{
    const row=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.track-row');
    if(row){const found=state.tracks.findIndex(t=>String(t.id)===row.dataset.track);if(found>=0)targetTrackIndex=found;}
    const delta=(ev.clientX-startX)/state.zoom;
    for(const track of state.tracks)track.clips=track.clips.filter(c=>!state.selected.has(c.id));
    for(const selectedId of selected){
      const clip=clipRefs.get(selectedId),base=original.get(selectedId);if(!clip||!base)continue;
      clip.start=Math.max(0,base.start+delta);
      const destination=Math.max(0,Math.min(state.tracks.length-1,base.trackIndex+(targetTrackIndex-originTrackIndex)));
      state.tracks[destination].clips.push(clip);
    }
    renderTimeline();
  };
  const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);renderTimeline();renderInspector();drawComposite(state.playhead)};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up,{once:true});
}
function getClipDefaultPosition(asset){const el=mediaElements.get(asset?.id);const mw=asset?.type==='video'?el?.videoWidth:el?.naturalWidth;const mh=asset?.type==='video'?el?.videoHeight:el?.naturalHeight;if(!mw||!mh)return {x:0,y:0};const scale=Math.min(canvas.width/mw,canvas.height/mh);return {x:(canvas.width-mw*scale)/2,y:(canvas.height-mh*scale)/2}}
function getClipPosition(clip,asset){const base=getClipDefaultPosition(asset);return {x:Number.isFinite(clip.x)?clip.x:base.x,y:Number.isFinite(clip.y)?clip.y:base.y}}
function renderInspector(){const box=$('inspectorContent');const clips=state.tracks.flatMap(t=>t.clips).filter(c=>state.selected.has(c.id));if(!clips.length){box.innerHTML='<div class="empty-state">タイムライン上の素材を<br>選択すると設定できます</div>';return}if(clips.length>1){box.innerHTML=`<div class="selection-count">${clips.length}個の素材を複数選択中</div><p class="field"><label>まとめて時間移動（秒）</label><input id="batchShift" type="number" step="0.1" value="0"></p><button class="export-btn" id="applyShift">まとめて移動</button><p class="field"><label>選択素材</label><span>${clips.map(c=>esc(state.assets.find(a=>a.id===c.assetId)?.name||'')).join('<br>')}</span></p>`; $('applyShift').onclick=()=>{const d=Number($('batchShift').value)||0;snapshot();for(const c of clips)c.start=Math.max(0,c.start+d);renderTimeline()};return}const c=clips[0],a=state.assets.find(x=>x.id===c.assetId),pos=getClipPosition(c,a);box.innerHTML=`<div class="selection-count">${esc(a?.name||'素材')}</div><div class="field-row"><div class="field"><label>開始位置（秒）</label><input id="clipStart" type="number" min="0" step=".1" value="${c.start.toFixed(1)}"></div><div class="field"><label>長さ（秒）</label><input id="clipDuration" type="number" min=".1" step=".1" value="${c.duration.toFixed(1)}"></div></div><div class="field-row"><div class="field"><label>X座標（px）</label><input id="positionX" type="number" step="1" value="${Math.round(pos.x)}"></div><div class="field"><label>Y座標（px）</label><input id="positionY" type="number" step="1" value="${Math.round(pos.y)}"></div></div><div class="field"><label>素材タイプ</label><input disabled value="${a?.type||''}"></div><button class="tool-btn" id="duplicateClip">複製</button>`; $('clipStart').onchange=()=>{snapshot();c.start=Math.max(0,Number($('clipStart').value)||0);renderTimeline()};$('clipDuration').onchange=()=>{snapshot();c.duration=Math.max(.1,Number($('clipDuration').value)||.1);c.durationAuto=false;renderTimeline()};$('positionX').onchange=()=>{snapshot();c.x=Number($('positionX').value)||0;drawComposite(state.playhead)};$('positionY').onchange=()=>{snapshot();c.y=Number($('positionY').value)||0;drawComposite(state.playhead)};$('duplicateClip').onclick=()=>{snapshot();const copy={...c,id:crypto.randomUUID(),start:c.start+c.duration};for(const t of state.tracks)if(t.clips.includes(c))t.clips.push(copy);selectClip(copy.id)}}
canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  const active=[];
  for(const track of state.tracks)for(const clip of track.clips){
    if(state.playhead>=clip.start&&state.playhead<clip.start+clip.duration){
      const asset=state.assets.find(a=>a.id===clip.assetId);
      if(asset&&['video','image'].includes(asset.type))active.push({clip,asset});
    }
  }
  const chosen=active[active.length-1];if(!chosen)return;
  if(!state.selected.has(chosen.clip.id))selectClip(chosen.clip.id);
  const rect=canvas.getBoundingClientRect(),scaleX=canvas.width/rect.width,scaleY=canvas.height/rect.height;
  const original=getClipPosition(chosen.clip,chosen.asset);
  snapshot();
  const move=ev=>{chosen.clip.x=original.x+(ev.clientX-e.clientX)*scaleX;chosen.clip.y=original.y+(ev.clientY-e.clientY)*scaleY;drawComposite(state.playhead)};
  const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);renderInspector();drawComposite(state.playhead)};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up,{once:true});
});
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
$('playBtn').onclick=()=>state.playing?pauseComposite():playComposite();
$('toStartBtn').onclick=()=>seekComposite(0);
$('toEndBtn').onclick=()=>seekComposite(timelineEnd());
function togglePreviewFullscreen(){const panel=$('previewPanel');if(panel.classList.contains('preview-fullscreen-fallback')){panel.classList.remove('preview-fullscreen-fallback');return}if(document.fullscreenElement===panel){document.exitFullscreen?.();return}if(panel.requestFullscreen){panel.requestFullscreen().catch(()=>panel.classList.add('preview-fullscreen-fallback'))}else panel.classList.add('preview-fullscreen-fallback')}
$('fitBtn').onclick=togglePreviewFullscreen;
document.addEventListener('fullscreenchange',()=>{$('fitBtn').textContent=document.fullscreenElement===$('previewPanel')?'⤢':'⛶';$('fitBtn').title=document.fullscreenElement===$('previewPanel')?'全画面を終了':'プレビューを全画面表示'});
$('exportBtn').onclick=()=>alert('書き出し機能は次の開発段階で実装します。現在は編集画面の基礎プロトタイプです。');
/* IndexedDB project and template library */
function openLibraryDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open('EditoolLibrary',1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('projects'))db.createObjectStore('projects',{keyPath:'id'});if(!db.objectStoreNames.contains('templates'))db.createObjectStore('templates',{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function libraryPut(store,record){return openLibraryDB().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(record);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}}))}
function libraryGetAll(store){return openLibraryDB().then(db=>new Promise((resolve,reject)=>{const req=db.transaction(store,'readonly').objectStore(store).getAll();req.onsuccess=()=>{db.close();resolve(req.result||[])};req.onerror=()=>{db.close();reject(req.error)}}))}
function libraryGet(store,id){return openLibraryDB().then(db=>new Promise((resolve,reject)=>{const req=db.transaction(store,'readonly').objectStore(store).get(id);req.onsuccess=()=>{db.close();resolve(req.result)};req.onerror=()=>{db.close();reject(req.error)}}))}
function makeProjectRecord(name){return {id:state.projectId||crypto.randomUUID(),name:name,updatedAt:Date.now(),aspect:state.aspect,tracks:state.tracks.map(t=>({...t,clips:t.clips.map(c=>({...c}))})),assets:state.assets.map(a=>({id:a.id,name:a.name,type:a.type,duration:a.duration,blob:a.file}))}}
async function saveLibraryRecord(asTemplate){const name=prompt(asTemplate?'テンプレート名':'プロジェクト名',state.projectName||'無題のプロジェクト');if(!name||!name.trim())return;const record=makeProjectRecord(name.trim());try{await libraryPut(asTemplate?'templates':'projects',record);if(!asTemplate){state.projectId=record.id;state.projectName=record.name}await refreshHomeLibrary();alert(asTemplate?'テンプレートを保存しました':'プロジェクトを保存しました')}catch(err){console.error(err);alert('保存できませんでした。ブラウザのIndexedDBが利用できるか確認してください')}}
async function loadLibraryRecord(store,id){try{const record=await libraryGet(store,id);if(!record)return;resetProject();$('homeScreen').hidden=true;$('projectSetup').hidden=true;$('appShell').hidden=false;state.projectId=store==='projects'?record.id:null;state.projectName=record.name;state.aspect=record.aspect||{width:1920,height:1080};state.tracks=record.tracks||state.tracks;state.assets=(record.assets||[]).map(a=>{const file=new File([a.blob],a.name,{type:a.blob.type||''});const asset={...a,file,url:URL.createObjectURL(file)};prepareAssetMedia(asset);return asset});$('assetList').innerHTML='';if(!state.assets.length)$('assetList').innerHTML='<div class="empty-state">読み込んだ素材が<br>ここに表示されます</div>';state.assets.forEach(addAssetCard);state.selected.clear();state.undo=[];state.redo=[];renderTimeline();renderInspector();updateHistoryButtons();applyProjectAspect()}catch(err){console.error(err);alert('プロジェクトを開けませんでした')}}
async function refreshHomeLibrary(){try{const results=await Promise.all([libraryGetAll('projects'),libraryGetAll('templates')]);function render(host,items,store){host.innerHTML='';if(!items.length){host.textContent=store==='projects'?'保存済みプロジェクトはありません':'テンプレートはありません';host.className='saved-list library-empty';return}host.className='saved-list';items.sort((a,b)=>b.updatedAt-a.updatedAt).forEach(item=>{const card=document.createElement('div');card.className='saved-card';const info=document.createElement('div');info.className='saved-info';const title=document.createElement('strong');title.textContent=item.name;const meta=document.createElement('span');meta.textContent=new Date(item.updatedAt).toLocaleString('ja-JP')+' · '+item.aspect.width+':'+item.aspect.height;info.append(title,meta);const button=document.createElement('button');button.className='tool-btn';button.textContent=store==='projects'?'開く':'テンプレートを使う';button.onclick=()=>loadLibraryRecord(store,item.id);card.append(info,button);host.append(card)})}render($('savedProjects'),results[0],'projects');render($('savedTemplates'),results[1],'templates')}catch(err){console.warn(err);$('savedProjects').textContent='保存機能を利用できません';$('savedTemplates').textContent='保存機能を利用できません'}}
$('saveBtn').onclick=()=>saveLibraryRecord(false);
$('saveTemplateBtn').onclick=()=>saveLibraryRecord(true);
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();state.selected=new Set(state.tracks.flatMap(t=>t.clips.map(c=>c.id)));renderTimeline();renderInspector()}if(e.key==='Delete'||e.key==='Backspace'){if(!['INPUT','TEXTAREA'].includes(document.activeElement.tagName))deleteSelected()}if(e.key==='Escape'){const preview=$('previewPanel');if(preview.classList.contains('preview-fullscreen-fallback'))preview.classList.remove('preview-fullscreen-fallback');state.selected.clear();renderTimeline();renderInspector()}});
$('assetList').addEventListener('dblclick',e=>{const item=e.target.closest('.asset-item');if(item){const i=[...$('assetList').children].indexOf(item);const asset=state.assets[i];const clip=asset&&state.tracks.flatMap(t=>t.clips).find(c=>c.assetId===asset.id);if(clip)seekComposite(clip.start)}});
renderTimeline();updateHistoryButtons();refreshHomeLibrary();

const iconLink=document.querySelector('link[rel="icon"]');
if(BRANDING.appIcon){
  const iconData=BRANDING.appIcon.replace(/\s/g,'').trim();
  iconLink.href=iconData.startsWith('data:')?iconData:`data:image/png;base64,${iconData}`;
}
const brandMark=document.querySelector('.brand-mark');
if(BRANDING.logo||BRANDING.appIcon){const logo=BRANDING.logo||(BRANDING.appIcon.startsWith('data:')?BRANDING.appIcon:'data:image/png;base64,'+BRANDING.appIcon.replace(/\s/g,''));brandMark.textContent='';brandMark.style.background='center/contain no-repeat';brandMark.style.backgroundImage=`url("${logo}")`;}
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
  function resetPanelSizes(){sizes={media:245,inspector:260,preview:300};workspace.style.setProperty('--media-width','245px');workspace.style.setProperty('--inspector-width','260px');center.style.setProperty('--preview-height','300px');try{localStorage.setItem('editool-panel-sizes',JSON.stringify(sizes))}catch(_){}}
  for(const handle of [mediaHandle,inspectorHandle,previewHandle])handle.addEventListener('dblclick',e=>{e.preventDefault();resetPanelSizes()});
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
