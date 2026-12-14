/* Source times are observations. Keep the visible raster until its successor is ready. */
function mountStormPlayback(map, parent, onFrame, onUnavailable) {
  const panel=document.createElement('fieldset');
  panel.className='cy-playback';panel.hidden=true;
  panel.innerHTML=`<legend>Infrared animation</legend>
    <label>History <select data-window><option value="6">6 hours</option><option value="12">12 hours</option><option value="24" selected>24 hours</option></select></label>
    <button type="button" data-play>Play</button><button type="button" data-pause>Pause</button><button type="button" data-replay>Replay</button>
    <button type="button" data-latest>Go to latest</button>
    <label><input type="checkbox" data-loop> Loop</label>
    <label>Speed <select data-speed><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
    <label class="cy-frame-time">Observation <input type="range" data-frame min="0" step="1" aria-label="Satellite observation frame"></label>
    <output></output><small data-age></small><small class="cy-fix-time"></small>`;
  parent.append(panel);
  const get=k=>panel.querySelector('[data-'+k+']'),slider=get('frame'),output=panel.querySelector('output');
  const iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  let opacity=1,product,times=[],front,pending,desired,timer,deadline,playing=false,serial=0,follow=true;
  function remove(id){
    if(map.getLayer(id))map.removeLayer(id);
    if(map.getSource(id))map.removeSource(id);
  }
  function cancel(){
    clearTimeout(deadline);
    if(pending){const id=pending.id;pending=null;remove(id);}
  }
  function updateAge(){
    if(document.hidden||panel.closest("[hidden]"))return;
    const latest=follow && front && front.t===times.at(-1);
    get('latest').disabled=!times.length || Boolean(latest);
    const minutes=front?Math.max(0,Math.floor((Date.now()-front.t)/60000)):0;
    get('age').textContent=front?(latest?'Latest available':playing?'Playback':follow?'Previous frame':'Paused')+
      ' · Satellite image '+(minutes?minutes+' min ago':'just now'):'';
  }
  let ageTimer;
  function controls(){
    updateAge();
    slider.max=Math.max(0,times.length-1);slider.disabled=times.length<2;
    get('play').disabled=playing || times.length<2;get('pause').disabled=!playing;
    get('replay').disabled=times.length<2;
  }
  function pause(){playing=false;clearTimeout(timer);controls();}
  function schedule(){
    clearTimeout(timer);
    if(!playing || pending)return;
    timer=setTimeout(()=>{
      let next=times.findIndex(t=>t>desired);
      if(next<0){if(!get('loop').checked){follow=true;pause();return;}next=0;}
      show(times[next]);
    },900/Number(get('speed').value));
  }
  function show(t){
    if(!Number.isFinite(t))return;
    desired=t;
    if(!playing || !front)slider.value=times.indexOf(t);
    if(pending?.t===t)return;
    cancel();
    if(front?.t===t && front.product===product.description){slider.value=times.indexOf(t);updateAge();schedule();return;}
    const id='storm-scan-'+(++serial);
    pending={id,t,product:product.description};
    map.addSource(id,{type:'raster',tiles:[product.tileAt(t)],tileSize:256,maxzoom:product.maxzoom,attribution:product.regional?'NASA GIBS':'UW–Madison SSEC RealEarth'});
    map.addLayer({id,type:'raster',source:id,paint:{'raster-opacity':front?Math.min(0.001,opacity):opacity,'raster-opacity-transition':{duration:0},'raster-fade-duration':0,'raster-resampling':product.regional?'nearest':'linear'}},'shore-halo');
    deadline=setTimeout(()=>failed(id),18000);
  }
  function failed(id){
    if(!pending || pending.id!==id)return;
    cancel();pause();
    output.textContent=(front?iso(front.t)+' UTC · '+iso(front.t+19800000)+' IST · ':'')+'Requested observation unavailable';
    if(front){desired=front.t;slider.value=Math.max(0,times.indexOf(front.t));}
    if(!front && follow && !product?.regional && times.length>1 && desired===times.at(-1)){
      output.textContent='Latest frame unavailable. Checking previous observation…';
      show(times.at(-2));return;
    }
    if(!front && follow)onUnavailable(Boolean(product?.regional));
  }
  // A single failed tile must not discard valid neighbours. The deadline handles an empty frame.
  map.on('sourcedata',e=>{if(pending && e.sourceId===pending.id && e.tile?.state==='loaded')pending.received=true;});
  map.on('render',()=>{
    if(!pending?.received || !map.getSource(pending.id) || (front && !map.isSourceLoaded(pending.id)))return;
    const previous=front;
    front=pending;pending=null;clearTimeout(deadline);
    map.setPaintProperty(front.id,'raster-opacity',opacity);
    if(previous)remove(previous.id);
    output.textContent=iso(front.t)+' UTC · '+iso(front.t+19800000)+' IST';
    slider.value=times.indexOf(front.t);
    slider.setAttribute('aria-valuetext',output.textContent);
    updateAge();onFrame(front.t,product);schedule();
  });
  function range(){
    const earliest=Date.now()-Number(get('window').value)*3600000;
    times=product.times.filter(t=>t>=earliest && t<=Date.now());
    controls();
    if(!times.length){pause();cancel();if(front)remove(front.id);front=null;onFrame(null);output.textContent='No observations in this period';return;}
    const target=follow || !Number.isFinite(desired)?times.at(-1):times.find(t=>t>=desired)??times.at(-1);
    show(target);
  }
  function play(replay){
    if(times.length<2)return;
    playing=true;follow=false;controls();
    if(replay || desired===times.at(-1))show(times[0]);else schedule();
  }
  get('play').onclick=()=>play(false);get('replay').onclick=()=>play(true);
  get('pause').onclick=()=>{follow=false;pause();if(front){cancel();desired=front.t;slider.value=times.indexOf(desired);}};
  function goLatest(){
    follow=true;pause();
    if(times.length)show(times.at(-1));
  }
  get('latest').onclick=goLatest;
  get('speed').onchange=schedule;get('window').onchange=range;
  slider.oninput=()=>{const t=times[Number(slider.value)];follow=t===times.at(-1);pause();show(t);};
  function reset(){
    pause();cancel();if(front)remove(front.id);
    front=null;desired=null;product=null;follow=true;times=[];panel.hidden=true;output.textContent='';onFrame(null);
  }
  const suspend=()=>{
    clearInterval(ageTimer);
    if(document.hidden||parent.closest("[hidden]")){
      if(playing)pause();
      return;
    }
    updateAge();
    ageTimer=setInterval(updateAge,30000);
  };
  suspend();
  document.addEventListener("atlas-route",suspend);
  document.addEventListener("visibilitychange",suspend);
  map.once('remove',()=>{document.removeEventListener("atlas-route",suspend);document.removeEventListener("visibilitychange",suspend);clearInterval(ageTimer);playing=false;clearTimeout(timer);clearTimeout(deadline);pending=null;});
  return {reset,goLatest,opacity(value){
    opacity=value;
    if(front)map.setPaintProperty(front.id,'raster-opacity',value);
    else if(pending)map.setPaintProperty(pending.id,'raster-opacity',value);
  },set(source){
    // A lagging catalogue replica must not rewind the latest displayed scan.
    if(front && front.product===source.description && source.times.at(-1)<front.t)return;
    if(product && source.description!==product.description){cancel();clearTimeout(timer);}
    product=source;panel.hidden=false;range();
  }};
}
