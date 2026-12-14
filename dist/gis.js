/* Geographic measurements use the IUGG mean Earth radius and great-circle edges.
   D3's spherical polygon winding is the reverse of RFC 7946's exterior winding. */
const AtlasGIS=(()=>{
  const radius=6371.0088, tau=2*Math.PI, limit=3000;
  const collection=features=>({type:"FeatureCollection",features});
  const feature=(geometry,name)=>({type:"Feature",properties:{name},geometry});
  const unitNumber=(v,digits=2)=>v.toLocaleString("en",{maximumFractionDigits:digits});
  const metric=geometry=>geometry.type==="Point"?geometry.coordinates.map(v=>v.toFixed(4)).join(", ")+" (lon, lat)"
    :geometry.type==="Polygon"?unitNumber(d3.geoArea(geometry)*radius*radius)+" km²"
    :unitNumber(d3.geoLength(geometry)*radius)+" km";
  function polygon(rings){
    const normalized=rings.map((r,i)=>{
      const area=d3.geoArea({type:"Polygon",coordinates:[r]});
      return (i===0?area>tau:area<tau)?r.slice().reverse():r;
    });
    return {type:"Polygon",coordinates:normalized};
  }
  function parse(raw){
    let count=0;
    const features=[];
    function coord(p){
      if(!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90)throw Error("Coordinates must be WGS84 longitude and latitude.");
      if(++count>limit)throw Error("Use at most 3,000 vertices per import.");
      return [p[0],p[1]];
    }
    function add(g,name){
      if(!g||!Array.isArray(g.coordinates))throw Error("Geometry must contain coordinates.");
      if(g.type.startsWith("Multi")){
        const type=g.type.slice(5);
        if(!["Point","LineString","Polygon"].includes(type))throw Error("Unsupported geometry.");
        g.coordinates.forEach(c=>add({type,coordinates:c},name));
        return;
      }
      let geom;
      if(g.type==="Point")geom={type:g.type,coordinates:coord(g.coordinates)};
      else if(g.type==="LineString"&&g.coordinates.length>=2)geom={type:g.type,coordinates:g.coordinates.map(coord)};
      else if(g.type==="Polygon"&&g.coordinates.length){
        const rings=g.coordinates.map(r=>{
          if(!Array.isArray(r)||r.length<4)throw Error("A polygon ring needs at least four positions.");
          const ring=r.map(coord),end=ring.at(-1);
          if(ring[0][0]!==end[0]||ring[0][1]!==end[1])throw Error("Close the polygon rings before importing.");
          return ring;
        });
        geom=polygon(rings);
      }else throw Error("Use points, lines or closed polygons.");
      features.push(feature(geom,typeof name==="string"?name.slice(0,90):geom.type));
      if(features.length>80)throw Error("Use at most 80 geometries.");
    }
    if(raw?.type==="FeatureCollection"){
      if(!Array.isArray(raw.features)||raw.features.length>80)throw Error("Use at most 80 features.");
      for(const f of raw.features){if(f?.type!=="Feature")throw Error("Invalid feature.");add(f.geometry,f.properties?.name);}
    }else if(raw?.type==="Feature")add(raw.geometry,raw.properties?.name);
    else add(raw);
    if(!features.length)throw Error("No geometry found.");
    return features;
  }
  function disk(center,edge){
    const r=d3.geoDistance(center,edge)*180/Math.PI;
    if(r<=0||r>=90)throw Error("Choose a radius between zero and a quarter of Earth's circumference.");
    return d3.geoCircle().center(center).radius(r).precision(4)();
  }
  function rectangle(a,b){
    if(a[0]===b[0]||a[1]===b[1])throw Error("Choose two different corners.");
    return polygon([[a,[a[0],b[1]],b,[b[0],a[1]],a]]);
  }
  function transect(line,grid,read){
    const points=line.coordinates,lengths=[],total=d3.geoLength(line)*radius;
    if(!(total>0))return [];
    for(let i=1;i<points.length;i++)lengths.push(d3.geoDistance(points[i-1],points[i])*radius);
    let start=0,seg=0;
    return Array.from({length:65},(_,i)=>{
      const km=total*i/64;
      while(seg<lengths.length-1&&(km>start+lengths[seg]||!lengths[seg]))start+=lengths[seg++];
      const t=Math.max(0,Math.min(1,(km-start)/(lengths[seg]||1)));
      const [lon,lat]=d3.geoInterpolate(points[seg],points[seg+1])(t);
      return {km,lon,lat,value:read(grid,lat,lon)};
    });
  }
  function zonal(g,grid,read){
    const [[west,south],[east,north]]=d3.geoBounds(g);
    const lats=Array.from(grid.lat).filter(y=>y>=south&&y<=north);
    const lons=Array.from(grid.lon,x=>(x+540)%360-180).filter(x=>west<=east?x>=west&&x<=east:x>=west||x<=east);
    const stride=Math.max(1,Math.ceil(Math.sqrt(lats.length*lons.length/2000)));
    let sum=0,total=0,n=0,missing=0,min=Infinity,max=-Infinity;
    for(let j=0;j<lats.length;j+=stride)for(let i=0;i<lons.length;i+=stride){
      const y=lats[j],x=lons[i];
      if(!d3.geoContains(g,[x,y]))continue;
      const v=read(grid,y,x);
      if(!Number.isFinite(v)){missing++;continue;}
      const weight=Math.cos(y*Math.PI/180);
      sum+=v*weight;total+=weight;n++;min=Math.min(min,v);max=Math.max(max,v);
    }
    return {mean:total?sum/total:NaN,min,max,n,missing,stride};
  }
  const shapes=[],draft=[];
  let tool="select",changed=()=>{},refresh=()=>{};
  function visible(){
    const items=shapes.map(f=>f.geometry);
    if(draft.length>1)items.push({type:"LineString",coordinates:draft});
    for(const p of draft)items.push({type:"Point",coordinates:p});
    return items;
  }
  function mount(host,redraw,getGrid){
    if(!host)return;
    const element=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
    function button(text,action){
      const b=element("button",text);b.type="button";b.onclick=action;return b;
    }
    const toolBox=element("select",""),label=element("label","Map action ");
    const choices={select:"Select forecast",point:"Mark point",line:"Draw transect",polygon:"Draw polygon",rectangle:"Draw rectangle",circle:"Draw circle"};
    for(const [k,v] of Object.entries(choices))toolBox.add(new Option(v,k));
    label.append(toolBox);
    const help=element("p",""),result=element("p",""),message=element("span","");
    message.setAttribute("role","status");result.setAttribute("aria-live","polite");
    const objects=element("select",""),objectLabel=element("label","Research geometry ");
    objectLabel.append(objects);
    const file=element("input","");file.type="file";file.accept=".json,.geojson,application/geo+json,application/json";file.hidden=true;
    const plot=document.createElementNS("http://www.w3.org/2000/svg","svg");
    plot.setAttribute("viewBox","0 0 400 95");plot.setAttribute("role","img");plot.setAttribute("width","100%");plot.style.maxHeight="115px";
    let drawingSamples=null,gridFrame=null,lastObject=null,lastKey="";
    function download(blob,name){
      const u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
    }
    const save=button("Export GeoJSON",()=>{
      const json=collection(shapes.map(f=>f.geometry.type==="Polygon"?feature({type:"Polygon",coordinates:f.geometry.coordinates.map(r=>r.slice().reverse())},f.properties.name):f));
      download(new Blob([JSON.stringify(json)],{type:"application/geo+json"}),"somyra-research.geojson");
    });
    const csv=button("Export transect CSV",()=>{
      if(!drawingSamples)return;
      const grid=getGrid();
      const rows=[["distance_km","longitude","latitude",grid.key+" ("+grid.unit+")","valid_utc"].join(","),
        ...drawingSamples.map(v=>[v.km,v.lon,v.lat,Number.isFinite(v.value)?v.value:"",grid.frame.frame].join(","))];
      download(new Blob([rows.join("\n")],{type:"text/csv"}),"somyra-transect.csv");
    });
    refresh=()=>{
      const f=shapes[objects.selectedIndex],grid=getGrid(),frame=grid?.frame;
      if(lastObject===f&&gridFrame===frame&&lastKey===grid?.key)return;
      lastObject=f;gridFrame=frame;lastKey=grid?.key;drawingSamples=null;plot.replaceChildren();plot.style.display="none";csv.disabled=true;
      if(!f){result.textContent="";return;}
      const g=f.geometry;let text=f.properties.name+" · "+metric(g);
      const read=(data,lat,lon)=>grid.isValid(lat,lon)?data.reading(lat,lon):NaN;
      if(!frame){result.textContent=text+" · Load a native model grid for field measurements.";return;}
      const value=v=>unitNumber(v)+" "+grid.unit;
      if(g.type==="Point"){
        const v=read(frame,g.coordinates[1],g.coordinates[0]);
        text+=" · "+(Number.isFinite(v)?value(v):"No grid value");
      }else if(g.type==="Polygon"){
        const z=zonal(g,frame,read);
        text+=z.n?" · Area-weighted mean "+value(z.mean)+" · min "+value(z.min)+" · max "+value(z.max):" · No valid grid centres in this area";
        text+=" · "+z.n+" valid, "+z.missing+" missing · cosine-latitude weighting, every "+z.stride+" grid cell(s), centre-in-polygon.";
      }else{
        const samples=transect(g,frame,read),vals=samples.filter(s=>Number.isFinite(s.value)).map(s=>s.value);
        drawingSamples=samples;csv.disabled=!samples.length;
        if(vals.length){
          const lo=Math.min(...vals),hi=Math.max(...vals);let move=true,path="";
          samples.forEach((s,i)=>{
            if(!Number.isFinite(s.value)){move=true;return;}
            path+=(move?"M":"L")+(4+392*i/64).toFixed(2)+" "+(hi===lo?47:86-(s.value-lo)*78/(hi-lo)).toFixed(2);move=false;
          });
          const trace=document.createElementNS(plot.namespaceURI,"path");
          trace.setAttribute("d",path);trace.setAttribute("fill","none");trace.setAttribute("stroke","currentColor");trace.setAttribute("stroke-width","2");
          plot.append(trace);plot.style.display="block";plot.setAttribute("aria-label",grid.name+" along transect from "+value(lo)+" to "+value(hi));
          text+=" · "+value(lo)+" to "+value(hi)+" · "+vals.length+"/65 valid along-track samples from start to end";
        }else text+=" · No valid grid samples along this line";
      }
      result.textContent=text+" · "+grid.name+" · "+frame.frame.slice(0,16).replace("T"," ")+" UTC";
    };
    const finish=button("Finish drawing",()=>{
      try{complete();message.textContent="";}catch(e){message.textContent=e.message;}
    });
    const undo=button("Undo vertex",()=>{draft.pop();changed();});
    const remove=button("Remove geometry",()=>{shapes.splice(objects.selectedIndex,1);changed();});
    const imp=button("Import GeoJSON",()=>file.click());
    const updateControls=()=>{
      const index=objects.selectedIndex,oldLength=objects.length;
      objects.replaceChildren(...shapes.map((f,i)=>new Option((i+1)+". "+f.properties.name,String(i))));
      if(shapes.length)objects.selectedIndex=shapes.length>oldLength?shapes.length-1:Math.max(0,Math.min(index,shapes.length-1));
      objectLabel.hidden=!shapes.length;remove.disabled=save.disabled=!shapes.length;
      undo.disabled=!draft.length;finish.disabled=!(tool==="line"&&draft.length>=2||tool==="polygon"&&draft.length>=3);
      help.textContent=({select:"Click a map location for its forecast.",point:"Click the map to mark a point.",line:"Click path vertices, then finish the transect.",polygon:"Click the boundary vertices in order, then finish the polygon.",rectangle:"Select two opposite corners.",circle:"Select a centre, then a point on the circumference."})[tool]+(draft.length?" · "+draft.length+" vertices":"");
      refresh();redraw();
    };
    changed=updateControls;
    function complete(){
      if(!draft.length)return;
      const shape=tool==="line"?{type:"LineString",coordinates:draft.slice()}:polygon([[...draft,draft[0]]]);
      if(tool==="polygon"&&d3.geoArea(shape)<1e-14)throw Error("Choose a polygon with nonzero area.");
      shapes.push(feature(shape,choices[tool].replace("Draw ","")));draft.length=0;updateControls();
    }
    toolBox.onchange=()=>{tool=toolBox.value;draft.length=0;message.textContent="";updateControls();};
    objects.onchange=()=>{refresh();};
    file.onchange=async()=>{
      try{
        const f=file.files[0];if(!f)return;
        if(f.size>1024*1024)throw Error("Choose a GeoJSON file smaller than 1 MiB.");
        const imported=parse(JSON.parse(await f.text()));
        if(shapes.length+imported.length>80)throw Error("Keep at most 80 research geometries.");
        shapes.push(...imported);draft.length=0;tool=toolBox.value="select";
        updateControls();message.textContent="Imported "+imported.length+" geometries.";
      }catch(e){message.textContent=e instanceof SyntaxError?"Invalid JSON.":e.message;}
      finally{file.value="";}
    };
    host.replaceChildren(label,finish,undo,imp,save,file,help,objectLabel,remove,result,plot,csv,message);
    const panel=host.closest("details");
    if(panel)panel.addEventListener("toggle",()=>{if(!panel.open){tool=toolBox.value="select";draft.length=0;updateControls();}});
    changed();return refresh;
  }
  function capture(lat,lon){
    if(tool==="select")return false;
    const p=[lon,lat],status=document.querySelector("#gisTools [role=status]");
    if(shapes.length>=80||draft.length>=limit){if(status)status.textContent="Geometry limit reached.";return true;}
    try{
      if(tool==="point")shapes.push(feature({type:"Point",coordinates:p},"Point"));
      else if((tool==="circle"||tool==="rectangle")&&draft.length){
        const shape=tool==="circle"?disk(draft[0],p):rectangle(draft[0],p);
        shapes.push(feature(shape,tool==="circle"?"Circle":"Rectangle"));draft.length=0;
      }else draft.push(p);
      if(status)status.textContent="";
    }catch(e){if(status)status.textContent=e.message;}
    changed();return true;
  }
  function draw(path,context,ratio){
    if(!shapes.length&&!draft.length)return;
    context.save();context.strokeStyle="#5a194d";context.lineWidth=2*ratio;
    context.fillStyle="rgba(243,146,45,.32)";
    path.pointRadius(4*ratio);
    for(const g of visible()){
      context.beginPath();path(g);
      if(g.type!=="LineString")context.fill();context.stroke();
    }
    context.restore();
  }
  return {mount,capture,visible,draw,refresh:()=>refresh(),parse,metric,transect,zonal};
})();
