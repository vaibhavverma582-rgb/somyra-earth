"use strict";
const SeismicLab=(()=>{
  const by=id=>document.getElementById(id);
  const period=by("labPeriod"),minimum=by("labMagnitude"),container=by("seismicFigures");
  const titles=["Magnitude distribution","Focal depth distribution","Magnitude vs. focal depth","Earthquake activity timeline","Gutenberg–Richter relationship","Earthquake catalogue comparison"];
  const cards=titles.map(title=>{
    const card=document.createElement("article");
    card.className="card lab-figure";
    card.innerHTML='<div class="figure-heading"><h4></h4><button disabled>PNG</button></div><div class="seis-plot"></div><p></p>';
    card.querySelector("h4").textContent=title;
    const button=card.querySelector("button"),plot=card.querySelector(".seis-plot");
    button.setAttribute("aria-label","Download "+title+" as PNG");
    plot.setAttribute("aria-label",title);
    container.append(card);
    return {plot,button,note:card.querySelector("p")};
  });
  minimum.replaceChildren(...Array.from(by("quakeMin").options,o=>o.cloneNode(true)));
  period.onchange=()=>by("quakeRange").querySelector('[data-period="'+period.value+'"]').click();
  minimum.onchange=()=>{by("quakeMin").value=minimum.value;by("quakeMin").dispatchEvent(new Event("change"));};
  by("labQuakeRefresh").onclick=()=>by("quakeReload").click();
  by("seismicJump").onclick=()=>by("seismicLab").scrollIntoView({block:"start"});
  const mode=document.createElement("select");
  mode.setAttribute("aria-label","Catalogue comparison metric");
  mode.add(new Option("Reports over time","counts"));
  mode.add(new Option("Matched magnitudes","matched"));
  cards[5].plot.before(mode);
  container.prepend(cards[5].plot.parentElement);
  mode.onchange=()=>draw();
  const names={emsc:"EMSC",shake:"Raspberry Shake",ovpf:"OVPF-IPGP",usgs:"USGS",ncs:"India NCS",geonet:"GeoNet NZ"};
  function comparison(events,available,colors,windowName,until){
    const matches=events.filter(e=>e.reports.length>1).slice(0,30).reverse();
    const hours={day:24,week:168,month:720}[windowName],interval={day:1,week:6,month:24}[windowName];
    const start=until-hours*3600000,step=interval*3600000;
    const times=Array.from({length:hours/interval},(_,i)=>new Date(start+i*step).toISOString());
    const traces=Object.keys(names).map((key,i)=>{
      const name=names[key],color=colors[i],ok=available.includes(key);
      const series={name:ok?name:name+" (pending or unavailable)",type:"scatter",mode:"lines+markers",
        line:{color,width:2,dash:["solid","dash","dot","dashdot","longdash","longdashdot"][i]},
        marker:{color,size:8,symbol:"circle"}};
      if(mode.value==="counts"){
        const y=times.map(()=>ok?0:null);
        for(const e of events)for(const r of e.reports){
          if(r.source===key&&ok&&r.time>=start&&r.time<=until)y[Math.min(y.length-1,Math.floor((r.time-start)/step))]++;
        }
        if(ok)series.name+=" ("+y.reduce((a,b)=>a+b,0)+")";
        return {name:series.name,type:"bar",marker:{color},x:times,y,
          hovertemplate:name+" · %{y} reports<extra></extra>"};
      }
      const rows=matches.map(e=>e.reports.find(r=>r.source===key));
      if(ok&&!rows.some(Boolean))series.name+=" (no matches)";
      return {...series,x:rows.map((_,j)=>j+1),y:rows.map(r=>r?.mag??null),connectgaps:false,
        text:rows.map(r=>r?r.place+" · "+new Date(r.time).toISOString().slice(0,19)+" UTC<br>"+(r.author||name)+" · "+(r.scale||"M"):""),
        hovertemplate:"%{text} %{y:.2f}<extra>"+name+"</extra>"};
    });
    const coverage=" India NCS covers recent Indian reports only. OVPF-IPGP covers Réunion. GeoNet covers New Zealand and its region. Catalogues may share origins.";
    if(mode.value==="counts")return [traces,"Interval start (UTC)","Reports","Reports per "+interval+"-hour interval at the selected magnitude threshold. Legend totals are before matching. Zero means no matching reports returned."+coverage];
    return [matches.length?traces:null,"Matched event · oldest to newest","Reported magnitude","Latest 30 matches within 30 s and 40 km. Gaps indicate missing reports. Magnitude scales may differ."+coverage];
  }
  let latest,revision=0;
  function histogram(values,width,unit,origin=0){
    if(!values.length)return null;
    const bins=values.map(v=>Math.floor((v-origin)/width+1e-9));
    const start=Math.min(...bins),end=Math.max(...bins);
    const counts=Array(end-start+1).fill(0);
    for(const b of bins)counts[b-start]++;
    const fmt=n=>Number((origin+n*width).toFixed(2));
    return {type:"bar",textposition:"none",width:width*.9,x:counts.map((_,i)=>origin+(start+i+.5)*width),y:counts,
      text:counts.map((_,i)=>fmt(start+i)+" – <"+fmt(start+i+1)+" "+unit),
      hovertemplate:"%{text}<br>%{y} earthquakes<extra></extra>"};
  }
  function datasets(events,windowName,cutoff,until){
    const depths=events.filter(e=>Number.isFinite(e.depth)),mags=events.map(e=>e.mag);
    const interval={day:1,week:6,month:24}[windowName],hours={day:24,week:168,month:720}[windowName];
    const step=interval*3600000,start=until-hours*3600000,counts=Array(hours/interval).fill(0);
    for(const e of events){
      const bin=Math.floor((e.time-start)/step);
      if(bin>=0&&bin<counts.length)counts[bin]++;
      else if(e.time===until)counts[counts.length-1]++;
    }
    const thresholds=[],cumulative=[];
    const ordered=[...mags].sort((a,b)=>a-b);
    for(let m=Math.round(cutoff*10),j=0;m<=Math.floor(ordered.at(-1)*10+1e-8);m++){
      while(j<ordered.length&&ordered[j]<m/10)j++;
      thresholds.push(m/10);cumulative.push(ordered.length-j);
    }
    const depthNote=depths.length+" of "+events.length+" events have reported depths.";
    const utc=t=>new Date(t).toISOString().slice(5,16).replace("T"," ");
    return [
      [histogram(mags,.2,"M",cutoff),"Magnitude","Earthquakes","Catalogue magnitudes grouped in 0.2-unit intervals."],
      [histogram(depths.map(e=>e.depth),20,"km"),"Focal depth (km)","Earthquakes",depthNote+" Bins span 20 km."],
      [depths.length?{type:"scatter",mode:"markers",x:depths.map(e=>e.mag),y:depths.map(e=>e.depth),
        text:depths.map(e=>e.place+" · "+utc(e.time)+" UTC"),hovertemplate:"%{text}<br>M %{x} · %{y} km<extra></extra>"}:null,
        "Magnitude","Depth (km)",depthNote+" Depth increases downwards."],
      [{type:"scatter",mode:"lines+markers",x:counts.map((_,i)=>new Date(start+i*step).toISOString()),y:counts,
        text:counts.map((_,i)=>utc(start+i*step)+" – "+utc(start+(i+1)*step)+" UTC"),
        hovertemplate:"%{text}<br>%{y} earthquakes<extra></extra>"},"Interval start (UTC)","Earthquakes",
        "Events per "+interval+"-hour interval, ending at the catalogue check time."],
      [{type:"scatter",mode:"lines+markers",x:thresholds,y:cumulative.map(v=>Math.log10(v)),customdata:cumulative,
        hovertemplate:"M ≥ %{x:.1f}<br>N = %{customdata}<br>log₁₀ N = %{y:.3f}<extra></extra>"},
        "Magnitude threshold (M)","log₁₀ N (≥ M)","Observed cumulative counts at 0.1 magnitude steps. Short windows and incomplete reporting can affect the slope."]
    ];
  }
  // Use exactly the same bin edges, sorting and thresholds on both paths.
  let cancelJob,computed;
  async function prepare(events,period,minimum,until){
    if(computed?.events===events && computed.period===period &&
       computed.minimum===minimum && computed.until===until)return computed.specs;
    const args=[events,period,minimum,until];
    let specs;
    if(events.length>=500 && typeof Worker!=="undefined"){
      try{
        specs=await new Promise((resolve,reject)=>{
          const code=histogram.toString()+"\n"+datasets.toString()+
            "\nself.onmessage=e=>postMessage(datasets(...e.data));";
          const url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
          let worker,deadline;
          function finish(done,value){
            clearTimeout(deadline);
            worker?.terminate();
            URL.revokeObjectURL(url);
            cancelJob=null;
            done(value);
          }
          try{
            worker=new Worker(url);
            cancelJob=()=>finish(resolve,null);
            worker.onmessage=e=>finish(resolve,e.data);
            worker.onerror=e=>{e.preventDefault();finish(reject,e);};
            deadline=setTimeout(()=>finish(reject,Error("Timed out")),15000);
            worker.postMessage(args);
          }catch(error){finish(reject,error);}
        });
        if(!specs)return null;
      }catch{ /* Local files and restrictive worker policies use the original calculation. */ }
    }
    specs??=datasets(...args);
    computed={events,period,minimum,until,specs};
    return specs;
  }
  let visible=false;
  new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;if(visible)draw();
  },{rootMargin:"450px 0px"}).observe(container);
  document.addEventListener("atlas-route",()=>{
    if(!by("research").hidden)return;
    ++revision;cancelJob?.();computed=null;
    for(const {plot,button} of cards){
      button.onclick=null;
      if(plot.data)window.Plotly?.purge(plot);
    }
  });
  async function draw(){
    const token=++revision;cancelJob?.();
    if(!visible||!latest||by("research").hidden||typeof AtlasScience==="undefined")return;
    const [events,windowName,cutoff,generated,message,available]=latest;
    const dark=document.documentElement.dataset.theme==="dark",style=getComputedStyle(container);
    const color=name=>style.getPropertyValue(name).trim();
    const colors=dark?["#3abdf2","#42d5bc","#ffb358","#78a7ff","#fd8298","#cb99ff"]:["#0979b3","#008171","#bc5b00","#325ac4","#bf3657","#8341ac"];

    for(const {plot,button,note} of cards){
      button.disabled=true;
      if(!events.length){
        note.textContent="";
        if(plot.data)window.Plotly.purge(plot);
        plot.textContent=generated?"No earthquakes match this selection.":message;
      }
    }
    if(!events.length)return;
    try{
      const [engine,specs]=await Promise.all([AtlasScience.plotting(),prepare(events,windowName,cutoff,generated)]);
      if(token!==revision)return;
      for(const [i,{plot,button,note}] of cards.entries()){
        if(i)await new Promise(resolve=>requestAnimationFrame(resolve));
        if(token!==revision||!visible||by("research").hidden)return;
        const [trace,xTitle,yTitle,description]=i===5?comparison(events,available,colors,windowName,generated):specs[i];
        note.textContent=description;
        if(!trace){if(plot.data)engine.purge(plot);plot.textContent=i===5?"No shared events in this selection. Try Reports over time or a longer period.":"No reported focal depths.";continue;}
        if(!plot.data)plot.replaceChildren();
        const axis=t=>({title:{text:t,font:{size:12},standoff:12},tickfont:{size:11},automargin:true,gridcolor:color("--edge"),zerolinecolor:color("--edge"),nticks:5});
        const xaxis=axis(xTitle),yaxis=axis(yTitle);
        if(i===2)yaxis.autorange="reversed";
        if(i===3)Object.assign(xaxis,{type:"date",tickformat:"%H:%M<br>%d %b",tickangle:0,nticks:4});
        if(i===0||i===1||i===3){
          yaxis.rangemode="tozero";
          if(Math.max(...trace.y)<6)yaxis.dtick=1;
        }
        if(i===5){
          if(mode.value==="matched"){
            const n=trace[0].x.length;
            Object.assign(xaxis,{range:[.5,n+.5],dtick:Math.max(1,Math.ceil(n/6)),tick0:1});
          }else{
            Object.assign(xaxis,{type:"date",tickformat:"%H:%M<br>%d %b",nticks:4});
            yaxis.rangemode="tozero";
            if(trace.every(t=>t.y.every(v=>v<6)))yaxis.dtick=1;
          }
        }
        else trace.marker={color:colors[i],size:i===2?8:5,opacity:i===2 ? .67 : .9};
        if(trace.mode==="lines+markers")trace.line={color:colors[i],width:2};
        await engine.react(plot,i===5?trace:[trace],{autosize:true,margin:{t:i===5?90:14,r:18,b:48,l:54},
          paper_bgcolor:color("--surface"),plot_bgcolor:color("--surface"),font:{color:color("--ink"),family:"system-ui"},
          ...(i===5&&mode.value==="counts"?{barmode:"group",hovermode:"x unified"}:{}),
          xaxis,yaxis,showlegend:i===5,legend:{orientation:"h",y:1.03,yanchor:"bottom",font:{size:10}},bargap:.12},{responsive:true,displaylogo:false,displayModeBar:false});
        if(token!==revision)return;
        button.disabled=false;
        button.onclick=()=>engine.downloadImage(plot,{format:"png",scale:2,filename:"Somyra-"+titles[i]+"-"+windowName+"-M"+cutoff});
      }
    }catch(error){if(token===revision)by("labQuakeStatus").textContent=message+" · "+error.message;}
  }
  new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  return {catalogues:names,update(events,windowName,cutoff,generated,message,available){
    period.value=windowName;minimum.value=String(cutoff);
    by("labQuakeStatus").textContent=events.length+" unique events · "+available.length+" of "+Object.keys(names).length+" catalogues · "+message;
    latest=[events,windowName,cutoff,generated,message,available];draw();
  }};
})();
