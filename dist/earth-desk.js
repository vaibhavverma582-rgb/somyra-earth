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
      [(generated||filtered.length)?String(filtered.length).padStart(2,"0"):"—","Past "+ranges[period]+" · USGS M "+minimum().toFixed(1)+"+ · India all magnitudes"],
      [high?.mag.toFixed(1),high?.place],[last?"M "+last.mag.toFixed(1):null,last?.place],
      [deep?depth(deep):null,deep?.place]
    ];
    hazards.querySelectorAll(".quake-summary article").forEach((card,i)=>{
      card.querySelector("b").textContent=items[i][0]??"—";
      card.querySelector("small").textContent=items[i][1]||(generated?"No matching data":"Awaiting USGS data");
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
    const name=(e.ncs?"NCS | ":"")+"M "+e.mag.toFixed(1)+" · "+e.place;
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
    const p=candidates.findLast(o=>Math.hypot(o.px-e.offsetX,o.py-e.offsetY)<o.r+5);
    tip.hidden=!p||p.e===selected;if(tip.hidden)return;
    const q=p.e;
    tip.textContent=(q.ncs?"NCS | ":"USGS | ")+"M "+q.mag.toFixed(1)+" · "+q.place+"\n"+(q.ncs?ist(q.time)+" IST":stamp(q.time)+" UTC")+" · "+depth(q)+"\n"+q.lat.toFixed(3)+"°, "+q.lon.toFixed(3)+"°";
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
  let worldwide=[],globalNote="",indiaNote="Checking India reports...";
  // Match close reports across catalogues once, retaining the local origin and magnitude.
  function sameOrigin(a,b){
    if(Math.abs(a.time-b.time)>30000)return false;
    const dx=(a.lon-b.lon)*Math.cos(a.lat*Math.PI/180);
    return Math.hypot(a.lat-b.lat,dx)*111.2<40;
  }
  function combined(){
    const now=Date.now(),start=now-({day:1,week:7,month:30}[period]*86400000);
    const india=indiaReports.filter(e=>e.time>=start&&e.time<=now);
    // Index only candidate origins. Keep the original 30 s / 40 km match.
    const buckets=new Map();
    for(const event of india){
      const key=Math.floor(event.time/30000);
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(event);
    }
    const unmatched=new Set(india);
    filtered=worldwide.filter(event=>{
      if(!unmatched.size)return true;
      const key=Math.floor(event.time/30000);
      let match;
      for(let i=key+1;i>=key-1&&!match;i--)match=buckets.get(i)?.find(local=>unmatched.has(local)&&sameOrigin(local,event));
      if(!match)return true;
      unmatched.delete(match);
      return false;
    }).concat(india).sort((a,b)=>b.time-a.time);
    if(selected){
      selected=filtered.find(e=>e.id===selected.id)||india.find(e=>sameOrigin(e,selected))||null;
      if(!selected){zoom=1;cx=cy=.5;}
    }
    by("quakeStatus").textContent=[
      (generated||filtered.length)?filtered.length+" events":null,
      globalNote,indiaNote
    ].filter(Boolean).join(" · ");
    sortedEvents=filtered.slice().sort((a,b)=>a.mag-b.mag);
    summary();table();redraw();
  }
  function render(data,warning=""){
    events=data?.events||[];generated=data?.generated||0;
    worldwide=events.filter(e=>e.mag>=minimum());
    globalNote=warning+(generated&&Date.now()-generated>900000?"USGS feed delayed. ":"")+
      (generated?"USGS updated "+stamp(generated)+" UTC":"");
    if(!hazards.hidden)combined();
    // The research plots require a single catalogue with one minimum magnitude.
    SeismicLab.update(worldwide,period,minimum(),generated,globalNote);
  }
  const ist=t=>new Date(t+19800000).toISOString().slice(0,19).replace("T"," ");
  let indiaReports=[],checked=0,loadingIndia=false;
  async function updateIndia(force){
    if(hazards.hidden||loadingIndia)return;
    if(!force&&checked&&Date.now()-checked<55000)return;
    loadingIndia=true;
    let failed=false;
    try{
      const host=location.protocol==="file:"?"http://127.0.0.1:8767":"";
      const response=await fetch(host+"/api/ncs",{cache:"no-store",signal:AbortSignal.timeout(18000)});
      if(!response.ok)throw Error();
      const reports=await response.json();
      if(!Array.isArray(reports)||!reports.length)throw Error();
      indiaReports=reports.filter(e=>e&&[e.lat,e.lon,e.time,e.mag].every(Number.isFinite)&&Math.abs(e.lat)<=90&&Math.abs(e.lon)<=180&&Math.abs(e.mag)<20&&
        (indiaRegionAt(e.lat,e.lon)||/\bIndia$/i.test(e.place)))
        .map(e=>({...e,ncs:true}));
      checked=Date.now();
    }catch{
      failed=true;
    }finally{loadingIndia=false;}
    indiaNote=(failed?"India feed unavailable. ":"")+(checked?
      (failed?"Saved India reports":"India, all magnitudes (recent reports)")+" checked "+ist(checked)+" IST":"");
    if(!hazards.hidden)combined();
  }
  async function earthquakes(force=false){
    if(hazards.hidden&&by("research").hidden)return;
    if(!hazards.hidden&&typeof worldCoast==="undefined")return;
    if(!hazards.hidden)redraw();
    updateIndia(force);
    if(!hazards.hidden&&plates===undefined){
      plates=null;
      fetch("plate-boundaries.json").then(r=>r.json()).then(d=>{plates=d;base=null;redraw();})
        .catch(()=>{plateToggle.disabled=true;plateToggle.checked=false;plateToggle.parentElement.lastChild.textContent=" Boundaries unavailable";});
    }
    const key=(minimum()<4.5?"2.5":"4.5")+"_"+period,old=cache.get(key);
    if(request?.key===key&&!request.signal.aborted){if(!hazards.hidden)combined();return;}
    request?.abort();request=null;
    if(!force&&old&&Date.now()-old.at<55000){render(old);return;}
    const task=request=new AbortController();task.key=key;
    if(!old||old.generated!==generated)render(old,"Loading USGS data… ");
    const timer=setTimeout(()=>task.abort(),20000);
    try{
      const res=await fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/"+key+".geojson",{signal:task.signal,cache:"no-store"});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(request!==task)return;
      if(!Array.isArray(data.features)||!Number.isFinite(data.metadata?.generated))throw Error();
      const list=[],ids=new Set();
      for(const f of data.features){
        const [lon,lat,depth]=f.geometry?.coordinates||[],{mag,time,place,type}=f.properties||{};
        if(type!=="earthquake"||![lon,lat,time,mag].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||Math.abs(mag)>=20)continue;
        const id=f.id||[time,lat,lon].join("/");
        if(ids.has(id))continue;
        ids.add(id);
        list.push({id,lon,lat,depth,mag,time,status:f.properties.status,place:place||"Unnamed epicentre"});
      }
      const entry={events:list.sort((a,b)=>b.time-a.time),generated:data.metadata.generated,at:Date.now()};
      cache.set(key,entry);render(entry);
    }catch{if(request===task)render(old,"USGS feed unavailable. "+(old?"Showing saved data. ":""));}
    finally{clearTimeout(timer);if(request===task)request=null;}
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
