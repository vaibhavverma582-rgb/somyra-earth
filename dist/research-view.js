const ResearchView=(()=>{
  const climateIds=[13,14,15,21,22,23,24,25],hourlyIds=[2,6,7,8,9,10,11,12,16,20];
  const nowYear=new Date().getUTCFullYear();
  const options=items=>items.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join("");
  const safeName=s=>s.replace(/[^a-z0-9-]+/gi,"-").slice(0,80);
  function table(traces){
    const rows=[];
    traces.forEach(t=>{
      if(t.z){t.z.forEach((row,j)=>row.forEach((v,i)=>rows.push({series:t.name||"Grid",x:t.x[i],y:t.y[j],value:v})));return;}
      const n=Math.max(t.x?.length||0,t.y?.length||0,t.r?.length||0);
      for(let i=0;i<n;i++)rows.push({series:t.name||t.type,x:t.x?.[i]??t.theta?.[i]??null,y:t.y?.[i]??t.r?.[i]??null,
        ...(t.customdata?{source_value:t.customdata[i]}:{}),...(t.text?{label:t.text[i]}:{})});
    });return rows;
  }
  function file(name,body,type){
    const a=document.createElement("a"),url=URL.createObjectURL(new Blob([body],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  // Space simultaneous Plotly initializations across rendering opportunities.
  let plotQueue=Promise.resolve();
  function schedulePlot(task){
    const pending=plotQueue.then(()=>new Promise(resolve=>requestAnimationFrame(resolve))).then(task);
    plotQueue=pending.catch(()=>{});
    return pending;
  }
  function mount(host,api){
    const shared={imports:new Map(),geo:new Map(),cards:new Map()};
    let count=0;
    for(const [category,names] of api.groups){
      const heading=document.createElement("h3");
      heading.textContent=category;
      host.append(heading);
      const entries=names.map(name=>[++count,name]);
      if(category==="Climate")extras.forEach((name,i)=>entries.push([21+i,name]));
      for(const [id,name] of entries){
        const card=document.createElement("article");
        card.className="card lab-figure";
        card.dataset.chart=id;
        host.append(card);
        shared.cards.set(id,mountCard(card,api,id,name,shared));
      }
    }
    let latest;
    const panel=document.getElementById("research");
    const visible=new Set(),themeChanges=new WeakSet();
    const observer=panel&&typeof IntersectionObserver!=="undefined"?new IntersectionObserver(entries=>{
      for(const entry of entries){
        const card=shared.cards.get(+entry.target.dataset.chart);
        if(!entry.isIntersecting){visible.delete(card);continue;}
        visible.add(card);
        if(latest&&!panel.hidden)card.update(...latest,themeChanges.delete(card));
      }
    },{rootMargin:"450px 0px"}):null;
    if(observer)host.querySelectorAll("[data-chart]").forEach(card=>observer.observe(card));
    function render(force=false){
      if(!latest||host.closest("[hidden]"))return;
      for(const card of observer?visible:shared.cards.values())card.update(...latest,force);
    }
    if(panel)new MutationObserver(()=>{
      if(panel.hidden){
        visible.clear();
        for(const card of shared.cards.values())card.dispose();
      }else render();
    }).observe(panel,{attributes:true,attributeFilter:["hidden"]});
    new MutationObserver(()=>{
      for(const card of shared.cards.values())if(!visible.has(card))themeChanges.add(card);
      render(true);
    }).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return {update(...args){latest=args;render();}};
  }
  const extras=["Climograph","Long-Term Climate Trend","Climate Stripes","Standardized Precipitation Index (SPI-1)","SST Anomaly"];
  function mountCard(host,api,n,title,shared){
    host.innerHTML='<div class="figure-heading"><h4></h4><button type="button" data-export="png" disabled>PNG</button></div><div class="lab-display"></div><div class="lab-status" role="status"></div><details class="figure-options"><summary>Settings &amp; data</summary><div class="lab-tools">'+
      '<label data-scope="profile">Sounding source<select class="profile-source"><option value="gfs">GFS forecast</option><option value="igra">NOAA IGRA observation</option></select></label>'+
      '<label data-scope="igra">IGRA station text file<input class="igra-file" type="file" accept=".txt,text/plain"></label><label data-scope="igra">Observed launch (UTC)<select class="launch"></select></label>'+
      '<label data-scope="model">Variable<select class="variable">'+options(Object.entries(ResearchSeries.variables).map(([k,[v,u]])=>[k,v+" ("+u+")"]))+'</select></label>'+
      '<label data-scope="model">Forecast run<select class="run-mode"><option value="">Latest operational</option><option value="fixed">Fixed initialization</option></select></label><label data-scope="run">Initialization (UTC)<input class="run" type="datetime-local" step="3600"></label>'+
      '<fieldset data-scope="model"><legend>Models</legend>'+Object.keys(ResearchSeries.colors).map(n=>'<label><input class="model" type="checkbox" checked value="'+n+'"> '+n+'</label>').join("")+'</fieldset>'+
      '<label data-scope="hours">Forecast period<select class="hours">'+options([[24,"24 hours"],[48,"48 hours"],[72,"72 hours"],[168,"7 days"]])+'</select></label>'+
      '<label data-scope="hours">Interval<select class="step">'+options([[1,"Hourly"],[3,"3-hourly"],[6,"6-hourly"],[24,"24-hourly"]])+'</select></label>'+
      '<label>Time display<select class="zone">'+options([["local","Location time"],["UTC","UTC"],["Asia/Kolkata","IST (UTC+05:30)"]])+'</select></label>'+
      '<label data-scope="climate">From month<input class="start" type="month" min="1981-01"></label><label data-scope="climate">Through month<input class="end" type="month"></label>'+
      '<label data-scope="period">Aggregation<select class="unit">'+options([["monthly","Monthly"],["seasonal","Seasonal (DJF / MAM / JJA / SON)"],["annual","Annual"]])+'</select></label>'+
      '<label data-scope="space">Meridional transect<select class="extent">'+options([["regional","Regional · ±8°"],["global","Global · 80°S–80°N"]])+'</select></label>'+
      '<button type="button" class="refresh">Refresh data</button></div>'+
      '<details class="lab-import"><summary>Optional station CSV</summary><label>Matched temperature CSV (°C) <input type="file" accept=".csv,text/csv"></label><p>Columns: time,observed,gfs,ecmwf,icon. Use matched station temperatures, equal forecast lead times and ISO timestamps with UTC offsets. Importing from another graph opens Forecast vs Observed.</p><span class="csv-feedback" role="status"></span><button class="use-station" type="button" hidden>Use nearby station</button></details>'+
      '<div class="lab-stats"></div>'+
      '<div class="lab-actions" hidden><button data-export="csv">CSV</button><button data-export="json">JSON</button><button data-export="svg">SVG</button><button class="reset">Reset view</button><button class="full">Fullscreen</button><span class="netcdf"></span></div></details>';
    const q=s=>host.querySelector(s),section=q("details"),status=q(".lab-status"),actions=q(".lab-actions"),stats=q(".lab-stats"),display=q(".lab-display");
    const {imports,geo}=shared,soundings=new Map(),png=q("[data-export=png]");
    q("h4").textContent=title;
    const metadata=document.createElement("div");
    section.append(metadata);
    let city,time,record,version=0,key="",controller,timer,current,updated=0,lastHourly;
    q(".run").value=new Date(Date.now()-86400000).toISOString().slice(0,10)+"T00:00";q(".start").value=(nowYear-1)+"-01";q(".end").value=(nowYear-1)+"-12";
    function settings(){return {sounding:q(".profile-source").value,launch:q(".launch").value,run:q(".run-mode").value?q(".run").value:"",variable:q(".variable").value,models:Array.from(host.querySelectorAll(".model:checked"),e=>e.value),hours:+q(".hours").value,step:+q(".step").value,
      start:q(".start").value,end:q(".end").value,unit:q(".unit").value,extent:q(".extent").value,zone:q(".zone").value};}
    function conceal(){png.disabled=true;metadata.replaceChildren();actions.hidden=true;stats.replaceChildren();if(q(".lab-plot"))q(".lab-plot").hidden=true;}
    function showMeta(result,meta,stale){
      const zone=meta.timezone;
      function stamp(value){
        const date=new Date(value);
        const parts=new Intl.DateTimeFormat("en-GB",{timeZone:zone,day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"shortOffset"}).format(date);
        return zone==="Asia/Kolkata"?parts.replace(/GMT\+5:30$/,"IST"):zone==="UTC"?parts.replace(/GMT$/,"UTC"):parts;
      }
      const coordinate=(n,pos,neg)=>Math.abs(n).toFixed(3)+"° "+(n<0?neg:pos);
      const fields=document.createElement("dl");fields.className="research-meta";
      function field(label,value,detail){
        const item=document.createElement("div"),term=document.createElement("dt"),definition=document.createElement("dd");
        term.textContent=label;definition.textContent=value;item.append(term,definition);
        if(detail){const sub=document.createElement("small");sub.textContent=detail;definition.append(sub);}
        fields.append(item);
      }
      const coords=coordinate(meta.latitude,"N","S")+", "+coordinate(meta.longitude,"E","W");
      field("Location",meta.location,coords+(Number.isFinite(meta.elevation_m)?" · Grid elevation "+meta.elevation_m+" m":""));
      const [source,...notes]=result.note.split(" · ");
      field("Data source",source,result.station?result.station.name+" ("+result.station.id+")":"");
      if(result.displayPeriod){
        const [first,last]=result.displayPeriod;
        field("Forecast period",stamp(first)+" – "+stamp(last),"Sample interval: "+meta.settings.step+" h");
      }else field("Selected time",stamp(meta.selected_valid_utc));
      field("Last checked",stamp(meta.last_checked_utc));
      status.replaceChildren();
      if(stale){const warning=document.createElement("p");warning.textContent="Previously loaded data";status.append(warning);}
      status.append(document.createTextNode(n===25?meta.location+" · "+source+" · "+meta.settings.start+(meta.settings.start===meta.settings.end?"":" – "+meta.settings.end):source));metadata.append(fields);
      const method=result.displayMethod??notes.join(" · ");
      if(method){
        const details=document.createElement("details"),title=document.createElement("summary"),body=document.createElement("p");
        title.textContent="Coverage and methodology";
        body.textContent=method.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?(?: (?:UTC|IST))?/g,raw=>{
          const value=raw.replace(/ (UTC|IST)$/,"");
          const explicit=/Z$|[+-]\d{2}:\d{2}$/.test(value);
          return stamp(explicit?value:value+(raw.endsWith(" UTC")?"Z":"+05:30"));
        }).replace(/(IST|UTC|GMT[+−-][\d:]+) IST/g,"$1").replace(/\. · /g," · ");
        details.append(title,body);metadata.append(details);
      }
    }
    function formatTime(value,zone){return new Intl.DateTimeFormat("en-GB",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",timeZoneName:"shortOffset",hourCycle:"h23"}).format(value);}
    function updateScope(id){
      const profile=[1,3,4,5].includes(id);
      const enabled={profile,igra:profile&&q(".profile-source").value==="igra",run:id===16&&Boolean(q(".run-mode").value),model:id===16,hours:hourlyIds.includes(id),climate:climateIds.includes(id),period:climateIds.includes(id)&&![24,25].includes(id),space:id===20};
      host.querySelectorAll("[data-scope]").forEach(el=>el.hidden=!enabled[el.dataset.scope]);
      q(".use-station").hidden=n<17||n>19||!imports.has(city.lat+","+city.lon);
    }
    // SST is ocean-only. Reference points never change the dashboard location.
    let oceanSelect,oceanDistance;
    const oceans=[
      ["Arabian Sea",15.125,65.125],["Bay of Bengal",15.125,88.125],
      ["South Indian Ocean",-15.125,75.125],["North Atlantic",25.125,-45.125],
      ["North Pacific",20.125,-150.125],["South Pacific",-20.125,-125.125]
    ].map(([name,lat,lon])=>({name,lat,lon}));
    if(n===25){
      const label=document.createElement("label");
      label.textContent="Ocean reference ";
      oceanSelect=document.createElement("select");
      oceanSelect.style.maxWidth="100%";
      label.append(oceanSelect);
      oceanDistance=document.createElement("small");
      oceanDistance.style.display="block";
      display.before(label,oceanDistance);
      oceanSelect.onchange=()=>draw(true);
      q(".zone").value="UTC";
    }
    // Search great-circle rings for a water cell with a coastal buffer.
    function offshore(origin){
      const rad=Math.PI/180,lat=origin.lat*rad;
      for(let i=1;i<=120;i++){
        const arc=i*.5*rad;
        for(let j=0;j<48;j++){
          const bearing=j*Math.PI/24;
          const y=Math.asin(Math.sin(lat)*Math.cos(arc)+Math.cos(lat)*Math.sin(arc)*Math.cos(bearing));
          const x=origin.lon+Math.atan2(Math.sin(bearing)*Math.sin(arc)*Math.cos(lat),Math.cos(arc)-Math.sin(lat)*Math.sin(y))/rad;
          const p={lat:Math.floor(y/rad*4)/4+.125,lon:Math.floor(((x+540)%360-180)*4)/4+.125};
          if(Math.abs(p.lat)>89||!AtlasMap.ocean(p.lat,p.lon))continue;
          if([[-.5,0],[.5,0],[0,-.5],[0,.5]].every(([dy,dx])=>AtlasMap.ocean(p.lat+dy,p.lon+dx)))
            return {...p,distance:Math.round(6371*d3.geoDistance([origin.lon,origin.lat],[p.lon,p.lat]))};
        }
      }
    }
    let autoPoint;
    if(n===25)window.addEventListener("atlas-land-ready",()=>{oceanSelect.dataset.place="";draw();},{once:true});
    function oceanPoint(){
      if(oceanSelect.dataset.place!==city.lat+","+city.lon){
        oceanSelect.dataset.place=city.lat+","+city.lon;
        const format=p=>Math.abs(p.lat).toFixed(3)+"°"+(p.lat<0?"S":"N")+" "+Math.abs(p.lon).toFixed(3)+"°"+(p.lon<0?"W":"E");
        oceanSelect.replaceChildren();
        autoPoint=AtlasMap.ocean(city.lat,city.lon)?city:WorldAtlas.land(city.lat,city.lon)!==null?offshore(city):null;
        if(autoPoint){
          const xy=[autoPoint.lon,autoPoint.lat];
          const sea=marineAreas.find(([,shape])=>d3.geoContains(shape,xy)!==(d3.geoArea(shape)>2*Math.PI))?.[0]||"Open ocean";
          autoPoint={...autoPoint,name:sea};
          oceanSelect.add(new Option(sea+" · "+format(autoPoint)+" (auto)","auto"));
        }
        else oceanSelect.add(new Option("Select ocean reference","auto"));
        oceans.forEach((p,i)=>oceanSelect.add(new Option(p.name+" · "+format(p),String(i))));
      }
      const automatic=oceanSelect.value==="auto";
      oceanDistance.textContent=automatic&&autoPoint?.distance
        ?"About "+autoPoint.distance.toLocaleString("en-US")+" km from "+(city.shortName||city.name.split(/ · |, /)[0]):"";
      return automatic?autoPoint:oceans[+oceanSelect.value];
    }
    async function draw(force=false,network=false){
      if(!city||host.closest("[hidden]"))return;
      const point=n===25?oceanPoint():city;
      if(!point){++version;controller?.abort();key="";conceal();status.textContent="Choose an ocean point for sea surface temperature.";return;}
      const o=settings(),loc=point.lat+","+point.lon;
      const next=[loc,city.lat,city.lon,time,n,JSON.stringify(o)].join("/"),hourly=(n===2||(n>=7&&n<=12))?record?.hourly:null;
      if(!force&&key===next&&lastHourly===hourly){
        if(current?.key===key&&current.meta.location!==point.name){
          current.meta.location=point.name;
          showMeta(current.result,current.meta,current.meta.stale);
        }
        return;
      }
      lastHourly=hourly;key=next;const seq=++version;
      controller?.abort();controller=new AbortController();api.setSignal(controller.signal);
      updateScope(n);conceal();status.textContent="Loading "+title+"…";
      if(!network&&!hourly&&record?.pending?.has("hourly")&&(n===2||n>=7&&n<=12)){
        key="";
        return;
      }
      try{
        if(network)api.clear();
        if(n===16&&!o.models.length)throw Error("Select at least one forecast model.");

        const useObservation=[1,3,4,5].includes(n)&&o.sounding==="igra";
        const observation=useObservation?soundings.get(loc)?.find(s=>s.stamp===o.launch):null;
        if(useObservation&&!observation)throw Error("Import an uncompressed NOAA IGRA station file for this location and select a launch.");

        const info=n===25?{timezone:"UTC"}:geo.get(loc)||api.json("https://api.open-meteo.com/v1/forecast",{latitude:point.lat,longitude:point.lon,timezone:"auto",current:"temperature_2m",forecast_days:1}).then(v=>{
          const g={timezone:v.timezone,elevation:v.elevation};geo.set(loc,g);if(geo.size>32)geo.delete(geo.keys().next().value);return g;
        }).catch(()=>({timezone:point.timezone||"UTC",elevation:point.elevation}));
        const [result,g]=await Promise.all([api.graph(n,point,time,record,imports.get(loc),{...o,signal:controller.signal,network,observation}),info]);
        if(seq!==version)return;
        if(!result.traces.some(t=>(t.z?.flat()||t.r||(t.type==="histogram"?t.x:t.y)||[]).some(Number.isFinite)))throw Error("No finite data in this selection.");
        const engine=await api.plotting();if(seq!==version)return;
        const zone=o.zone==="local"?(g.timezone||"UTC"):o.zone,instant=new Date(observation?.stamp||time+"+05:30"),valid=formatTime(instant,zone);
        const meta={graph:title,location:point.name,latitude:point.lat,longitude:point.lon,elevation_m:g.elevation??null,timezone:zone,location_timezone:g.timezone,
          selected_valid_time:valid,selected_valid_utc:instant.toISOString(),source_and_method:result.note,model_init_utc:n===16&&o.run?o.run+"Z":null,units:result.units||result.layout.yaxis?.title?.text||result.note,
          x_axis:result.layout.xaxis?.title?.text,y_axis:result.layout.yaxis?.title?.text,model_grids:result.grids,observation_station:result.station,settings:o,stale:false,last_checked_utc:new Date(api.checked(controller.signal)||imports.get(loc)?.importedAt||Date.now()).toISOString()};
        const dark=document.documentElement.dataset.theme==="dark",paper=dark?"#1b263b":"#ffffff",ink=dark?"#e8f0ec":"#183d42",grid=dark?"#34435a":"#dce6e2";
        const layout={height:n===25?327:390,autosize:true,margin:{t:24,r:n===21?74:42,b:96,l:66},paper_bgcolor:paper,plot_bgcolor:paper,font:{color:ink,family:"system-ui"},
          colorway:dark?["#42d5bc","#ffac63","#67bcff","#e798df"]:["#238578","#c86e4d","#5285bc","#a873a8"],legend:{orientation:"h",x:.5,xanchor:"center",y:1.04,yanchor:"bottom",font:{size:11},tracegroupgap:4},...result.layout};
        if(layout.polar){
          layout.polar.bgcolor=paper;
          for(const axis of ["angularaxis","radialaxis"]){
            layout.polar[axis]={gridcolor:grid,linecolor:grid,nticks:6,...layout.polar[axis]};
          }
        }
        for(const axis of ["xaxis","yaxis"]){layout[axis]={gridcolor:grid,zerolinecolor:grid,automargin:true,...layout[axis]};}
        if(n===9){
          const hours=record.hourly?.time?.filter(v=>v>=time).slice(0,o.hours).filter((_,i)=>i%o.step===0);
          if(hours?.length===result.traces[0]?.y?.length){
            const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"});
            result.traces[0].x=hours.map(t=>fmt.format(new Date(t+"+05:30")));
            layout.xaxis.title={text:"Forecast date ("+zone+")"};
          }
        }
        const data=result.traces.map(t=>{
          const color=ResearchSeries.colors[t.name];return color?{...t,line:{...t.line,color},marker:{...t.marker,color}}:{...t};
        });
        // Use absolute UTC coordinates for spacing; label ticks and hover in the requested IANA zone.
        const dated=data.find(t=>typeof t.x?.[0]==="string"&&/^\d{4}-\d\d-\d\dT/.test(t.x[0]));
        if(dated){
          for(const t of data){if(!t.x)continue;t.x=t.x.map(v=>/Z$|[+-]\d\d:\d\d$/.test(v)?v:new Date(v+"+05:30").toISOString());
            t.hovertext=t.x.map(v=>formatTime(new Date(v),zone));t.hovertemplate=t.hovertemplate?"%{hovertext}<br>"+t.hovertemplate:"%{hovertext}<br>%{y}<extra>%{fullData.name}</extra>";if(t.type==="heatmap")delete t.hovertemplate;}
          // Keep the zone on the axis and full timestamps on hover.
          const ticks=dated.x, count=Math.min(ticks.length,4);
          const tickvals=Array.from({length:count},(_,i)=>ticks[Math.round(i*(ticks.length-1)/Math.max(1,count-1))]);
          const dateLabel=new Intl.DateTimeFormat("en-GB",{timeZone:zone,day:"numeric",month:"short"});
          const clockLabel=new Intl.DateTimeFormat("en-GB",{timeZone:zone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
          const yearLabel=new Intl.DateTimeFormat("en-GB",{timeZone:zone,year:"numeric"});
          const ticktext=tickvals.map(v=>{
            const stamp=new Date(v),day=dateLabel.format(stamp);
            if(n===25)return o.start.slice(0,4)===o.end.slice(0,4)?day:day+"<br>"+yearLabel.format(stamp);
            return clockLabel.format(stamp)+"<br>"+day;
          });
          layout.xaxis={...layout.xaxis,type:"date",title:{text:"Valid time ("+zone+")",standoff:12,font:{size:12}},
            tickmode:"array",tickvals,ticktext,tickangle:0,tickfont:{size:11}};
          layout.margin={...layout.margin,t:36,b:76};
        }
        const plot=document.createElement("div");plot.className="lab-plot";if(q(".lab-plot")?.data)engine.purge(q(".lab-plot"));display.replaceChildren(plot);
        await schedulePlot(()=>{
          if(seq!==version||host.closest("[hidden]"))return;
          return engine.newPlot(plot,data,layout,AtlasScience.chartConfig(layout,{responsive:true,displaylogo:false,modeBarButtonsToRemove:["lasso2d","select2d"]}));
        });if(seq!==version)return;
        updated=Date.now();current={key,result,meta,plot,layout,data};showMeta(result,meta,false);actions.hidden=false;png.disabled=false;
        for(const [name,value] of Object.entries(result.summary||{})){if(!Number.isFinite(value))continue;const s=document.createElement("span");
          s.textContent=name+" "+Number(value.toFixed(3));stats.append(s);}
        if(result.summaryUnit&&stats.children.length){const units=document.createElement("small");units.textContent="Values in "+result.summaryUnit+" · variance in squared units";stats.append(units);}
        q(".netcdf").replaceChildren();for(const f of result.files||[]){if(!/^https:\/\//i.test(f.url))continue;const a=document.createElement("a");a.href=f.url;a.textContent="NetCDF "+f.year;a.target="_blank";a.rel="noopener";q(".netcdf").append(a);}
      }catch(e){if(seq!==version)return;updated=Date.now();if(current?.key===key&&display.contains(current.plot)){current.meta.stale=true;current.plot.hidden=false;actions.hidden=false;png.disabled=false;showMeta(current.result,current.meta,true);status.append(document.createTextNode(" "+e.message));}
        else{
          conceal();status.textContent=point.name+" · "+(e.message||"Research data unavailable.");
          if(n===25){
            const retry=document.createElement("button");
            retry.type="button";retry.textContent="Retry SST";retry.onclick=()=>draw(true,true);
            status.append(" ",retry);
          }
        }}
    }
    function schedule(){++version;controller?.abort();conceal();clearTimeout(timer);timer=setTimeout(()=>draw(true),100);}
    if(climateIds.includes(n)){
      const long=[22,23,24].includes(n);
      q(".start").value=long?"1991-01":(nowYear-1)+(n===25?"-12":"-01");
      q(".unit").value=long&&n!==24?"annual":n===15?"seasonal":"monthly";
    }
    function launches(loc){
      q(".launch").replaceChildren(...(soundings.get(loc)||[]).map(s=>new Option(s.stamp,s.stamp)));
    }
    q(".igra-file").onchange=async e=>{
      e.stopPropagation();const f=e.target.files[0],point=city,loc=point.lat+","+point.lon;if(!f)return;
      try{if(f.size>20e6)throw Error("Use an IGRA text excerpt below 20 MB.");soundings.set(loc,api.readIgra(await f.text(),point));
        if(loc===city.lat+","+city.lon){launches(loc);schedule();}}
      catch(error){if(loc===city.lat+","+city.lon){++version;conceal();status.textContent=error.message;}}
      e.target.value="";
    };
    q(".lab-tools").onchange=schedule;
        q(".refresh").onclick=()=>draw(true,true);
    q(".full").onclick=async()=>{try{if(document.fullscreenElement===host)await document.exitFullscreen();else await host.requestFullscreen();}catch{status.textContent+=" · Fullscreen unavailable."; }};
    q(".reset").onclick=()=>{if(current)window.Plotly.react(current.plot,current.data,structuredClone(current.layout),AtlasScience.chartConfig(current.layout,{responsive:true,displaylogo:false})).then(()=>window.Plotly.relayout(current.plot,{"xaxis.autorange":true,...(current.result.layout.yaxis?.range?{"yaxis.range":current.result.layout.yaxis.range}:{"yaxis.autorange":true})}));};
    png.onclick=actions.onclick=async e=>{
      const ext=e.target.dataset.export;if(!ext||!current)return;
      const {meta,result,plot}=current,name=safeName(meta.graph+"-"+meta.location);
      try{if(["png","svg"].includes(ext)){await window.Plotly.downloadImage(plot,{format:ext,filename:name,scale:ext==="png"?2:1});return;}
        const rows=result.dataset||table(result.traces);
        if(ext==="json"){file(name+".json",JSON.stringify({metadata:meta,statistics:result.summary,data:rows},null,2),"application/json");return;}
        const metadata=Object.fromEntries(Object.entries(meta).filter(([,v])=>v!==undefined).map(([k,v])=>["meta_"+k,typeof v==="object"?JSON.stringify(v):v]));
        const keys=[...new Set(rows.flatMap(Object.keys)),...Object.keys(metadata)];
        const quote=v=>'"'+String(typeof v==="string"&&/^[=+@\t\r]/.test(v)?"'"+v:v??"").replaceAll('"','""')+'"';
        file(name+".csv",[keys.map(quote).join(","),...rows.map(row=>keys.map(k=>quote(k in metadata?metadata[k]:row[k])).join(","))].join("\r\n"),"text/csv;charset=utf-8");
      }catch(e){status.textContent+=" · Export failed: "+e.message;}
    };
    function refreshVerification(){
      for(const id of [17,18,19])shared.cards.get(id).refresh();
    }
    q(".use-station").onclick=()=>{imports.delete(city.lat+","+city.lon);q(".lab-import").open=false;q(".csv-feedback").textContent="";refreshVerification();};
    q(".lab-import input").onchange=async e=>{
      const input=e.target,file=input.files[0];if(!file||!city)return;
      const loc=city.lat+","+city.lon,feedback=q(".csv-feedback");
      feedback.textContent="";
      try{
        if(file.size>5e6)throw Error("Choose a CSV under 5 MB.");
        const rows=api.readPairs(await file.text());rows.importedAt=Date.now();imports.set(loc,rows);
        if(loc!==city.lat+","+city.lon)return;
        feedback.textContent=file.name+" · "+rows.length+" matched records. ";
        refreshVerification();
        if(n<17||n>19)shared.cards.get(17).focus();
      }catch(error){if(loc===city.lat+","+city.lon)feedback.textContent=error.message;}
      finally{input.value="";}
    };
    return {
      dispose(){
        ++version;clearTimeout(timer);controller?.abort();
        const plot=q(".lab-plot");
        if(plot?.data)window.Plotly?.purge(plot);
        current=null;key="";updated=0;lastHourly=null;
        display.replaceChildren();conceal();
      },
      focus(){section.open=true;host.scrollIntoView({block:"start"});},
      refresh(){draw(true);},
      update(c,t,r,force){
        if(c.lat!==city?.lat||c.lon!==city?.lon){launches(c.lat+","+c.lon);q(".csv-feedback").textContent="";}
        city=c;time=t;record=r||{};
        draw(force||Boolean(updated&&Date.now()-updated>=900000));
      }
    };
  }
  return {mount};
})();
