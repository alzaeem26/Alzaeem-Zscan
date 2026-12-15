export function startPdfTable({openPdf,pdfLines,renderPdfPage,loadOCREngine,ocrRoot,downloadBlob,encodeExcel}) {
function detectRuledGrid(c, contrast, cutoff=1350) {
  const f=Math.min(1,1200/Math.max(c.width,c.height));
  const p=document.createElement('canvas'); p.width=Math.round(c.width*f);p.height=Math.round(c.height*f);
  const ctx=p.getContext('2d',{willReadFrequently:true});ctx.drawImage(c,0,0,p.width,p.height);
  const {width:w,height:h}=p, d=ctx.getImageData(0,0,w,h).data;
  const dark=(x,y)=>{const i=4*(y*w+x);return (d[i]*3+d[i+1]*6+d[i+2])<cutoff;};
  const tone=(x,y)=>{const i=4*(y*w+x);return (d[i]*3+d[i+1]*6+d[i+2])*.1;};
  function linePixel(horizontal,a,b,minContrast){
    const x=horizontal?b:a,y=horizontal?a:b;
    if(!contrast)return dark(x,y);
    if(a<4||a>=(horizontal?h:w)-4)return false;
    const v=tone(x,y);
    return horizontal ? Math.min(Math.abs(tone(x,y-4)-v),Math.abs(tone(x,y+4)-v))>=minContrast : Math.min(Math.abs(tone(x-4,y)-v),Math.abs(tone(x+4,y)-v))>=minContrast;
  }
  function tracks(horizontal,minSpan=.30,minContrast=9){
    const n=horizontal?h:w, m=horizontal?w:h, out=[];
    for(let a=0;a<n;a++){
      let best=0,start=0,end=0,b0=-1,last=-1,hits=0;
      for(let b=0;b<m;b++){
        if(!linePixel(horizontal,a,b,minContrast))continue;
        if(b0<0 || b-last>(contrast?8:1)){b0=b;hits=0;}
        last=b;hits++;
        if(b-b0+1>best && hits>=(b-b0+1)*(contrast?.88:1)){best=b-b0+1;start=b0;end=b;}
      }
      if(best<m*minSpan)continue;
      const prev=out.at(-1);if(prev&&a-prev.last<=2){prev.last=a;if(best>prev.best)Object.assign(prev,{best,start,end});}
      else out.push({first:a,last:a,best,start,end});
    }
    return out.map(o=>({...o,pos:Math.round((o.first+o.last)/2)}));
  }
  const xs=tracks(false);
  if(xs.length<2||xs.length>13)return null;
  const single=xs.length===2,ys=tracks(true,single?.20:.30,single?6:9);
  if(ys.length<3||ys.length>(single?61:21)||(xs.length-1)*(ys.length-1)>60)return null;
  // Require a closed perimeter: the ruled segments must begin and end at the outer intersections.
  const limits=(tracks,other)=>tracks.every(t=>Math.abs(t.start-other[0].pos)<=8&&Math.abs(t.end-other.at(-1).pos)<=8);
  if(!limits(xs,ys)||!limits(ys,xs))return null;
  const ordered=arr=>arr.every((v,i)=>!i||v.pos-arr[i-1].pos>=15);
  if(!ordered(xs)||!ordered(ys))return null;
  // For a mostly regular one-column grid, an isolated doubled pitch may
  // mean a missing separator. Refuse rather than join two rows silently.
  if(single&&ys.length>=9){
    const gaps=ys.slice(1).map((t,i)=>t.pos-ys[i].pos),sorted=[...gaps].sort((a,b)=>a-b);
    const pitch=sorted[Math.floor(sorted.length/2)],near=(a,b)=>Math.abs(a-b)<=Math.max(2,b*.10);
    if(gaps.filter(g=>near(g,pitch)).length>=gaps.length*.76&&gaps.some(g=>near(g,pitch*2)||near(g,pitch*3)))return null;
  }
  function inner(a,b){return [Math.ceil((a.last+2)/f), Math.floor((b.first-2)/f)];}
  return ys.slice(0,-1).map((line,r)=>xs.slice(0,-1).map((col,k)=>{
    const [x,ex]=inner(col,xs[k+1]),[y,ey]=inner(line,ys[r+1]);return [x,y,ex-x,ey-y];
  }));
}

function scanRuledGrid(c){return detectRuledGrid(c,true)||detectRuledGrid(c,false);}
/* Guess the skew from page pixels. It is only a proposal: the full closed-grid
   checks still have to pass on the corrected image before OCR can start. */
function scanAngles(source) {
  const scale=Math.min(1,460/Math.max(source.width,source.height));
  const image=document.createElement('canvas');image.width=Math.max(1,Math.round(source.width*scale));image.height=Math.max(1,Math.round(source.height*scale));
  const ctx=image.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,image.width,image.height);
  const {width:w,height:h}=image,d=ctx.getImageData(0,0,w,h).data;
  const points=[];
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){const k=4*(y*w+x);if((d[k]*3+d[k+1]*6+d[k+2])<1700)points.push(x-w/2,y-h/2);}
  image.width=image.height=0;
  if(points.length<180)return [];
  const base=Math.max(w,h)+1, sw=new Int32Array(base*2),sh=new Int32Array(base*2),ranks=[];
  for(let degree=-6;degree<=6;degree++){
    const a=degree*Math.PI/180,sin=Math.sin(a),cos=Math.cos(a);sw.fill(0);sh.fill(0);
    for(let i=0;i<points.length;i+=2){const x=points[i],y=points[i+1];sw[base+Math.round(x*cos-y*sin)]++;sh[base+Math.round(x*sin+y*cos)]++;}
    // Long concentrated tracks in both directions matter more than text baselines.
    const score=(xs, limit)=>xs.reduce((sum,n)=>sum+Math.max(0,n-limit)**2,0);
    ranks.push([degree, score(sw,h*.08)/h**2+score(sh,w*.08)/w**2]);
  }
  ranks.sort((a,b)=>b[1]-a[1] || Math.abs(a[0])-Math.abs(b[0]));
  return ranks.filter(([degree,strength])=>degree && strength>0).slice(0,3).map(([degree])=>degree);
}
function alignScan(source,degree) {
  const out=document.createElement('canvas');const a=degree*Math.PI/180,cos=Math.abs(Math.cos(a)),sin=Math.abs(Math.sin(a));
  out.width=Math.ceil(source.width*cos+source.height*sin);out.height=Math.ceil(source.width*sin+source.height*cos);
  const x=out.getContext('2d',{alpha:false});x.fillStyle='#fff';x.fillRect(0,0,out.width,out.height);x.translate(out.width/2,out.height/2);x.rotate(a);x.drawImage(source,-source.width/2,-source.height/2);
  return out;
}
async function scanGrid(source,state,canDeskew) {
  const find = canvas => scanRuledGrid(canvas) || (canDeskew ? detectRuledGrid(canvas,false,1720) : null);
  let grid=find(source);
  if(grid)return {grid,canvas:source,degree:0};
  if(!canDeskew)return null;
  for(const degree of scanAngles(source)){
    await new Promise(resolve=>setTimeout(resolve,0));if(state.cancelled)return null;
    const candidate=alignScan(source,degree);
    grid=find(candidate);
    if(grid)return {grid,canvas:candidate,degree};
    candidate.width=candidate.height=0;
  }
  return null;
}
  /* PDF tables: only a verified closed grid, one per page. */
  const tableEl = id => document.getElementById(id);
  const tableSheet = tableEl('pdfTableSheet'), tableStatus = tableEl('pdfTableStatus');
  const tableResults = tableEl('pdfTableResults'), tableDownload = tableEl('pdfTableDownload');
  const approvalBar=tableEl('pdfTableApproval'),approveAll=tableEl('pdfTableApproveAll'),reviewHint=tableEl('pdfTableReviewHint');
  let tableRun, tableDrafts = [], tableSource;
  function tableGate() {
    const ready=!tableRun&&tableDrafts.length>0;
    const remaining=tableDrafts.reduce((n,d)=>n+d.remaining(),0);
    const complete=ready&&remaining===0&&tableDrafts.every(d=>d.review.checked);
    const message=!ready?'':complete?'تمت مراجعة كل الخلايا والصفحات.':remaining?`بعد التدقيق والتصحيح، وافق على الجميع. الخلايا المتبقية: ${remaining}`:'تم تدقيق الخلايا. أكّد الصفحات أو وافق على الجميع.';
    approvalBar.hidden=!ready;approveAll.disabled=!ready||complete;tableDownload.disabled=!complete;
    if(reviewHint.textContent!==message)reviewHint.textContent=message;
  }
  approveAll.onclick=()=>{
    if(approveAll.disabled||tableRun||!tableDrafts.length)return;
    tableDrafts.forEach(d=>d.approve());tableGate();tableDownload.focus();
  };
  function stopTable() {
    if (!tableRun) return;
    const state = tableRun; tableRun = null; state.cancelled = true;
    state.worker?.terminate().catch(()=>{}); state.task?.destroy().catch(()=>{});
    tableEl('pdfTableStart').disabled = false; tableGate();
  }
  async function prepareTableOCR(state, languages) {
    const engine = await loadOCREngine();
    if (state.cancelled) return;
    const worker = await engine.createWorker(languages,1,{workerPath:new URL('worker.min.js',ocrRoot).href,
      corePath:new URL('tesseract-core-lstm.wasm.js',ocrRoot).href,langPath:ocrRoot.href,workerBlobURL:false,cacheMethod:'none'});
    if (state.cancelled) { await worker.terminate(); return; }
    state.worker = worker;
    await worker.setParameters({tessedit_pageseg_mode:'6'});
  }
  function tableGlyphText(text) {
    // Some PDFs expose fully shaped Arabic glyphs in visual order. Reverse only
    // an all-Arabic token with a leading glyph explicitly tagged FINAL and no
    // trailing FINAL glyph, then normalize compatibility presentation glyphs.
    return text.replace(/[\p{Script=Arabic}]+/gu, word => {
      const chars=[...word], final=c=>/[\uFE82\uFE84\uFE86\uFE88\uFE8A\uFE8E\uFE90\uFE94\uFE96\uFE9A\uFE9E\uFEA2\uFEA6\uFEAA\uFEAC\uFEAE\uFEB0\uFEB2\uFEB6\uFEBA\uFEBE\uFEC2\uFEC6\uFECA\uFECE\uFED2\uFED6\uFEDA\uFEDE\uFEE2\uFEE6\uFEEA\uFEEE\uFEF0\uFEF2\uFEF6\uFEF8\uFEFA\uFEFC]/u.test(c);
      if(chars.length>1&&final(chars[0])&&!final(chars.at(-1))&&chars.every(c=>!/[\p{Number}\p{Mark}]/u.test(c))) chars.reverse();
      return chars.join('').normalize('NFKC');
    });
  }
  function textTableCells(items,grid,viewport) {
    const rows = grid.map(row=>row.map(()=>[]));
    const first = grid[0][0], last = grid.at(-1).at(-1);
    let count = 0, ambiguous = false;
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const [px,py] = viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
      const w = Math.abs(item.width*viewport.scale), h = Math.max(1,item.height*viewport.scale);
      const x=px+w/2,y=py-h*.36;
      if (x<first[0]-5||x>last[0]+last[2]+5||y<first[1]-5||y>last[1]+last[3]+5) continue;
      let hit;
      for (const [r,row] of grid.entries()) for (const [c,[cx,cy,cw,ch]] of row.entries()) {
        if(x>=cx && x<=cx+cw && y>=cy && y<=cy+ch) hit=[r,c,cx,cw];
      }
      if (!hit || px<hit[2]-4 || px+w>hit[2]+hit[3]+4 || !Number.isFinite(w) || Math.abs(item.transform[1])>1) { ambiguous=true; continue; }
      rows[hit[0]][hit[1]].push(item); count++;
    }
    if (ambiguous) throw new Error('بعض النص يمتد عبر حدود الخلايا. لم يُصدر جدول تخميني.');
    return count ? rows.map(row=>row.map(items=>pdfLines(items).map(tableGlyphText).join('\n'))) : null;
  }
  /* Aligned text: vertical separators come from persistent whitespace in the
     actual glyph coordinates. Never split on language, spaces, or digit count. */
  function alignedText(items,viewport,W,H,ruledRows) {
    const parts=[];
    for(const [seq,it] of items.entries()){
      if(!it.str?.trim())continue;
      const m=it.transform,[x,y]=viewport.convertToViewportPoint(m[4],m[5]);
      const w=Math.abs(it.width*viewport.scale),em=Math.abs(it.height*viewport.scale);
      if(![x,y,w,em].every(Number.isFinite)||em<2||Math.abs(m[1])>1||it.dir==='ttb'||x<-1||x+w>W+1||y<0||y>H)return null;
      parts.push({x,y,w,end:x+w,em,seq,dir:it.dir,s:it.str});
    }
    if(parts.length<12||parts.length>3800)return null;
    const mid=values=>{const a=[...values].sort((a,b)=>a-b);return a[Math.floor(a.length/2)];};
    const em=mid(parts.map(p=>p.em));
    const minGutter=Math.max(em*1.08,W*.012), bands=[];
    for(const p of [...parts].sort((a,b)=>a.x-b.x||a.end-b.end)){
      const last=bands.at(-1);
      if(last&&p.x-last.right<minGutter)last.right=Math.max(last.right,p.end);
      else bands.push({left:p.x,right:p.end});
    }
    if(bands.length<2||bands.length>8)return null;
    const xs=[Math.max(0,Math.floor(bands[0].left-em*.6)),...bands.slice(1).map((b,i)=>Math.round((bands[i].right+b.left)/2)),Math.min(W,Math.ceil(bands.at(-1).right+em*.6))];
    for(const p of parts){p.c=bands.findIndex(b=>p.x>=b.left-.01&&p.end<=b.right+.01);if(p.c<0)return null;}
    let ys, rowParts;
    if(ruledRows){
      const first=ruledRows[0][0], last=ruledRows.at(-1)[0];
      // Reuse the observed row rules, but not the single detected outer column.
      const proposed=[Math.max(0,first[1]-2),...ruledRows.slice(1).map((r,i)=>Math.round((ruledRows[i][0][1]+ruledRows[i][0][3]+r[0][1])/2)),Math.min(H,last[1]+last[3]+2)];
      if(parts.every(p=>p.x>=first[0]-6&&p.end<=first[0]+first[2]+6&&p.y>=proposed[0]&&p.y<proposed.at(-1))){
        ys=proposed;
        const rows=ys.slice(1).map((bottom,i)=>parts.filter(p=>p.w>=1&&p.y>=ys[i]&&p.y<bottom));
        // Positioned zero-advance glyphs can be drawn just over a row rule.
        // Attach to the nearest real baseline in the same column, not the rule.
        let attached=true;
        for(const p of parts.filter(p=>p.w<1)){
          const near=rows.map((r,i)=>[i,Math.min(...r.filter(q=>q.w>=1&&q.c===p.c).map(q=>Math.abs(q.y-p.y)))]).sort((a,b)=>a[1]-b[1]);
          if(!near.length||near[0][1]>em*.48||(near[1]&&near[1][1]-near[0][1]<em*.11)){attached=false;break;}
          rows[near[0][0]].push(p);
        }
        if(attached)rowParts=rows;
      }
    }
    if(!rowParts){
      // Main baselines have several populated columns. A short nearby line in
      // a single occupied column may continue the previous row. Otherwise stop.
      const lines=[];
      for(const p of [...parts].filter(p=>p.w>=1).sort((a,b)=>a.y-b.y)){
        const line=lines.at(-1);
        if(line&&p.y-line.y<=Math.max(2,em*.21))line.parts.push(p);
        else lines.push({y:p.y,parts:[p]});
      }
      for(const p of parts.filter(p=>p.w<1)){
        const line=lines.filter(l=>l.parts.some(q=>q.c===p.c)&&Math.abs(l.y-p.y)<=em*.48).sort((a,b)=>Math.abs(a.y-p.y)-Math.abs(b.y-p.y))[0];
        if(!line)return null;
        line.parts.push(p);
      }
      const columns=line=>new Set(line.parts.map(p=>p.c));
      const anchors=lines.filter(line=>columns(line).size>=Math.max(2,Math.ceil(bands.length*.65)));
      if(anchors.length<4)return null;
      const rowGroups=anchors.map(line=>({start:line.y,last:line.y,parts:[...line.parts],cols:columns(line),wrap:false}));
      for(const line of lines){
        if(anchors.includes(line))continue;
        const i=anchors.findLastIndex(a=>a.y<line.y),row=rowGroups[i], next=anchors[i+1];
        const c=columns(line);
        if(!row||line.y-row.last>em*1.35||c.size!==1||![...c].every(k=>row.cols.has(k))||row.wrap||(next&&next.y-line.y<em*.62))return null;
        row.wrap=true;row.parts.push(...line.parts);row.last=line.y;
      }
      ys=[Math.max(0,Math.floor(rowGroups[0].start-em)),...rowGroups.slice(1).map((row,i)=>Math.round(row.start-em*.76)),Math.min(H,Math.ceil(rowGroups.at(-1).last+em*.35))];
      rowParts=rowGroups.map(row=>row.parts);
    }
    if(rowParts.length<4||rowParts.length>60||ys.some((y,i)=>i&&y-ys[i-1]<4))return null;
    const hitCounts=bands.map((_,c)=>rowParts.filter(r=>r.some(p=>p.c===c)).length);
    if(hitCounts.some(n=>n<Math.ceil(rowParts.length*.65))||rowParts.some(r=>new Set(r.map(p=>p.c)).size<2))return null;
    // If most rows show another wide gutter inside a proposed band, a
    // minority of crossing runs may have joined two columns in projection.
    // Don't silently merge those columns or guess how to split their runs.
    for(const [c,band] of bands.entries()){
      const width=Math.ceil(band.right-band.left),votes=new Uint16Array(width+1);
      for(const row of rowParts){
        let end=null;
        for(const p of row.filter(p=>p.c===c&&p.w>=1).sort((a,b)=>a.x-b.x)){
          if(end!==null&&p.x-end>=minGutter){
            const lo=Math.max(0,Math.ceil(end-band.left+minGutter*.25)),hi=Math.min(width,Math.floor(p.x-band.left-minGutter*.25));
            for(let x=lo;x<=hi;x++)votes[x]++;
          }
          end=end===null?p.end:Math.max(end,p.end);
        }
      }
      if(votes.some(n=>n>=Math.max(4,Math.ceil(rowParts.length*.65))))return null;
    }
    const grid=rowParts.map((_,r)=>bands.map((_,c)=>[xs[c],ys[r],xs[c+1]-xs[c],ys[r+1]-ys[r]]));
    const values=rowParts.map(r=>bands.map((_,c)=>formatAlignedCell(r.filter(p=>p.c===c),em)));
    return {grid,cells:values.map(r=>r.map(v=>v.text)),uncertain:values.map(r=>r.map(v=>v.flag)),columns:xs.slice(1,-1).map(x=>x/W)};
  }
  function formatAlignedCell(parts,em){
    const lines=[];
    for(const p of [...parts].filter(p=>p.w>=1).sort((a,b)=>a.y-b.y)){
      const line=lines.at(-1);
      if(line&&p.y-line.y<=Math.max(2,em*.22))line.runs.push(p);
      else lines.push({y:p.y,runs:[p]});
    }
    for(const p of parts.filter(p=>p.w<1)){
      if(!lines.length)lines.push({y:p.y,runs:[p]});
      else [...lines].sort((a,b)=>Math.abs(a.y-p.y)-Math.abs(b.y-p.y))[0].runs.push(p);
    }
    const text=lines.map(({runs})=>{
      const rtl=runs.some(p=>p.dir==='rtl'&&/\p{Script=Arabic}/u.test(p.s));
      const ordered=[...runs].sort((a,b)=>{
        if(!rtl)return a.x-b.x||a.seq-b.seq;
        const d=b.end-a.end;
        return Math.abs(d)<em*.07&&(a.w<1)!==(b.w<1)?(a.w<1?-1:1):d||a.seq-b.seq;
      });
      let text='',prev;
      for(const p of ordered){
        const gap=prev?(rtl?prev.x-p.end:p.x-prev.end):0;
        if(prev&&gap>em*.13)text+=' ';
        text+=tableGlyphText(p.s.trim());prev=p;
      }
      // A misplaced hamza-bearing alef between the article's alef and lam
      // can be produced by bidi normalization of joined lam-alef PDF glyphs.
      return text.replace(/ا([أإآ])ل/gu,'ال$1');
    }).join('\n');
    return {text,flag:parts.length>1||lines.length>1||/[\uFFFD]/u.test(text)};
  }
  function tableCellHasInk(context,x,y,w,h) {
    const pixels=context.getImageData(x,y,w,h).data;let ink=0;
    for(let i=0;i<pixels.length;i+=4) if(pixels[i]+pixels[i+1]+pixels[i+2]<465) ink++;
    return ink>Math.max(8,w*h*.001);
  }
  function normalizeScanTile(ctx,w,h) {
    // Colored headers can have light text. Sample the inside edges rather than
    // the writing, and change the OCR copy only, never the review image.
    const image=ctx.getImageData(10,10,w,h),d=image.data, samples=[];
    const lum=i=>Math.round((d[i]*3+d[i+1]*6+d[i+2])*.1);
    for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2){
      if(x<w*.10||x>w*.90||y<h*.10||y>h*.90)samples.push(lum((y*w+x)*4));
    }
    if(!samples.length)return;
    samples.sort((a,b)=>a-b);
    const background=samples[Math.floor(samples.length*.5)];
    if(background>=184||samples[Math.floor(samples.length*.8)]-samples[Math.floor(samples.length*.2)]>32)return;
    for(let i=0;i<d.length;i+=4){const contrast=Math.max(0,Math.abs(lum(i)-background)-14);d[i]=d[i+1]=d[i+2]=255-Math.min(255,contrast*4);}
    ctx.putImageData(image,10,10);
  }
  async function readScanCells(state,canvas,grid,pageNumber) {
    const cells=[], uncertain=[];
    for(const [r,row] of grid.entries()){
      const values=[], flags=[];
      for(const [c,[x,y,w,h]] of row.entries()){
        if(state.cancelled) return;
        tableStatus.textContent=`قراءة الصفحة ${pageNumber}، خلية ${r+1} / ${c+1}…`;
        const tile=document.createElement('canvas'); tile.width=w+20; tile.height=h+20;
        const tc=tile.getContext('2d',{willReadFrequently:true});tc.fillStyle='#fff';tc.fillRect(0,0,tile.width,tile.height);tc.drawImage(canvas,x,y,w,h,10,10,w,h);
        try {
          normalizeScanTile(tc,w,h);
          const res=tableCellHasInk(tc,10,10,w,h)?(await state.worker.recognize(tile)).data:null;
          const value=res?.text.trim()||'';values.push(value);flags.push(!!res&&(!value||res.confidence<75));
        } finally {tile.width=tile.height=0;}
      }
      cells.push(values);uncertain.push(flags);
    }
    return {cells,uncertain};
  }
  function reviewTable(page,cells,uncertain,isRtl,jpeg,grid,degree=0,kind='ocr') {
    if(isRtl){cells.forEach(row=>row.reverse());uncertain?.forEach(row=>row.reverse());grid=grid.map(row=>[...row].reverse());}
    const panel=document.createElement('section');panel.className='pdf-table-result';
    const title=document.createElement('h3');title.textContent=`صفحة ${page}: ${cells.length} صف × ${cells[0].length} عمود${kind==='aligned'?' · محاذاة النص':''}`;
    const preview=document.createElement('details'), summary=document.createElement('summary');summary.textContent=degree ? 'عرض الصفحة بعد تصحيح الميل للمراجعة' : 'عرض الصفحة الأصلية للمراجعة';
    const photo=document.createElement('img');photo.alt='معاينة الصفحة '+page;photo.style.maxWidth='100%';
    preview.append(summary,photo);let url;
    const tile=document.createElement('canvas');tile.hidden=true;tile.style.maxWidth='100%';const tileLabel=document.createElement('p');tileLabel.className='sheet-note';
    preview.addEventListener('toggle',()=>{if(preview.open&&!url){url=URL.createObjectURL(new Blob([jpeg],{type:'image/jpeg'}));photo.src=url;}});
    const review=document.createElement('input');review.type='checkbox';
    const approvedValues=new Map(),marks=[],editors=[];
    const cellCount=cells.length*cells[0].length;
    const remaining=()=>cellCount-approvedValues.size;
    const syncPage=()=>{review.disabled=remaining()>0&&(!!uncertain||review.checked);};
    const markAll=()=>{marks.forEach(({mark,cellId,input})=>{mark.checked=true;approvedValues.set(cellId,input.value);});};
    const reconcile=()=>{
      for(const {mark,cellId,input} of marks){
        if(approvedValues.has(cellId)&&(!mark.checked||approvedValues.get(cellId)!==input.value)){
          approvedValues.delete(cellId);mark.checked=false;
        }
      }
      syncPage();
    };
    const approve=()=>{markAll();review.checked=true;syncPage();};
    review.onchange=()=>{if(review.checked&&!uncertain)markAll();syncPage();tableGate();};
    syncPage();
    const wrap=document.createElement('div');wrap.className='pdf-table-scroll';
    const table=document.createElement('table');table.dir=isRtl?'rtl':'ltr';
    for(const [r,row] of cells.entries()){
      const tr=table.insertRow(),rowEditors=[];editors.push(rowEditors);
      for(const [c,value] of row.entries()){
        const td=tr.insertCell(),input=document.createElement('textarea');input.value=value;input.dir='auto';input.rows=2;
        input.setAttribute('aria-label',`صف ${r+1}، عمود ${c+1}`);
        if(uncertain?.[r][c]) {input.dataset.uncertain='true';input.title='تحتاج هذه الخلية إلى تدقيق';}
        td.append(input);rowEditors.push(input);
        const cellView=document.createElement('button');cellView.className='btn btn-ghost';cellView.textContent='عرض الخلية';
        cellView.onclick=async()=>{
          const [x,y,w,h]=grid[r][c],bmp=await createImageBitmap(new Blob([jpeg],{type:'image/jpeg'}),x,y,w,h);
          if(!panel.isConnected){bmp.close();return;}
          tile.width=w;tile.height=h;tile.getContext('2d').drawImage(bmp,0,0);bmp.close();tile.hidden=false;
          tileLabel.textContent=`صورة الخلية: صف ${r+1}، عمود ${c+1}`;tileLabel.scrollIntoView({block:'nearest'});
        };td.append(cellView);
        {
          const mark=document.createElement('input');mark.type='checkbox';
          mark.setAttribute('aria-label',`راجعت صف ${r+1}، عمود ${c+1}`);
          const cellId=`${r}:${c}`; const label=document.createElement('label');label.append(mark,' تم التدقيق');td.append(label);
          marks.push({mark,cellId,input});
          mark.onchange=()=>{if(mark.checked)approvedValues.set(cellId,input.value);else approvedValues.delete(cellId);syncPage();tableGate();};
          const onEdit=()=>{if(mark.checked&&approvedValues.get(cellId)!==input.value){mark.checked=false;mark.onchange();}};
          input.addEventListener('input',onEdit);input.addEventListener('change',onEdit);
        }
      }
    }
    const note=document.createElement('p');note.className='sheet-note';note.textContent=kind==='aligned'?'الأعمدة مستنتجة من محاذاة النص، وليست حدوداً مؤكدة. قارن كل خلية بالصورة، خصوصاً الأسماء العربية والأرقام، ثم علّمها «تم التدقيق».':uncertain?'مسودة OCR، ليست جدولاً مؤكداً. قارن كل خلية بالأصل ثم علّمها «تم التدقيق»؛ حتى الخلايا غير البرتقالية قد تحتوي أخطاء.':'الجدول مستخرج من النص المضمن. قارن النص بالصورة قبل التنزيل، خصوصاً ترتيب الكلمات العربية والأرقام والخلايا الفارغة.';
    const name=`صفحة ${page}`;
    const tabHint=document.createElement('p');tabHint.className='sheet-note';tabHint.textContent=`اسم الورقة في Excel: ${name}`;
    const label=document.createElement('label');label.append(review,' راجعت هذا الجدول');wrap.append(table);panel.append(title,tabHint,preview,note,wrap,tileLabel,tile,label);tableResults.append(panel);
    // Export from the actual review fields in logical row/column order, not
    // an analysis matrix or a copy that depends on input events firing.
    const readWorkbookSheet=()=>({cells:editors.map(row=>row.map(input=>input.value)),rtl:isRtl,name});
    tableDrafts.push({review,remaining,approve,reconcile,readWorkbookSheet,clean:()=>{if(url)URL.revokeObjectURL(url);}});
  }
  function resetTable() { tableDrafts.forEach(d=>d.clean());tableDrafts=[];tableResults.replaceChildren();tableGate(); }
  tableEl('btnPdfTable').onclick=()=>tableSheet.classList.add('open');
  tableEl('btnPdfTableClose').onclick=()=>{stopTable();resetTable();tableSource=null;tableEl('pdfTableStart').disabled=true;tableStatus.textContent='';tableSheet.classList.remove('open');};
  tableEl('pdfTablePick').onclick=()=>tableEl('pdfTableFile').click();
  tableEl('pdfTableFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;stopTable();resetTable();tableSource=f;tableEl('pdfTableStart').disabled=false;tableStatus.textContent='الملف جاهز للتحليل.';};
  tableEl('pdfTableStop').onclick=()=>{stopTable();resetTable();tableStatus.textContent='تم إيقاف التحويل.';};
  for(const id of ['pdfTableMode','pdfTableDir','pdfTableLang']) tableEl(id).onchange=()=>{stopTable();resetTable();if(tableSource)tableStatus.textContent='تغيّرت الخيارات. اضغط تحليل من جديد.';};
  tableEl('pdfTableStart').onclick=async()=>{
    if (!tableSource || tableRun) return;
    resetTable(); const state=tableRun={cancelled:false};tableEl('pdfTableStart').disabled=true;tableGate();
    const timer=setTimeout(()=>{if(tableRun===state){stopTable();resetTable();tableStatus.textContent='استغرق التحويل وقتاً طويلاً. جرّب صفحات أقل.';}},180000);
    const mode=tableEl('pdfTableMode').value,useScan=mode==='scan',forceAligned=mode==='aligned';
    const rtl=tableEl('pdfTableDir').value==='rtl', lang=tableEl('pdfTableLang').value;
    tableStatus.textContent='جارٍ تحليل PDF…';
    try {
      const pdf=await openPdf(tableSource,state);if(state.cancelled)return;
      if(pdf.numPages>12)throw new Error('قسّم الملف إلى 12 صفحة أو أقل.');
      const failures=[];let processed=0, method, columnLayout;
      for(let n=1;n<=pdf.numPages;n++){
        if(state.cancelled)return;
        const page=await pdf.getPage(n);let canvas, aligned;
        try {
          tableStatus.textContent=`جارٍ التحقق من خطوط الصفحة ${n}…`;
          const im=await renderPdfPage(page);if(state.cancelled)return;
          const tr=page.getViewport({scale:1}), viewport=page.getViewport({scale:Math.min(2,1800/Math.max(tr.width,tr.height))});
          if(page.rotate!==0) throw new Error('اتجاه الصفحة المدور غير مدعوم.');
          const bmp=await createImageBitmap(new Blob([im.jpeg],{type:'image/jpeg'}));
          canvas=document.createElement('canvas');canvas.width=im.width;canvas.height=im.height;canvas.getContext('2d').drawImage(bmp,0,0);bmp.close();
          const found=await scanGrid(canvas,state,useScan);if(state.cancelled)return;
          if(!useScan&&(forceAligned||!found||found.grid[0].length===1)){
            const ruled=found?.grid[0].length===1?found.grid:null;
            const glyphs=(await page.getTextContent()).items;
            const guessed=alignedText(glyphs,viewport,canvas.width,canvas.height,ruled);
            if(state.cancelled)return;
            if(guessed){
              if(method&&method!=='aligned')throw new Error('اختلف نوع الجدول بين الصفحات. قسّم الملف ثم أعد التحليل.');
              if(columnLayout&&(columnLayout.length!==guessed.columns.length||columnLayout.some((x,i)=>Math.abs(x-guessed.columns[i])>.075)))throw new Error('اختلف موضع الأعمدة بين الصفحات. قسّم الملف ثم راجع كل صفحة وحدها.');
              method='aligned';columnLayout ||= guessed.columns;
              processed+=guessed.grid.length*guessed.grid[0].length;
              if(processed>480)throw new Error('أكثر من 480 خلية في وضع محاذاة النص. قسّم الملف.');
              reviewTable(n,guessed.cells,guessed.uncertain,rtl,im.jpeg,guessed.grid,0,'aligned');
              continue;
            }
            if(forceAligned||method==='aligned')throw new Error('لم أتمكن من فصل الصفوف والأعمدة من النص بثقة. جرّب صفحة أو جدولاً أوضح، من دون عناوين أو نص خارج الجدول.');
          }
          if(!found)throw new Error(useScan ? 'لم أجد حدود جدول واحد مغلق وواضح في الصورة. جرّب صورة مستقيمة من أعلى تظهر فيها كل الخطوط والزوايا. المخططات والجداول بلا حدود أو بخلايا مدمجة غير مدعومة.' : 'لم أجد شبكة جدول واحدة مغلقة. إذا كان الجدول صورة وحدوده واضحة، اختر «ممسوح ضوئياً» ثم أعد التحليل. المخططات والجداول بلا حدود غير مدعومة.');
          if(method==='aligned')throw new Error('اختلف نوع الجدول بين الصفحات. قسّم الملف ثم أعد التحليل.');
          method='ruled';const grid=found.grid;aligned=found.canvas;
          processed += grid.length*grid[0].length;if(processed>240)throw new Error('أكثر من 240 خلية. قسّم الملف.');
          const vals=useScan?null:textTableCells((await page.getTextContent()).items,grid,viewport);
          if(state.cancelled)return;
          if(vals) {
            const context=canvas.getContext('2d');
            const missing=grid.some((row,r)=>row.some(([x,y,w,h],c)=>!vals[r][c].trim()&&tableCellHasInk(context,x,y,w,h)));
            if(missing) throw new Error('توجد خلايا فيها محتوى مرئي دون نص مضمّن. اختر مسح ضوئي (OCR) وراجعها.');
            reviewTable(n,vals,null,rtl,im.jpeg,grid);
          }
          else if(useScan){
            if(!state.worker)await prepareTableOCR(state,lang==='mixed'?['ara','eng']:[lang]);
            if(state.cancelled)return;
            const scanned=await readScanCells(state,aligned,grid,n);if(state.cancelled)return;
            if(!scanned.cells.some(row=>row.some(Boolean)))throw new Error('لم تُقرأ أي خلية؛ راجع دقة المسح.');
            let reviewImage=im.jpeg;
            if(found.degree){
              const blob=await new Promise(resolve=>aligned.toBlob(resolve,'image/jpeg',.93));
              if(!blob)throw new Error('تعذّر تجهيز صورة المعاينة بعد تصحيح الميل.');
              reviewImage=new Uint8Array(await blob.arrayBuffer());
              if(state.cancelled)return;
            }
            reviewTable(n,scanned.cells,scanned.uncertain,rtl,reviewImage,grid,found.degree);
          } else throw new Error('لا نص مضمّن داخل الجدول. جرّب وضع المسح عند توفر شبكة واضحة.');
        } catch(e) { if(state.cancelled)return;failures.push(`صفحة ${n}: ${e.message}`); break; }
        finally { if(aligned&&aligned!==canvas)aligned.width=aligned.height=0;if(canvas)canvas.width=canvas.height=0;page.cleanup(); }
      }
      if(state.cancelled)return;
      if(failures.length){resetTable();tableStatus.textContent='أُوقف التصدير لتجنّب تنزيل جدول ناقص. '+failures.join(' ');}
      else tableStatus.textContent=method==='aligned'?`تم تجهيز ${tableDrafts.length} مسودة من محاذاة النص. قارن كل خلية بالأصل قبل التنزيل.`:useScan ? `تم تجهيز ${tableDrafts.length} مسودة OCR. قارن كل خلية بالأصل قبل تنزيل Excel.` : `تم تجهيز ${tableDrafts.length} جدول. راجع كل صفحة ثم نزّل Excel.`;
    }catch(e){if(!state.cancelled){resetTable();tableStatus.textContent=e.name==='PasswordException'?'الملف محمي بكلمة مرور. استخدم نسخة غير محمية.':'تعذّر التحويل: '+e.message;}}
    finally{clearTimeout(timer);await state.worker?.terminate().catch(()=>{});await state.task?.destroy().catch(()=>{});if(tableRun===state){tableRun=null;tableEl('pdfTableStart').disabled=false;tableGate();}}
  };
  tableDownload.onclick=()=>{
    if(tableRun||!tableSource||!tableDrafts.length)return;
    tableDrafts.forEach(d=>d.reconcile());tableGate();
    if(tableDownload.disabled)return;
    const sheets=tableDrafts.map(d=>d.readWorkbookSheet());
    downloadBlob(encodeExcel(sheets,true),tableSource.name.replace(/\.pdf$/i,'')+'-R7.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  tableEl("btnPdfTable").click();
}
