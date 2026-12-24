// Weather imagery uses XYZ Web Mercator tiles. Advisory geometry stays in its own layers.
const StormWeather = (() => {
  const api = 'https://realearth.ssec.wisc.edu/api/';
  const fields = {
    earth: {name:'Natural Earth · Live clouds', product:'globalir'},
    ir: {name:'Enhanced infrared', product:'globalir-avn', legend:'storm-ir-legend.png', unit:'Infrared Brightness Temperature (°C)'},
  };
  let protocolInstalled=false;
  // Cache encoded tiles by exact product, observation and XYZ. MapLibre transfers
  // ArrayBuffers to workers, so return a copy and bound the retained bytes.
  const tiles=new Map();
  const byteLimit=(navigator.deviceMemory<=4?8:16)*1024*1024;
  let bytes=0;
  function remember(key,data){
    if(!tiles.has(key)){
      tiles.set(key,data);bytes+=data.byteLength;
      while(bytes>byteLimit || tiles.size>256){
        const first=tiles.keys().next().value;
        bytes-=tiles.get(first).byteLength;tiles.delete(first);
      }
    }
    return data;
  }
  const tileUrl=url=>url.replace('https://','stormtile://');
  const pendingTiles=new Map();
  // Share concurrent requests, including the four siblings of a parent tile.
  async function fetchTile(src,signal){
    signal.throwIfAborted();
    if(tiles.has(src)){const data=tiles.get(src);tiles.delete(src);tiles.set(src,data);return data;}
    let job=pendingTiles.get(src);
    if(!job){
      const controller=new AbortController();
      job={controller,users:0};
      job.task=(async()=>{
        async function download(url,timeout){
          const response=await fetch(url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])});
          if(!response.ok || !response.headers.get('content-type')?.startsWith('image/'))throw Error('Imagery tile unavailable');
          const bytes=await response.arrayBuffer();
          if(!bytes.byteLength)throw Error('Empty imagery tile');
          return bytes;
        }
        const relay=location.protocol==='https:' && src.startsWith(api+'image?');
        const data=relay?await download('/observations/satellite-tile'+new URL(src).search,12000).catch(()=>{
          controller.signal.throwIfAborted();
          return download(src,30000);
        }):await download(src,30000);
        remember(src,data);
        return data;
      })().finally(()=>{if(pendingTiles.get(src)===job)pendingTiles.delete(src);});
      pendingTiles.set(src,job);
    }
    job.users++;
    const release=()=>{
      if(--job.users===0 && pendingTiles.get(src)===job){
        pendingTiles.delete(src);
        job.controller.abort();
      }
    };
    signal.addEventListener('abort',release,{once:true});
    try{return await job.task;}
    finally{
      signal.removeEventListener('abort',release);
      if(!signal.aborted)release();
    }
  }
  // An unavailable XYZ tile may be covered by the same observation one zoom
  // level down. GIBS uses Z/Y/X, RealEarth uses named X/Y/Z parameters.
  async function parentTile(src,signal){
    const url=new URL(src),q=url.searchParams;
    const match=url.pathname.match(/\/(\d+)\/(\d+)\/(\d+)\.png$/);
    const [z,x,y]=match?[+match[1],+match[3],+match[2]]:['z','x','y'].map(k=>Number(q.get(k)));
    if(!z)throw Error('No parent tile');
    const px=Math.floor(x/2),py=Math.floor(y/2);
    if(match)url.pathname=url.pathname.slice(0,-match[0].length)+'/'+(z-1)+'/'+py+'/'+px+'.png';
    else url.search=url.search.replace(/&x=\d+&y=\d+&z=\d+$/,'&x='+px+'&y='+py+'&z='+(z-1));
    const bytes=await fetchTile(url.href,signal);
    signal.throwIfAborted();
    const image=await createImageBitmap(new Blob([bytes]));
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=256;
    try{
      const w=image.width/2,h=image.height/2;
      canvas.getContext('2d').drawImage(image,(x%2)*w,(y%2)*h,w,h,0,0,256,256);
    }finally{image.close();}
    const blob=await new Promise(done=>canvas.toBlob(done));
    return {data:await blob.arrayBuffer()};
  }
  // Blue Marble is a static equirectangular mosaic. Sample each Mercator
  // scanline at its geographic latitude, using the same XYZ grid as the IR.
  let earthImage;
  function loadEarth(){
    if(!earthImage){
      const image=new Image();
      image.crossOrigin="anonymous";
      image.src=(location.protocol==="file:"?"http://127.0.0.1:8767/":"")+"earth-blue-marble.jpg";
      earthImage=image.decode().then(()=>image).catch(error=>{earthImage=null;throw error;});
    }
    return earthImage;
  }
  async function cloudTile({url},{signal}){
    const src=url.replace('stormearth://','https://');
    if(!src.startsWith(api+'image?products=globalir&'))throw Error('Invalid Earth imagery');
    // Avoid queuing intermediate tiles during animated storm fitting.
    await new Promise(done=>setTimeout(done,300));
    signal.throwIfAborted();
    const data=await fetchTile(src,signal).catch(()=>{
      signal.throwIfAborted();
      return parentTile(src,signal);
    });
    signal.throwIfAborted();
    const tile=document.createElement('canvas');
    tile.width=tile.height=256;
    const ctx=tile.getContext('2d',{willReadFrequently:true});
    const cloud=await createImageBitmap(new Blob([data]));
    try{ctx.drawImage(cloud,0,0,256,256);}finally{cloud.close();}
    // White is colder in the source IR display. This is a visual stretch,
    // not a retrieved cloud fraction, temperature or visible photograph.
    const pixels=ctx.getImageData(0,0,256,256);
    for(let i=0;i<pixels.data.length;i+=4){
      const strength=Math.max(0,Math.min(1,(pixels.data[i]-48)/186));
      pixels.data[i+3]*=strength;
      pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=255;
    }
    ctx.putImageData(pixels,0,0);
    const blob=await new Promise(done=>tile.toBlob(done));
    return {data:await blob.arrayBuffer()};
  }
  async function earthTile({url},{signal}){
    const query=new URL(url).searchParams;
    const [x,y,z]=['x','y','z'].map(key=>Number(query.get(key)));
    const earth=await loadEarth();
    signal.throwIfAborted();
    const tile=document.createElement('canvas');
    tile.width=tile.height=256;
    const ctx=tile.getContext('2d');
    const n=2**z,width=earth.width/n;
    const row=j=>earth.height*(.5-Math.atan(Math.sinh(Math.PI*(1-2*(y+j/256)/n)))/Math.PI);
    let top=row(0);
    for(let j=0;j<256;j++){
      const bottom=row(j+1);
      ctx.drawImage(earth,x*width,top,width,bottom-top,0,j,256,1);
      top=bottom;
    }
    const blob=await new Promise(done=>tile.toBlob(done));
    return {data:await blob.arrayBuffer()};
  }
  function installProtocol(){
    if(protocolInstalled)return;
    maplibregl.addProtocol('stormtile',async ({url},controller)=>{
      const src=url.replace('stormtile://','https://');
      if(!src.startsWith(api) && !src.startsWith(gibs))throw Error('Unknown imagery provider');
      const {signal}=controller;
      const exact=async()=>({data:(await fetchTile(src,signal)).slice(0)});
      try{return await exact();}
      catch{
        signal.throwIfAborted();
        // Never cache a lower resolution fallback as a native tile.
        return Promise.any([exact(),parentTile(src,signal)]);
      }
    });
    maplibregl.addProtocol('stormearth',cloudTile);
    maplibregl.addProtocol('stormbase',earthTile);
    protocolInstalled=true;
  }
  const stamp=t=>new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC';
  const gibs='https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/';
  const satellites=[
    {name:'GOES-East ABI',id:'GOES-East_ABI_Band13_Clean_Infrared',longitude:-75.2},
    {name:'GOES-West ABI',id:'GOES-West_ABI_Band13_Clean_Infrared',longitude:-137},
    {name:'Himawari AHI',id:'Himawari_AHI_Band13_Clean_Infrared',longitude:140.7}
  ];
  let regionalCatalogue, catalogueAt=0;
  const products=Object.values(fields).filter(f=>f.product).map(f=>f.product);
  let composite,compositeAt=0;
  async function timesFor(ids){
    async function catalogue(endpoint){
      const r=await fetch(endpoint+'?products='+ids.join(','),{signal:AbortSignal.timeout(15000),cache:'no-cache'});
      if(!r.ok)throw Error('Imagery catalogue unavailable');
      const result=await r.json();
      if(!ids.some(id=>result[id]?.length))throw Error('Empty imagery catalogue');
      return result;
    }
    const direct=()=>catalogue(api+'times');
    const data=location.protocol==='https:'?await catalogue('/observations/satellite-times').catch(direct):await direct();
    for(const id of ids){
      if(!Array.isArray(data[id]) || !data[id].length)continue;
      try{sessionStorage.setItem('storm-times:'+id,JSON.stringify({at:Date.now(),times:data[id]}));}catch{}
    }
    return data;
  }
  function compositeTimes(){
    if(!composite || Date.now()-compositeAt>=300000){
      compositeAt=Date.now();
      composite=timesFor(products).catch(error=>{composite=null;throw error;});
    }
    return composite;
  }
  async function productTimes(id){
    let recent;
    try{recent=JSON.parse(sessionStorage.getItem('storm-times:'+id));}catch{}
    if(recent && Date.now()-recent.at<240000)return recent.times;
    const extract=data=>{
      if(!Array.isArray(data?.[id]) || !data[id].length)throw Error('No published observations');
      return data[id];
    };
    // Hedge a slow combined catalogue with a smaller product-only query.
    let timer;
    const combined=compositeTimes().then(extract);
    const single=new Promise(resolve=>{
      const start=()=>{clearTimeout(timer);timer=null;resolve(timesFor([id]).then(extract));};
      timer=setTimeout(start,2200);
      combined.catch(()=>{if(timer)start();});
    });
    try{return await Promise.any([combined,single]);}
    catch(error){
      if(recent && Date.now()-recent.at<1800000)return recent.times;
      throw error;
    }finally{clearTimeout(timer);timer=null;}
  }
  function regionalFrames(){
    if(regionalCatalogue && Date.now()-catalogueAt<300000)return regionalCatalogue;
    catalogueAt=Date.now();
    regionalCatalogue=(async()=>{
      const response=await fetch(gibs+'1.0.0/WMTSCapabilities.xml',{signal:AbortSignal.timeout(12000),cache:'no-store'});
      if(!response.ok)throw Error('Regional catalogue unavailable');
      const xml=new DOMParser().parseFromString(await response.text(),'application/xml');
      const entries=new Map();
      for(const layer of xml.getElementsByTagNameNS('*','Layer')){
        const value=tag=>layer.getElementsByTagNameNS('*',tag)[0]?.textContent;
        const id=value('Identifier');
        if(!satellites.some(s=>s.id===id))continue;
        const date=value('Default'),matrix=value('TileMatrixSet'),time=Date.parse(date);
        const level=/^GoogleMapsCompatible_Level(\d+)$/.exec(matrix||'');
        if(!level || !Number.isFinite(time))continue;
        const available=new Set(),cutoff=Date.now()-86400000;
        for(const v of layer.getElementsByTagNameNS('*','Value')){
          const [start,end,period]=v.textContent.split('/'),first=Date.parse(start);
          if(!end){if(first>=cutoff)available.add(first);continue;}
          const last=Date.parse(end),step=Number(/^PT(\d+)M$/.exec(period)?.[1])*60000;
          if(!step || last<cutoff)continue;
          for(let t=first+Math.max(0,Math.ceil((cutoff-first)/step))*step;t<=last;t+=step)available.add(t);
        }
        const tileAt=t=>gibs+id+'/default/'+new Date(t).toISOString().replace('.000Z','Z')+'/'+matrix+'/{z}/{y}/{x}.png';
        entries.set(id,{time,tiles:[tileAt(time)],times:[...available].sort((a,b)=>a-b),tileAt:t=>tileUrl(tileAt(t)),maxzoom:Number(level[1])});
      }
      return entries;
    })().catch(error=>{regionalCatalogue=null;throw error;});
    return regionalCatalogue;
  }
  function coveringSensors(map,point){
    if(!point)return [];
    const bounds=map.getBounds(),west=bounds.getWest(),east=bounds.getEast();
    const width=east>=west?east-west:east+360-west;
    // A full-disk scan cannot cover a world view, even when the cyclone is on disk.
    if(width>140)return [];
    const [lon,lat]=point,rad=Math.PI/180;
    // Prefer the most nearly overhead sensor and avoid severely foreshortened limb pixels.
    const corners=[bounds.getNorthWest(),bounds.getNorthEast(),bounds.getSouthWest(),bounds.getSouthEast()];
    return satellites.filter(s=>corners.every(p=>Math.cos(p.lat*rad)*Math.cos((p.lng-s.longitude)*rad)>Math.cos(77*rad))).map(sensor=>({sensor,score:Math.cos(lat*rad)*Math.cos((lon-sensor.longitude)*rad)}))
      .filter(view=>view.score>Math.cos(72*rad)).sort((a,b)=>b.score-a.score);
  }
  async function regionalIR(point,views){
    if(!views.length)return null;
    const [lon,lat]=point,rad=Math.PI/180;
    const catalogue=await regionalFrames();
    for(const {sensor} of views){
      const frame=catalogue.get(sensor.id);
      if(!frame || frame.time>Date.now()+300000 || Date.now()-frame.time>7200000)continue;
      // A published scan can have missing sectors. Check the storm pixel before switching.
      const z=Math.min(5,frame.maxzoom),n=2**z;
      const x=((lon+180)%360+360)%360/360*n,y=(1-Math.asinh(Math.tan(lat*rad))/Math.PI)*n/2;
      const url=frame.tiles[0].replace('{z}',z).replace('{x}',Math.floor(x)).replace('{y}',Math.floor(y));
      try{
        const bytes=await fetchTile(url,AbortSignal.timeout(6000));
        const image=await createImageBitmap(new Blob([bytes]));
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
        const ctx=canvas.getContext('2d');
        try{ctx.drawImage(image,Math.floor((x%1)*image.width),Math.floor((y%1)*image.height),1,1,0,0,1,1);}
        finally{image.close();}
        if(!ctx.getImageData(0,0,1,1).data[3])continue;
        return {...frame,regional:true,description:sensor.name+' · Band 13, 10.3 µm · 2 km at nadir · NASA GIBS',
          legend:'storm-ir-nasa.png'};
      }catch{continue;}
    }
    return null;
  }
  async function resolve(key){
    const field=fields[key];
    const times=await productTimes(field.product);
    const time=times.filter(t=>/^\d{8}\.\d{6}$/.test(t)).sort().at(-1);
    if(!time)throw Error('No published composite');
    const date=Date.parse(time.replace(/^(....)(..)(..)\.(..)(..)(..)$/,'$1-$2-$3T$4:$5:$6Z'));
    const parse=t=>Date.parse(t.replace(/^(....)(..)(..)\.(..)(..)(..)$/,'$1-$2-$3T$4:$5:$6Z'));
    const tileAt=t=>tileUrl(api+'image?products='+field.product+'&time='+encodeURIComponent(new Date(t).toISOString().slice(0,19).replace('T',' '))+'&x={x}&y={y}&z={z}');
    return {time:date,times:times.filter(t=>/^\d{8}\.\d{6}$/.test(t)).map(parse).filter(t=>t>=Date.now()-86400000).sort((a,b)=>a-b),tileAt,description:'UW–Madison SSEC RealEarth · Satellite composite',tiles:[tileAt(date)],maxzoom:7};
  }
  // Crop only the original colour strips. Tick coordinates are measured in
  // each provider's PNG, since the temperature intervals are not uniform.
  function renderIRScale(bar,source){
    const url=source.legend || fields.ir.legend;
    if(bar.querySelector('image')?.getAttribute('href')===url)return;
    const regional=Boolean(source.regional);
    const [left,top,width,height,ticks]=regional
      ? [32,34,358,18,[[32,-92],[100,-60],[144,-40],[212,-20],[261,0],[305,20],[350,40],[390,'>57']]]
      : [28,4,605,28,[[28,40],[129,20],[230,0],[331,-20],[432,-40],[532,-60],[633,-80]]];
    const svg=(tag,attrs)=>{
      const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
      for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
      return el;
    };
    const chart=svg('svg',{width:'100%',height:51,role:'img','aria-label':'Brightness temperature in degrees Celsius, '+ticks.map(t=>t[1]).join(', ')});
    const strip=svg('svg',{x:'6%',y:3,width:'88%',height:22,viewBox:[left,top,width,height].join(' '),preserveAspectRatio:'none',overflow:'hidden'});
    const image=svg('image',{width:regional?420:660,height:regional?95:70});
    // Keep cold values at the left for both products.
    if(!regional)image.setAttribute('transform','translate(661 0) scale(-1 1)');
    image.onerror=()=>{if(bar.contains(image))bar.textContent='Colour scale unavailable';};
    image.setAttribute('href',url);
    strip.append(image);
    chart.append(strip);
    for(const [pixel,value] of ticks){
      const fraction=(pixel-left)/width;
      const x=(6+88*(regional?fraction:1-fraction))+'%';
      const label=svg('text',{x,y:44,'text-anchor':'middle'});
      label.textContent=value;
      chart.append(svg('line',{x1:x,x2:x,y1:25,y2:29,stroke:'currentColor'}),label);
    }
    bar.replaceChildren(chart);
  }
  function mount(map,box,initialPoint,onFrame){
    let stormPoint=initialPoint,viewKey='';
    installProtocol();
    box.hidden=false;box.className='cy-weather';
    box.innerHTML='<label>Imagery <select aria-label="Imagery"></select></label><div class="cy-weather-key"></div><small role="status"></small>';
    const imagery=box.querySelector('select'),legend=box.querySelector('div'),status=box.querySelector('small');
    for(const id of Object.keys(fields))imagery.add(new Option(fields[id].name,id));
    let opacity=1,generation=0,active=null,timer;
    const frameKey=document.createElement('div');
    frameKey.className='cy-frame-key';frameKey.hidden=true;
    const frameClock=document.createElement('small');
    const units=document.createElement('strong'),bar=document.createElement('div');
    units.textContent=fields.ir.unit;
    bar.className='cy-ir-bar';
    frameKey.append(units,bar,frameClock);legend.after(frameKey);
    const playback=mountStormPlayback(map,box,(time,source)=>{
      onFrame(time);
      frameKey.hidden=!source;
      if(source){
        renderIRScale(bar,source);
        frameClock.textContent='Observation · '+stamp(time)+' · '+new Date(time+19800000).toISOString().slice(11,16)+' IST';
        active={key:'ir',time,description:source.description,regional:source.regional};
        status.textContent='Satellite source · '+source.description;
      }
    },regional=>{
      if(regional){update(true);return;}
      status.textContent='Infrared tiles unavailable. Checking again in 30 seconds.';
      clearTimeout(timer);timer=setTimeout(()=>update(true),30000);
    });
    let recovery,attempts=0,cloudReady=false;
    const liveText='Clouds from RealEarth satellite observations · NASA Blue Marble basemap · Checked every 5 minutes. Cold surfaces can also appear white.';
    map.on('sourcedata',event=>{
      if(event.sourceId!=='storm-earth'||!event.isSourceLoaded||event.tile?.state!=='loaded'||imagery.value!=='earth')return;
      cloudReady=true;
      if(!recovery)status.textContent=liveText;
    });
    async function showEarth(token){
      if(!map.getSource('storm-base')){
        map.addSource('storm-base',{type:'raster',tiles:['stormbase://earth/?x={x}&y={y}&z={z}'],tileSize:256,maxzoom:4,attribution:'NASA Blue Marble'});
        map.addLayer({id:'storm-base',type:'raster',source:'storm-base',paint:{'raster-opacity':opacity,'raster-fade-duration':0}},'shore-halo');
        if(!stormPoint)await new Promise(done=>setTimeout(done,2200));
        if(token!==generation)return;
      }
      const frame=await resolve('earth');
      if(token!==generation)return;
      const time=frame.times.findLast(t=>t<=Date.now() && Date.now()-t<=2*3600000);
      if(!time)throw Error('No recent global IR');
      const tiles=[frame.tileAt(time).replace('stormtile://','stormearth://')];
      const id='storm-earth';
      if(!map.getSource(id)){
        // Request fewer simultaneous tiles while the map fits the storm.
        map.addSource(id,{type:'raster',tiles,tileSize:512,maxzoom:frame.maxzoom,attribution:'UW–Madison SSEC RealEarth'});
        map.addLayer({id,type:'raster',source:id,paint:{'raster-opacity':opacity,'raster-fade-duration':0}},'shore-halo');
      }else if(active?.time!==time){
        cloudReady=false;
        map.getSource(id).setTiles(tiles);
      }
      active={key:'earth',time};
      const title=document.createElement('strong');
      title.textContent=fields.earth.name+' · '+stamp(time)+' · '+new Date(time+19800000).toISOString().slice(11,16)+' IST';
      legend.replaceChildren(title);
      status.textContent=cloudReady?liveText:'Loading satellite clouds over the NASA Blue Marble basemap…';
      title.title='Clouds are derived from infrared observations over a static Earth image.';
    }
    function clear(){
      if(map.getLayer('storm-earth'))map.removeLayer('storm-earth');
      if(map.getSource('storm-earth'))map.removeSource('storm-earth');
      if(map.getLayer('storm-base'))map.removeLayer('storm-base');
      if(map.getSource('storm-base'))map.removeSource('storm-base');
      cloudReady=false;
      attempts=0;clearTimeout(recovery);recovery=null;
      frameKey.hidden=true;playback.reset();
      active=null;legend.replaceChildren();
    }
    let lastPoll=0;
    async function update(forceGlobal=false){
      if(document.hidden||box.closest("[hidden]")){lastPoll=0;return;}
      lastPoll=Date.now();
      clearTimeout(timer);
      const key=imagery.value,field=fields[key],token=++generation;
      if(active?.key!==key)clear();
      if(!active){status.textContent='Loading '+field.name.toLowerCase()+'…';}
      let retry=false;
      try{
        if(key==='earth'){await showEarth(token);return;}
        const views=coveringSensors(map,stormPoint);
        const nextView=views.map(v=>v.sensor.id).join(',');
        if(key==='ir' && active?.regional && nextView!==viewKey){
          clear();
          status.textContent='Loading satellite coverage for this view...';
        }
        viewKey=nextView;
        const regional=key==='ir' && !forceGlobal ? await regionalIR(stormPoint,views).catch(()=>null) : null;
        if(token!==generation)return;
        const result=regional || await resolve(key);
        if(key==='ir' && !regional && stormPoint)result.description+=' · Global fallback';
        if(token!==generation)return;
        playback.set(result);
      }catch(error){
        retry=true;
        if(token===generation)status.textContent=active?.time?'Refresh unavailable · Displaying '+stamp(active.time):field.name+' unavailable from the source. The advisory overlays remain available.';
      }finally{
        // Refresh the displayed composite without switching palettes mid-playback.
        // A new selection or coverage change rechecks regional availability.
        if(token===generation)timer=setTimeout(()=>update(key==='ir' && active?.key==='ir' && !active.regional),retry?30000:300000);
      }
    }
    map.on('error',e=>{
      if(e.sourceId!=='storm-earth')return;
      const source=map.getSource(e.sourceId);
      if(!source || recovery)return;
      if(attempts>=3){
        status.textContent='Some tiles remain unavailable.';
        return;
      }
      status.textContent='Some tiles unavailable. Retrying…';
      recovery=setTimeout(()=>{
        recovery=null;
        if(source!==map.getSource(e.sourceId))return;
        status.textContent=cloudReady?liveText:'Retrying satellite clouds…';
        source.setTiles(source.tiles);
      },10000*2**attempts++);
    });
    function resume(){
      if(!document.hidden && Date.now()-lastPoll>=300000)update();
    }
    document.addEventListener('visibilitychange',resume);
    document.addEventListener('atlas-route',resume);
    map.once('remove',()=>{document.removeEventListener('visibilitychange',resume);document.removeEventListener('atlas-route',resume);generation++;clearTimeout(timer);clearTimeout(recovery);});
    function checkCoverage(){
      if(imagery.value!=='ir')return;
      if(coveringSensors(map,stormPoint).map(v=>v.sensor.id).join(',')!==viewKey)update();
    }
    map.on('moveend',checkCoverage);map.on('resize',checkCoverage);
    compositeTimes().catch(()=>{});
    if(canWarm()&&!/3g/.test(navigator.connection?.effectiveType||""))regionalFrames().catch(()=>{});
    imagery.addEventListener('focus',()=>{
      if(navigator.connection?.saveData)return;
      regionalFrames().catch(()=>{});
    });
    imagery.onchange=()=>update();
    update();
    const position=point=>{
      if(point?.[0]===stormPoint?.[0] && point?.[1]===stormPoint?.[1])return;
      stormPoint=point;
      if(imagery.value==='ir')update();
    };
    position.refresh=()=>{
      compositeAt=catalogueAt=0;
      try{for(const id of products)sessionStorage.removeItem('storm-times:'+id);}catch{}
      if(imagery.value==='ir')playback.goLatest();
      return update();
    };
    position.opacity=value=>{
      opacity=value;
      playback.opacity(value);
      if(map.getLayer('storm-earth'))map.setPaintProperty('storm-earth','raster-opacity',value);
      if(map.getLayer('storm-base'))map.setPaintProperty('storm-base','raster-opacity',value);
    };
    return position;
  }
  function prepare(){
    loadEarth().catch(()=>{});
    // Let MapLibre request just the visible tiles after the advisory sets the view.
    return compositeTimes();
  }
  return {mount,prepare};
})();
