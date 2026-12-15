/* Research panels share the selected point and forecast record with the atlas. */
const EarthDesk=(()=>{
  const by=id=>document.getElementById(id);
  let sortedEvents=[],selection,period="day",events=[],filtered=[],generated=0,limit=30,request=null;
  const hazards=by("observatory"),map=by("quakeMap");
  let ctx;
  const cache=new Map(),ranges={day:"24 hours",week:"7 days",month:"30 days"};
  const levels=[
    ["Minor","< 4","#19b979"],["Light","4–4.9","#f3bf0c"],
    ["Moderate","5–5.9","#ff8317"],["Strong and above","6+","#ed3946"]
  ];
  const tier=e=>e.mag>=6?3:e.mag>=5?2:e.mag>=4?1:0;
  const stamp=t=>new Date(t).toISOString().slice(0,16).replace("T"," ");
  const depth=e=>Number.isFinite(e?.depth)?e.depth+" km":"Unavailable";
  const minimum=()=>Number(by("quakeMin").value);
  const cell=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
  for(const [name,range,color] of levels){
    const item=cell("span",name+" · "+range);
    item.style.setProperty("--mag",color);by("quakeLegend").append(item);
  }
  function summary(){
    const max=(list,k)=>list.reduce((a,b)=>Number.isFinite(b[k])&&(!a||a[k]<b[k])?b:a,null);
    const high=max(filtered,"mag"),last=filtered[0],deep=max(filtered,"depth");
    const items=[
      [(generated||filtered.length)?String(filtered.length).padStart(2,"0"):"—","Past "+ranges[period]+(by("quakeSource").value==="ncs"?" · India, all magnitudes":" · M "+minimum().toFixed(1)+"+")],
      [high?.mag.toFixed(1),high?.place],[last?"M "+last.mag.toFixed(1):null,last?.place],
      [deep?depth(deep):null,deep?.place]
    ];
    hazards.querySelectorAll(".quake-summary article").forEach((card,i)=>{
      card.querySelector("b").textContent=items[i][0]??"—";
      card.querySelector("small").textContent=items[i][1]||(generated?"No matching data":"Awaiting catalogues");
    });
  }
  let selected=null;
  const pin=by("quakePin"),caption=by("quakeCaption");
  function view(e){
    selected=e;
    cx=(e.lon+180)/360;cy=(90-e.lat)/180;zoom=5;
    for(const row of hazards.querySelectorAll("tr[data-event]"))row.toggleAttribute("data-selected",row.dataset.event===e.id);
    redraw();
    map.parentElement.scrollIntoView({block:"center"});
  }
  function highlight(p,w,h){
    pin.hidden=caption.hidden=!p;
    if(!p)return;
    const {e,px,py}=p;
    pin.style.left=px+"px";pin.style.top=py+"px";
    const name=sources(e)+" · M "+e.mag.toFixed(1)+" · "+e.place;
    if(caption.textContent!==name)caption.textContent=name;
    const left=Math.max(5,Math.min(w-caption.offsetWidth-5,px-caption.offsetWidth/2));
    const top=py+17+caption.offsetHeight<h?py+13:py-47-caption.offsetHeight;
    caption.style.left=left+"px";caption.style.top=Math.max(4,top)+"px";
  }
  function table(){
    populate("quakeRows",filtered.slice(0,limit));
    by("quakeMore").hidden=filtered.length<=limit;
  }
  function populate(id,list){
    const rows=document.createDocumentFragment();
    for(const e of list){
      const tr=document.createElement("tr"),mag=tr.insertCell();
      mag.textContent=e.mag.toFixed(1);mag.style.setProperty("--mag",levels[tier(e)][2]);
      tr.dataset.event=e.id;
      const times=[ist(e.time),stamp(e.time)];
      for(const text of [e.place,depth(e),...times])tr.insertCell().textContent=text;
      tr.cells[1].append(document.createElement("br"),cell("small",sources(e)));
      tr.toggleAttribute("data-selected",e===selected);
      const show=cell("button","View on map");show.onclick=()=>view(e);
      tr.insertCell().append(show);rows.append(tr);
    }
    by(id).replaceChildren(rows);
  }
  by("quakeMore").onclick=()=>{limit+=30;table();};
  let plates,base,zoom=1,cx=.5,cy=.5,drag,points=[],hitCells,frame;
  const plateToggle=by("quakePlates"),tip=by("quakeTip");
  const viewer=by("quakeViewer"),full=by("quakeFull");
  function expand(active){
    viewer.classList.toggle("expanded",active);
    full.setAttribute("aria-pressed",String(active));
    full.title=active?"Exit full view":"Full view";
    full.setAttribute("aria-label",full.title);
    drag=null;
    redraw();
  }
  full.onclick=async()=>{
    if(document.fullscreenElement===viewer)return document.exitFullscreen();
    if(viewer.classList.contains("expanded"))return expand(false);
    if(document.fullscreenEnabled && viewer.requestFullscreen){
      try{await viewer.requestFullscreen();return;}catch{/* Use the viewport fallback. */}
    }
    expand(true);
  };
  viewer.addEventListener("fullscreenchange",()=>expand(document.fullscreenElement===viewer));
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&viewer.classList.contains("expanded")&&!document.fullscreenElement)expand(false);
  });
  // Preserve the projection on tall screens and allow horizontal panning.
  function worldWidth(w,h){return viewer.classList.contains("expanded")?Math.max(w,2*h):w;}
  function background(){
    base=document.createElement("canvas");base.width=3600;base.height=1800;
    const c=base.getContext("2d"),proj=d3.geoEquirectangular().scale(1800/Math.PI).translate([1800,900]);
    const path=d3.geoPath(proj,c);
    c.fillStyle="#80d0ee";c.fillRect(0,0,3600,1800);
    c.fillStyle="#f2f0d5";c.strokeStyle="#93b4b1";c.lineWidth=1.5;
    c.beginPath();path(worldVectors);c.fill();
    c.lineJoin="round";c.lineCap="round";
    c.beginPath();path(worldCoast);path(worldBorders);c.stroke();
    if(plates&&plateToggle.checked){
      c.beginPath();path(plates);c.strokeStyle="#c25048";c.lineWidth=3.2;c.stroke();
    }
  }
  function draw(){
    if(!map.clientWidth||hazards.hidden||typeof worldCoast==="undefined")return;
    ctx??=map.getContext("2d");
    if(!base)background();
    const w=map.clientWidth,h=map.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
    if(map.width!==Math.round(w*dpr)||map.height!==Math.round(h*dpr)){
      map.width=Math.round(w*dpr);map.height=Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const edge=.5/zoom;
    cx=(cx+1)%1;cy=Math.min(1-edge,Math.max(edge,cy));
    const width=worldWidth(w,h),visibleWidth=w/(width*zoom);
    const x=u=>(u-cx-Math.round(u-cx))*width*zoom+w/2,y=v=>(v-cy)*h*zoom+h/2;
    ctx.imageSmoothingQuality="high";
    // Join the two sides of the date line without duplicating events.
    const start=(cx-visibleWidth/2+1)%1,span=Math.min(1-start,visibleWidth);
    const split=span*zoom*width;
    ctx.drawImage(base,start*base.width,(cy-edge)*base.height,span*base.width,base.height/zoom,0,0,split,h);
    if(split<w-.001)ctx.drawImage(base,0,(cy-edge)*base.height,(visibleWidth-span)*base.width,base.height/zoom,split,0,w-split,h);
    ctx.textAlign="center";ctx.font="600 "+Math.min(13,Math.max(9,w/90))+"px Segoe UI, sans-serif";
    ctx.fillStyle="#466978";
    for(const [name,lon,lat] of [["CANADA",-106,60],["USA",-104,39],["BRAZIL",-51,-10],["RUSSIA",92,61],["CHINA",103,36],["AUSTRALIA",134,-25],["INDIA",79,22],["AFRICA",19,9],["PACIFIC",-143,-12],["ATLANTIC",-29,19],["INDIAN OCEAN",75,-21]]){
      if(w*zoom>650||name.length<7)ctx.fillText(name,x((lon+180)/360),y((90-lat)/180));
    }
    drawStations(x,y,w,h);
    points=[];hitCells=null;
    for(const e of sortedEvents){
      const px=x((e.lon+180)/360),py=y((90-e.lat)/180);
      const r=Math.max(3,(e.mag-2)*Math.min(2.6,w/285)*Math.pow(zoom,.18));
      if(px< -r||py< -r||px>w+r||py>h+r)continue;
      points.push({e,px,py,r});ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);
      ctx.fillStyle=levels[tier(e)][2]+"cf";ctx.fill();ctx.strokeStyle="#532e2677";ctx.lineWidth=1;ctx.stroke();
    }
    highlight(selected&&points.find(p=>p.e===selected),w,h);
  }
  function redraw(){tip.hidden=true;cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);}
  new ResizeObserver(redraw).observe(map);
  plateToggle.onchange=()=>{base=null;redraw();};
  function inspect(e){
    // Index dense frames only on first inspection. Preserve draw order and exact radii.
    let candidates=points;
    if(points.length>256&&(hitCells||points.every(p=>p.r<=128))){
      if(!hitCells){
        hitCells=new Map();
        for(const point of points){
          const {px,py,r}=point,pad=r+5;
          for(let x=Math.floor((px-pad)/64);x<=Math.floor((px+pad)/64);x++){
            for(let y=Math.floor((py-pad)/64);y<=Math.floor((py+pad)/64);y++){
              const key=x+","+y;
              if(!hitCells.has(key))hitCells.set(key,[]);
              hitCells.get(key).push(point);
            }
          }
        }
      }
      candidates=hitCells.get(Math.floor(e.offsetX/64)+","+Math.floor(e.offsetY/64))||[];
    }
    const hit=o=>Math.hypot(o.px-e.offsetX,o.py-e.offsetY)<o.r+3;
    const p=candidates.findLast(hit)||stationPoints.findLast(hit);
    tip.hidden=!p||p.e===selected;if(tip.hidden)return;
    const q=p.e;
    tip.textContent=p.station?p.station.name+" · Station":q.reports.map(r=>catalogues[r.source]+" · "+(r.scale||"M")+" "+Number(r.mag.toFixed(2))+(r.author?" ("+r.author+")":"")).join("\n")+"\n"+q.place+" · "+stamp(q.time)+" UTC · "+depth(q)+"\n"+q.lat.toFixed(3)+"°, "+q.lon.toFixed(3)+"°";
    tip.style.left=Math.max(4,Math.min(map.clientWidth-tip.offsetWidth-4,p.px+12))+"px";
    tip.style.top=Math.max(4,Math.min(map.clientHeight-tip.offsetHeight-4,p.py-tip.offsetHeight-10))+"px";
  }
  bindMapPinch(map,()=>{drag=null;tip.hidden=true;},(factor,from,to)=>{
    const r=map.getBoundingClientRect(),w=r.width,h=r.height;
    const x=r.left+w/2,y=r.top+h/2,next=Math.min(12,Math.max(1,zoom*factor));
    cx+=((from.clientX-x)/zoom-(to.clientX-x)/next)/worldWidth(w,h);
    cy+=((from.clientY-y)/zoom-(to.clientY-y)/next)/h;
    zoom=next;
    redraw();
  });
  map.onpointerdown=e=>{map.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,cx,cy};};
  map.onpointermove=e=>{
    if(!drag)return inspect(e);
    cx=drag.cx-(e.clientX-drag.x)/worldWidth(map.clientWidth,map.clientHeight)/zoom;
    cy=drag.cy-(e.clientY-drag.y)/map.clientHeight/zoom;redraw();
  };
  map.onpointerup=e=>{if(drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)inspect(e);drag=null;};
  map.onpointercancel=()=>{drag=null;};
  map.addEventListener("wheel",e=>{
    if(!viewer.classList.contains("expanded")||e.ctrlKey||!e.deltaY)return;
    e.preventDefault();
    const w=map.clientWidth,h=map.clientHeight;
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?h:1);
    const next=Math.min(12,Math.max(1,zoom*Math.exp(-Math.max(-240,Math.min(240,delta))*.002)));
    if(next===zoom)return;
    const shift=1/zoom-1/next;
    cx+=(e.offsetX-w/2)/worldWidth(w,h)*shift;
    cy+=(e.offsetY-h/2)/h*shift;
    zoom=next;
    drag=null;
    redraw();
  },{passive:false});
  map.onpointerleave=e=>{if(e.pointerType==="mouse")tip.hidden=true;};
  const buttons=hazards.querySelectorAll(".quake-zoom button:not(#quakeFull)");
  buttons.forEach((b,i)=>b.onclick=()=>{if(i===2){selected=null;cx=cy=.5;hazards.querySelector("tr[data-selected]")?.removeAttribute("data-selected");}zoom=i===2?1:Math.min(12,Math.max(1,zoom*(i===0?1.6:1/1.6)));redraw();});
  const ist=t=>new Date(t+19800000).toISOString().slice(0,19).replace("T"," ");
  const catalogues=SeismicLab.catalogues;
  const span=()=>({day:1,week:7,month:30}[period]);
  const utc=s=>Date.parse(/Z$/.test(s)?s:s+"Z");
  const number=s=>s?.trim()?Number(s):NaN;
  const stations=new Map();
  let shakeSubset=false;
  let stationPoints=[];
  const stationExpiry=new Map(),stationLoading=new Set();
  function stationStatus(){
    const count=k=>stations.get(k)?.length??(stationLoading.has(k)?"loading…":"unavailable");
    by("stationStatus").textContent="▲ GSN · EarthScope (IRIS) ("+count("gsn")+")   ·   ◆ Raspberry Shake ("+count("am")+(shakeSubset?", EarthScope subset":"")+")";
  }
  async function loadStations(k){
    if(stationLoading.has(k)||stationExpiry.get(k)>Date.now())return;
    stationLoading.add(k);
    try{
      const r=await fetch("/api/seismic?source="+k,{signal:AbortSignal.timeout(30000)});
      if(!r.ok)throw Error();
      const rows=new Map();
      for(const line of (await r.text()).split(/\r?\n/)){
        if(!line||line.startsWith("#"))continue;
        const [net,sta,y,x,,site,start,end]=line.split("|"),lat=number(y),lon=number(x);
        if(utc(start)>Date.now()||utc(end)<Date.now())continue;
        if(!(Math.abs(lat)<=90&&Math.abs(lon)<=180))continue;
        rows.set(net+"."+sta,{lat,lon,name:net+"."+sta+" · "+site});
      }
      if(!rows.size)throw Error();
      if(k==="am")shakeSubset=r.headers.get("X-Station-Coverage")==="earthscope-subset";
      stations.set(k,[...rows.values()]);
      stationExpiry.set(k,Date.now()+(k==="am"&&shakeSubset?180000:3600000));
    }catch{
      stations.delete(k);
      if(k==="am")shakeSubset=false;
      stationExpiry.set(k,Date.now()+60000);
    }finally{
      stationLoading.delete(k);
      stationStatus();
      if(!hazards.hidden)redraw();
    }
  }
  function drawStations(x,y,w,h){
    stationPoints=[];
    for(const k of ["gsn","am"]){
      ctx.fillStyle=k==="gsn"?"#2343a1":"#8037a6";
      ctx.strokeStyle="#fff";ctx.lineWidth=.8;
      for(const s of stations.get(k)||[]){
        const px=x((s.lon+180)/360),py=y((90-s.lat)/180);
        if(px<0||py<0||px>w||py>h)continue;
        const r=k==="gsn"?5:3;
        ctx.beginPath();ctx.moveTo(px,py-r);
        ctx.lineTo(px+r,k==="gsn"?py+r:py);
        if(k==="am")ctx.lineTo(px,py+r);
        ctx.lineTo(px-r,k==="gsn"?py+r:py);ctx.closePath();ctx.fill();ctx.stroke();
        stationPoints.push({px,py,r:r+2,station:s});
      }
    }
  }
  async function readFeed(source,days,min,signal){
    if(source==="usgs"){
      const range={1:"day",7:"week",30:"month"}[days];
      const response=await fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/"+min+"_"+range+".geojson",{signal,cache:"no-store"});
      if(!response.ok)throw Error();
      const data=await response.json(),rows=new Map();
      if(!Array.isArray(data.features)||!Number.isFinite(data.metadata?.generated))throw Error();
      for(const f of data.features){
        const [lon,lat,depth]=f.geometry?.coordinates||[],{mag,time,place,type,magType}=f.properties||{};
        if(type!=="earthquake"||!f.id||![lon,lat,time,mag].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||Math.abs(mag)>=10)continue;
        rows.set(f.id,{id:"usgs-"+f.id,source,scale:magType,time,lat,lon,depth,mag,place:place||"Unnamed epicentre"});
      }
      return {rows:[...rows.values()],checked:data.metadata.generated};
    }
    if(source==="ncs"){
      const response=await fetch("/api/ncs",{signal,cache:"no-store"});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(!Array.isArray(data)||!data.length)throw Error();
      const rows=data.filter(e=>e&&[e.lat,e.lon,e.time,e.mag].every(Number.isFinite)&&Math.abs(e.lat)<=90&&Math.abs(e.lon)<=180&&Math.abs(e.mag)<10&&
        (indiaRegionAt(e.lat,e.lon)||/\bIndia$/i.test(e.place))).map(e=>({...e,source}));
      return {rows,checked:Date.now()};
    }
    const response=await fetch("/api/seismic?"+new URLSearchParams({source,days,min}),{signal,cache:"no-store"});
    if(!response.ok)throw Error();
    const rows=new Map();
    for(const line of (await response.text()).split(/\r?\n/)){
      if(!line||line.startsWith("#"))continue;
      const [id,t,y,x,z,,,author,,scale,m,,place,type]=line.split("|");
      if(!id||!t||type?.trim()&&!/earthquake/i.test(type))continue;
      const time=utc(t),lat=number(y),lon=number(x),mag=number(m),depth=number(z);
      if(!Number.isFinite(time)||!(Math.abs(lat)<=90&&Math.abs(lon)<=180&&Math.abs(mag)<10))continue;
      if(source==="ovpf"&&!/^ovpf/i.test(id)&&author!=="OVPF")continue;
      rows.set(id,{id:source+"-"+id,source,author,scale,time,lat,lon,depth,mag,place:place||"Unnamed epicentre"});
    }
    return {rows:[...rows.values()],checked:Date.parse(response.headers.get("X-Checked-UTC"))||Date.now()};
  }
  // Match at most one report per catalogue within 30 seconds and 40 km.
  function combine(reports){
    const buckets=new Map(),out=[];
    for(const item of reports){
      const slot=Math.floor(item.time/30000);
      let match,best=Infinity;
      for(let i=slot-1;i<=slot+1;i++)for(const e of buckets.get(i)||[]){
        const dt=Math.abs(item.time-e.time);
        if(dt>30000||e.reports.some(r=>r.source===item.source))continue;
        const dx=((item.lon-e.lon+540)%360-180)*Math.cos((item.lat+e.lat)*Math.PI/360);
        const km=Math.hypot(item.lat-e.lat,dx)*111.2;
        const score=km/40+dt/30000;
        if(km<=40&&score<best){match=e;best=score;}
      }
      if(match){match.reports.push(item);continue;}
      const event={...item,reports:[item]};
      if(!buckets.has(slot))buckets.set(slot,[]);
      buckets.get(slot).push(event);out.push(event);
    }
    return out.sort((a,b)=>b.time-a.time);
  }
  function sources(e){return e.reports.map(r=>catalogues[r.source]).join(" / ");}
  function render(data,warning=""){
    generated=data?.checked||0;
    const start=generated-span()*86400000;
    const recent=(data?.rows||[]).filter(e=>e.time>=start&&e.time<=generated);
    const reports=recent.filter(e=>e.mag>=minimum());
    events=combine(reports);
    const source=by("quakeSource").value;
    filtered=source?(source==="ncs"?recent:reports).filter(r=>r.source===source).map(r=>({...r,reports:[r]})).sort((a,b)=>b.time-a.time):events;
    if(selected)selected=filtered.find(e=>e.id===selected.id)||null;
    const note=[warning,...(data?.notes||[]),generated?"Checked "+stamp(generated)+" UTC":""].filter(Boolean).join(" · ");
    by("quakeStatus").textContent=(generated&&(!source||data.available.includes(source))?filtered.length+" events · ":"")+note;
    sortedEvents=filtered.slice().sort((a,b)=>a.mag-b.mag);
    summary();table();redraw();
    SeismicLab.update(events,period,minimum(),generated,note,data?.available||[]);
  }
  by("quakeSource").onchange=()=>{by("quakeMin").hidden=by("quakeSource").value==="ncs";limit=30;earthquakes();};
  async function earthquakes(force=false){
    if(hazards.hidden&&by("research").hidden)return;
    if(!hazards.hidden&&typeof worldCoast==="undefined")return;
    if(!hazards.hidden){
      loadStations("gsn");loadStations("am");stationStatus();redraw();
    }
    if(!hazards.hidden&&plates===undefined){
      plates=null;
      fetch("plate-boundaries.json").then(r=>r.json()).then(d=>{plates=d;base=null;redraw();})
        .catch(()=>{plateToggle.disabled=true;plateToggle.checked=false;plateToggle.parentElement.lastChild.textContent=" Boundaries unavailable";});
    }
    const days=span(),min=minimum()<4.5?"2.5":"4.5",key=days+"-"+min,old=cache.get(key);
    if(request?.key===key){render(request.partial||old,"Updating…");return;}
    request?.abort();request=null;
    if(!force&&old&&Date.now()-old.at<55000){render(old);return;}
    const task=request=new AbortController();task.key=key;
    render(old,"Updating…");
    const timer=setTimeout(()=>task.abort(),21000),results={};
    try{
      await Promise.all(Object.keys(catalogues).map(async source=>{
        try{results[source]=await readFeed(source,days,min,task.signal);}
        catch{results[source]=null;}
        if(request!==task)return;
        const available=[],rows=[],notes=[];
        let checked=0;
        for(const [key,name] of Object.entries(catalogues)){
          const feed=results[key];
          if(feed===undefined)continue;
          if(!feed){notes.push(name+" unavailable");continue;}
          checked=Math.max(checked,feed.checked);available.push(key);rows.push(...feed.rows);
          if(key==="ncs"&&days>1)notes.push("India NCS · recent reports only");
          if(feed.rows.length>=20000)notes.push(name+" may be truncated");
        }
        const done=Object.keys(results).length===Object.keys(catalogues).length;
        if(!done&&old)return;
        if(!checked&&old){render(old,"Refresh failed · Saved results");return;}
        task.partial={available,rows,notes,checked,at:Date.now()};
        if(done&&checked)cache.set(key,task.partial);
        render(task.partial,done?"":"Updating…");
      }));
    }finally{clearTimeout(timer);if(request===task)request=null;}
  }
  function refreshVisible(){
    if(!document.hidden)earthquakes();
  }
  document.addEventListener("atlas-route",()=>{
    if(hazards.hidden){base=null;points=[];hitCells=null;cancelAnimationFrame(frame);}
    if(hazards.hidden&&by("research").hidden){request?.abort();request=null;}
  });
  setInterval(refreshVisible,60000);
  document.addEventListener("visibilitychange",refreshVisible);
  by("quakeReload").onclick=()=>earthquakes(true);
  by("quakeMin").onchange=()=>{limit=30;earthquakes();};
  by("quakeRange").onclick=e=>{
    if(!e.target.dataset.period)return;
    limit=30;period=e.target.dataset.period;
    for(const b of e.currentTarget.children)b.setAttribute("aria-pressed",b===e.target);
    earthquakes();
  };
  const columns={temperature_2m:"°C",wind_speed_10m:"km/h",precipitation_probability:"%",rain:"mm",showers:"mm",cloud_cover:"%"};
  function exportSeries(type){
    const {city,record}=selection,h=record.hourly;
    if(!h?.time?.length)return;
    const keys=Object.keys(columns).filter(k=>Array.isArray(h[k]));
    const data=h.time.map((time,i)=>Object.fromEntries([["valid_time",time+"+05:30"],...keys.map(k=>[k,h[k][i]??null])]));
    const output=type==="json"?JSON.stringify({source:"Open-Meteo",location:{name:city.name,latitude:city.lat,longitude:city.lon},units:columns,data},null,2):
      [["valid_time","latitude","longitude",...keys.map(k=>k+" ("+columns[k]+")")].join(","),...data.map(row=>[row.valid_time,city.lat,city.lon,...keys.map(k=>row[k])].join(","))].join("\r\n");
    const href=URL.createObjectURL(new Blob([output],{type:type==="json"?"application/json":"text/csv;charset=utf-8"}));
    const link=document.createElement("a");link.href=href;link.download="somyra-hourly-"+city.lat+"-"+city.lon+"."+type;link.click();setTimeout(()=>URL.revokeObjectURL(href),2000);
  }
  for(const type of ["csv","json"])by("export-"+type).onclick=()=>exportSeries(type);
  const theme=by("themeChoice");
  theme.value=document.documentElement.dataset.theme==="light"?"light":"dark";
  function appearance(){document.documentElement.dataset.theme=theme.value;}
  theme.onchange=()=>{appearance();try{localStorage.setItem("mausam.appearance",theme.value);}catch{}};
  return {earthquakes,update(city,time,record){
    selection={city,time,record};
    for(const type of ["csv","json"])by("export-"+type).disabled=!record.hourly?.time?.length;
  }};
})();
