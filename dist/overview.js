const Overview=(()=>{
  const get=id=>document.getElementById(id), valid=Number.isFinite;
  get("aqInfo").onclick=()=>{
    const legend=get("aqLegend");
    legend.hidden=!legend.hidden;
    get("aqInfo").setAttribute("aria-expanded",String(!legend.hidden));
  };
  function solarItem(label,value,kind){
    const item=pair(label,value);
    const icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 32 32");
    icon.setAttribute("aria-hidden","true");
    icon.innerHTML=kind==="clock"?'<circle cx="16" cy="16" r="12"/><path d="M16 9v8l5 2"/>':
      '<path d="M2 24h28M8 21a8 8 0 0 1 16 0M2 18h2m2-9 2 2m16 0 2-2m2 9h2M16 2v8"/>'+
      (kind==="rise"?'<path d="m13 5 3-3 3 3"/>':'<path d="m13 7 3 3 3-3"/>');
    item.prepend(icon);
    return item;
  }
  let lunarCache;
  function lunarItems(city,time,clock){
    const date=time.slice(0,10),key=[city.lat,city.lon,date].join("/");
    const labels=["Moonrise","Moonset","Moon phase"];
    if(!window.Astronomy)return labels.map(label=>pair(label,"—"));
    const A=window.Astronomy;
    if(lunarCache?.key!==key){
      const observer=new A.Observer(city.lat,city.lon,0);
      const start=new Date(date+"T00:00:00+05:30");
      function crossing(direction){
        const event=A.SearchRiseSet(A.Body.Moon,observer,direction,start,1);
        if(!event||event.date-start>=86400000)return "—";
        const minute=Math.min(1439,Math.round((event.date-start)/60000));
        return clock(new Date(Date.parse(date+"T00:00Z")+minute*60000).toISOString());
      }
      lunarCache={key,rise:crossing(1),set:crossing(-1)};
    }
    const instant=new Date(time+":00+05:30");
    const angle=A.MoonPhase(instant),lit=A.Illumination(A.Body.Moon,instant).phase_fraction;
    const phase=["New moon","Waxing crescent","First quarter","Waxing gibbous","Full moon","Waning gibbous","Last quarter","Waning crescent"][Math.round(angle/45)%8];
    const values=[lunarCache.rise,lunarCache.set,Math.round(lit*100)+"%"];
    return labels.map((label,i)=>{
      const item=pair(label,values[i]);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 32 32");
      svg.setAttribute("aria-hidden","true");
      if(i<2){
        svg.innerHTML='<path d="M2 28h28M14 4A11 11 0 1 0 24 20 12 12 0 0 1 14 4Z"/>'+
          (i===0?'<path d="M25 14V4m-4 4 4-4 4 4"/>':'<path d="M25 4v10m-4-4 4 4 4-4"/>');
        item.title=label+" · IST"+(values[i]==="—"?" · No event this day":"");
      }else{
        const radius=Math.abs(1-2*lit)*12;
        svg.innerHTML='<circle cx="16" cy="16" r="12" fill="#172644"/>'+
          '<path fill="currentColor" stroke="none" transform="translate(16 16) scale('+(angle<180?1:-1)+' 1)" d="M0 -12A12 12 0 0 1 0 12A'+radius+' 12 0 0 '+(lit>.5?1:0)+' 0 -12Z"/>';
        item.title=phase+" · "+values[i]+" illuminated";
        item.setAttribute("aria-label",item.title);
      }
      item.prepend(svg);
      return item;
    });
  }
  function pair(label,value){
    const box=document.createElement("div"), title=document.createElement("span"), num=document.createElement("b");
    title.textContent=label;num.textContent=value;
    box.append(title,num);return box;
  }
  function details(city,h,time,d,air,read,clock,station){
    const coord=(n,pos,neg)=>Math.abs(n).toFixed(2)+"° "+(n<0?neg:pos);
    get("geoInfo").textContent=coord(city.lat,"N","S")+", "+coord(city.lon,"E","W")+
      (valid(h?.elevation)?"   |   Elev. "+Math.round(h.elevation)+" m":"")+"   |   IST (UTC+5:30)";
    const current=k=>read(h,k,time),direction=current("wind_direction_10m");
    const compass=station?.variable?"VRB":valid(direction)?"N NE E SE S SW W NW".split(" ")[Math.round(direction/45)%8]:"";
    const metric=(n,u)=>valid(n)?Number(n.toFixed(1))+" "+u:"—";
    const range=valid(d?.temp)&&valid(d?.low)?d.temp-d.low:null;
    get("metrics").replaceChildren(pair("Day high",metric(d?.temp,"°C")),pair("Night low",metric(d?.low,"°C")),
      pair("Daily range",metric(range,"°C")),pair(station?"Day precip.":"Precipitation",metric(d?.rain,"mm")),
      pair(station&&station.readings.wind==null?"Model wind":"Wind",metric(current("wind"),"km/h")+" "+compass),pair(station&&!station.clouds?"Model cloud":"Cloud cover",station?.clouds||metric(current("cloud"),"%")));
    const i=h?.time.indexOf(time), prev=h?.pressure_msl?.[i-3], pressure=current("msl"),uv=current("uv_index");
    const delta=station?.readings.msl==null&&valid(prev)&&valid(pressure)?pressure-prev:null;
    const notes=["",compass,valid(delta)?(delta>0?"+":"")+delta.toFixed(1)+" hPa (3h)":"",
      valid(uv)?uv<3?"Low":uv<6?"Moderate":uv<8?"High":uv<11?"Very high":"Extreme":""];
    [...get("conditions").children].forEach((tile,j)=>{
      if(notes[j]){const note=document.createElement("small");note.textContent=notes[j];tile.append(note);}
    });
    const scale=get("airScale"),aq=air?.value;
    scale.classList.toggle("empty",!valid(aq));
    if(valid(aq)){
      const limits=[0,50,100,150,200,300,500],v=Math.max(0,Math.min(aq,500));
      const j=limits.findIndex((limit,k)=>k>0&&limit>=v);
      const angle=-90+(j-1+(v-limits[j-1])/(limits[j]-limits[j-1]))*30;
      get("aqNeedle").style.transform="rotate("+angle+"deg)";
      get("aqi").style.setProperty("--risk",["#007544","#846000","#ae4800","#bd2935","#8835a5","#811b42"][j-1]);
    }else get("aqi").style.removeProperty("--risk");
    const pollutants=[];
    for(const [name,key] of [["PM₂.₅","pm2_5"],["PM₁₀","pm10"],["NO₂","nitrogen_dioxide"],["O₃","ozone"],["CO","carbon_monoxide"]]){
      const value=air?.pollutants?.[key];
      pollutants.push(pair(name,!valid(value)?"—":key==="carbon_monoxide"?Number((value/1000).toFixed(3))+" mg/m³":value+" µg/m³"));
    }
    get("pollutants").replaceChildren(...pollutants);
    const daily=h?.daily,k=daily?.time.indexOf(time.slice(0,10));
    const duration=daily?.daylight_duration?.[k],minutes=valid(duration)?Math.round(duration/60):NaN;
    const sunTime=stamp=>stamp?clock(stamp):"—";
    get("solar").replaceChildren(solarItem("Sunrise",sunTime(daily?.sunrise?.[k]),"rise"),solarItem("Sunset",sunTime(daily?.sunset?.[k]),"set"),
      solarItem("Daylight",valid(minutes)?Math.floor(minutes/60)+" h "+minutes%60+" m":"—","clock"),
      ...lunarItems(city,time,clock));
  }

  // Keep the plot aligned with the hours currently in view, including after resize.
  let paint=()=>{},queued=false;
  function schedule(){
    if(queued)return;
    queued=true;
    requestAnimationFrame(()=>{queued=false;paint();});
  }
  function trend(strip,times,h,read,clock,now){
    const graph=get("heatTrend");
    let previousStart=-1,previousWidth=-1;
    paint=()=>{
      const w=graph.clientWidth,first=strip.firstElementChild;
      // Switching tabs temporarily hides the strip. Keep the chart for the
      // return to the same width, where the layout cache skips repainting.
      if(!w)return;
      if(!times.length||!first){graph.replaceChildren();return;}
      const step=(strip.children[1]?.offsetLeft-first.offsetLeft)||first.offsetWidth;
      const start=Math.max(0,Math.round(strip.scrollLeft/step));
      if(start===previousStart&&w===previousWidth)return;
      previousStart=start;previousWidth=w;
      const count=Math.max(2,Math.round((w+12)/step));
      const hours=times.slice(start,start+count), values=hours.map(t=>read(h,"temp",t));
      const data=values.filter(valid);
      if(!data.length){graph.replaceChildren();return;}
      const tick=Math.max(1,Math.ceil((Math.max(...data)-Math.min(...data)+2)/5));
      const low=Math.floor((Math.min(...data)-1)/tick)*tick;
      const n=Math.ceil((Math.max(...data)+1-low)/tick);
      const y=v=>122-100*(v-low)/(n*tick);
      let markup='<defs><linearGradient id="tempFill" x2="0" y2="1"><stop stop-color="#24adff" stop-opacity=".49"/><stop offset="1" stop-color="#24adff" stop-opacity=".05"/></linearGradient></defs>';
      for(let j=0;j<=n;j++){
        const v=low+j*tick;
        markup+='<path stroke="currentColor" opacity=".14" d="M44 '+y(v)+' H'+w+'"/><text x="37" y="'+(y(v)+4)+'" text-anchor="end">'+v+'°C</text>';
      }
      let prev=null,labels="";
      values.forEach((v,j)=>{
        const x=62+(w-98)*j/Math.max(1,hours.length-1);
        const t=hours[j]===now?"Now":clock(hours[j]).replace(":00","");
        labels+='<text x="'+x+'" y="144">'+t+'</text>';
        if(!valid(v)){prev=null;return;}
        const pos=x+" "+y(v);
        if(prev){
          markup+='<path fill="url(#tempFill)" d="M'+prev.x+' 122 L'+prev.pos+' '+pos+' V122Z"/><path stroke="#098cf2" stroke-width="2.5" d="M'+prev.pos+' L'+pos+'"/>';
        }
        labels+='<circle cx="'+x+'" cy="'+y(v)+'" r="5" stroke="white" fill="#0697ed"><title>'+t+' · '+v+'°C</title></circle><text font-weight="700" x="'+x+'" y="'+(y(v)-10)+'">'+Math.round(v)+'°</text>';
        prev={pos,x};
      });
      graph.innerHTML='<svg width="100%" height="151" role="img" aria-label="Hourly temperature in degrees Celsius, IST" fill="currentColor" text-anchor="middle">'+markup+labels+'</svg>';
    };
    schedule();
  }
  function setupStrip(id, heading, unit){
    const strip=get(id), nav=document.createElement("div");
    nav.className="forecast-nav";
    const arrows=[-1,1].map(direction=>{
      const button=document.createElement("button");
      button.type="button";
      button.title=(direction<0?"Previous ":"Next ")+unit;
      button.setAttribute("aria-label",button.title);
      button.setAttribute("aria-controls",id);
      button.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20"><path d="'+
        (direction<0?"M12 4l-6 6 6 6":"M8 4l6 6-6 6")+'"/></svg>';
      button.onclick=()=>{
        const x=strip.scrollLeft;
        const positions=[...strip.children].map(card=>card.offsetLeft-strip.firstElementChild.offsetLeft);
        const target=direction<0?positions.reverse().find(p=>p<x-1):positions.find(p=>p>x+1);
        strip.scrollTo({left:target??(direction<0?0:strip.scrollWidth),
          behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
      };
      nav.append(button);
      return button;
    });
    if(heading)document.querySelector(heading).append(nav);
    else{
      // Keep the navigation arrows fixed outside the scrollable links.
      nav.className="workspace-strip";
      strip.before(nav);
      nav.insertBefore(strip,arrows[1]);
      strip.addEventListener("dragstart",e=>e.preventDefault());
      function reveal(){
        const active=strip.querySelector("[aria-current]");
        if(!active)return;
        const left=active.offsetLeft-strip.firstElementChild.offsetLeft;
        const right=left+active.offsetWidth;
        if(left<strip.scrollLeft||right>strip.scrollLeft+strip.clientWidth){
          strip.scrollTo({left:Math.min(left,Math.max(0,right-strip.clientWidth)),
            behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
        }
      }
      function layout(){
        const end=strip.lastElementChild;
        const width=end.offsetLeft-strip.firstElementChild.offsetLeft+end.offsetWidth;
        const overflow=width>nav.clientWidth;
        if(nav.classList.contains("overflowing")!==overflow){
          nav.classList.toggle("overflowing",overflow);
          requestAnimationFrame(reveal);
        }else reveal();
      }
      const resize=new ResizeObserver(layout);
      resize.observe(nav);
      for(const link of strip.children)resize.observe(link);
      let revealFrame;
      new MutationObserver(()=>{
        if(nav.classList.contains("overflowing")&&!revealFrame)revealFrame=requestAnimationFrame(()=>{revealFrame=0;reveal();});
      }).observe(strip,{attributes:true,attributeFilter:["aria-current"],subtree:true});
    }
    function update(){
      arrows[0].disabled=strip.scrollLeft<=1;
      arrows[1].disabled=strip.scrollLeft>=strip.scrollWidth-strip.clientWidth-1;
    }
    strip.addEventListener("scroll",update,{passive:true});
    new ResizeObserver(update).observe(strip);
    let frame;
    new MutationObserver(()=>{
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;update();});
    }).observe(strip,{childList:true});

    // Native touch scrolling retains momentum and vertical page gestures.
    let drag=null, suppressClick=false;
    strip.addEventListener("pointerdown",e=>{
      suppressClick=false;
      if(e.pointerType!=="mouse"||e.button!==0)return;
      drag={id:e.pointerId,x:e.clientX,left:strip.scrollLeft};
    });
    strip.addEventListener("pointermove",e=>{
      if(drag?.id!==e.pointerId)return;
      if(!(e.buttons&1)){finish(e);return;}
      const dx=e.clientX-drag.x;
      if(!suppressClick){
        if(Math.abs(dx)<5)return;
        strip.setPointerCapture(e.pointerId);
        strip.classList.add("dragging");
        suppressClick=true;
      }
      strip.scrollLeft=drag.left-dx;
    });
    function finish(e){
      if(drag?.id!==e.pointerId)return;
      drag=null;
      strip.classList.remove("dragging");
    }
    for(const event of ["pointerup","pointercancel","lostpointercapture"])strip.addEventListener(event,finish);
    strip.addEventListener("pointerleave",e=>{if(!strip.hasPointerCapture(e.pointerId))finish(e);});
    strip.addEventListener("click",e=>{
      if(suppressClick&&e.detail){e.preventDefault();e.stopPropagation();}
      suppressClick=false;
    },true);
  }
  setupStrip("workspaceTabs",null,"section");
  setupStrip("hours",".hour-heading","hour");
  setupStrip("outlook","#daily .panelhead","day");
  get("hours").addEventListener("scroll",schedule,{passive:true});
  new ResizeObserver(schedule).observe(get("hours"));
  return {details,trend};
})();
