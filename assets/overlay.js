/**
 * Claude Visual Edit — overlay script
 * Loaded via a plain <script src="http://127.0.0.1:PORT/overlay.js"> tag (or a
 * bookmarklet that appends the same tag). No extension, no eval, no CSP tricks —
 * this is the one and only overlay file, served directly by server.py.
 */
(function () {
  'use strict';

  const FLAG = '__cve_on';
  const NS   = '__cve_';

  if (window[FLAG]) return;

  // ── 1. Server origin ────────────────────────────────────────────────────
  // The script tag that loaded us is itself proof the server is alive —
  // no /health round trip needed. document.currentScript is only reliable
  // synchronously at parse time, so grab it immediately.
  const SERVER_ORIGIN = (function () {
    try {
      if (document.currentScript && document.currentScript.src) {
        return new URL(document.currentScript.src).origin;
      }
    } catch {}
    return 'http://127.0.0.1:48820'; // fallback for bookmarklet / dynamic append edge cases
  })();

  window[FLAG] = true;

  // ── 2. Stack detection ────────────────────────────────────────────────
  const STACK = (function () {
    const s = [];
    if (window.__NEXT_DATA__)                                    s.push('Next.js');
    else if (window.__nuxt__)                                    s.push('Nuxt');
    if (window.__REACT_DEVTOOLS_GLOBAL_HOOK__ ||
        document.querySelector('[data-reactroot]'))              s.push('React');
    if (window.__VUE__ || window.Vue)                           s.push('Vue');
    if (document.querySelector('[class*="svelte-"]'))           s.push('Svelte');
    const probe = document.body?.innerHTML?.slice(0, 4000) || '';
    if (/class="[^"]*\b(flex|grid|p-\d|m-\d|gap-\d|text-\w+-\d|bg-\w+-\d|rounded)\b/.test(probe))
      s.push('Tailwind');
    return s;
  })();

  // ── 3. React fiber helpers ──────────────────────────────────────────────
  function fiberOf(el) {
    const fk = Object.keys(el).find(
      k => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
    );
    return fk ? el[fk] : null;
  }
  function reactChain(el) {
    let f = fiberOf(el);
    if (!f) return [];
    const seen = new Set(), chain = [];
    let d = 0;
    while (f && d++ < 30) {
      const t = f.type;
      if (typeof t === 'function') {
        const n = t.displayName || t.name;
        if (n && n.length > 1 && /^[A-Z]/.test(n) && !seen.has(n)) {
          seen.add(n); chain.push(n);
          if (chain.length >= 6) break;
        }
      }
      f = f.return;
    }
    return chain;
  }
  // Priority 0 locator: React's _debugSource (dev builds only) points straight
  // at file:line. Walk fiber.return, then fiber._debugOwner, looking for it.
  function sourceHint(el) {
    let f = fiberOf(el);
    if (!f) return null;
    let d = 0;
    while (f && d++ < 30) {
      const src = f._debugSource;
      if (src && src.fileName) {
        return { file: src.fileName, line: src.lineNumber ?? null, column: src.columnNumber ?? null };
      }
      f = f.return || f._debugOwner;
    }
    return null; // React 19+ dropped _debugSource, or this is a production build
  }

  // ── 4. CSS Modules detection ───────────────────────────────────────────
  function cssModules(classList) {
    const re = /^([A-Z][a-zA-Z0-9]*)_([a-zA-Z][a-zA-Z0-9]*)__([a-zA-Z0-9_-]{3,})$/;
    return classList.map(c => {
      const m = c.match(re);
      return m ? { file: m[1] + '.module.css', selector: '.' + m[2] } : null;
    }).filter(Boolean);
  }

  // ── 5. Tailwind class grouping ─────────────────────────────────────────
  const TW = [
    ['layout',    /^(flex|grid|block|inline|hidden|overflow|aspect|container|columns|box|object)/],
    ['position',  /^(static|fixed|absolute|relative|sticky|inset|top-|right-|bottom-|left-|z-)/],
    ['size',      /^(w-|h-|min-|max-|size-)/],
    ['spacing',   /^(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|space)-/],
    ['flex/grid', /^(items-|justify-|content-|self-|place-|grow|shrink|basis|col-|row-|order-|flex-)/],
    ['typo',      /^(text-|font-|leading-|tracking-|truncate|break-|whitespace-|underline|italic|uppercase|lowercase|capitalize|line-clamp)/],
    ['color',     /^(bg-|text-[a-z]+-[0-9]|border-[a-z]+-[0-9]|fill-|stroke-|ring-|from-|via-|to-|decoration-)/],
    ['effect',    /^(shadow|rounded|opacity|blur|brightness|contrast|grayscale|invert|saturate|backdrop-|mix-blend)/],
    ['motion',    /^(transition|duration-|ease-|delay-|animate-|transform|scale|rotate|translate|skew|origin-)/],
    ['interact',  /^(cursor-|pointer-|select-|resize|scroll-|touch-|user-)/],
  ];
  function groupClasses(list) {
    const out = {}, rest = [];
    for (const cls of list) {
      const bare = cls.replace(/^-/, '').replace(/^(sm|md|lg|xl|2xl|dark|hover|focus|active|group-hover|peer-[a-z]+):/g, '');
      let hit = false;
      for (const [label, re] of TW) {
        if (re.test(bare)) { (out[label] = out[label] || []).push(cls); hit = true; break; }
      }
      if (!hit) rest.push(cls);
    }
    return { groups: out, rest };
  }

  // ── 6. DOM helpers ─────────────────────────────────────────────────────
  function cssPath(el) {
    if (!(el instanceof Element)) return '';
    const parts = []; let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 8) {
      let sel = cur.nodeName.toLowerCase();
      if (cur.id) { sel += '#' + cur.id; parts.unshift(sel); break; }
      const cls = Array.from(cur.classList || []).slice(0, 3);
      if (cls.length) sel += '.' + cls.join('.');
      const par = cur.parentElement;
      if (par) {
        const sibs = Array.from(par.children).filter(c => c.nodeName === cur.nodeName);
        if (sibs.length > 1) sel += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(sel); cur = par;
    }
    return parts.join(' > ');
  }
  function captureStyles(el) {
    const cs = getComputedStyle(el);
    return ['display','position','width','height','padding','margin','fontSize','fontWeight',
      'lineHeight','color','backgroundColor','borderRadius','boxShadow','flexDirection',
      'alignItems','justifyContent','gap'].reduce((a, k) => { a[k] = cs[k]; return a; }, {});
  }
  function esc(v) {
    return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function basename(p) {
    if (!p) return '';
    return String(p).split(/[\\/]/).pop();
  }

  // ── 7. Hover overlay ───────────────────────────────────────────────────
  const box = document.createElement('div');
  Object.assign(box.style, {
    position:'fixed', pointerEvents:'none', zIndex:'2147483646',
    border:'1.5px solid #00e5b0', background:'rgba(0,229,176,0.06)',
    borderRadius:'5px', display:'none', boxSizing:'border-box',
    transition:'left 60ms,top 60ms,width 60ms,height 60ms',
  });
  document.body.appendChild(box);
  function placeBox(el) {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display:'block', left:r.left+'px', top:r.top+'px', width:r.width+'px', height:r.height+'px' });
  }
  function hideBox() {
    box.style.display = 'none';
  }

  // ── 8. Panel ───────────────────────────────────────────────────────────
  const panel = document.createElement('aside');
  Object.assign(panel.style, {
    position:'fixed', top:'16px', left:(innerWidth-360-16)+'px',
    width:'360px', maxWidth:'calc(100vw - 32px)',
    height:'min(700px, calc(100vh - 32px))',
    display:'flex', flexDirection:'column',
    background:'#0f0f10', color:'#f5f5f7',
    border:'1px solid rgba(255,255,255,0.12)', borderRadius:'14px',
    fontFamily:'ui-sans-serif,system-ui,-apple-system,sans-serif',
    fontSize:'13px', lineHeight:'1.4', zIndex:'2147483647',
    boxShadow:'0 12px 32px rgba(0,0,0,0.45), 0 2px 8px rgba(0,0,0,0.30)',
    overflow:'hidden',
  });

  panel.innerHTML = `
<div id="${NS}hdr" style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,0.07);background:rgba(255,255,255,0.02);flex-shrink:0;cursor:move;">
  <div style="display:flex;align-items:center;gap:8px;">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#00e5b0" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M3 12h3m12 0h3M12 3v3m0 12v3"/></svg>
    <span style="font-weight:700;font-size:13px;letter-spacing:-0.01em;">Claude Visual Edit</span>
    <span id="${NS}stack" style="font-size:10px;color:#94a3b8;"></span>
  </div>
  <div style="display:flex;gap:4px;">
    <button id="${NS}collapse" title="收合" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:16px;line-height:1;padding:2px 7px;border-radius:6px;">›</button>
    <button id="${NS}close" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:18px;line-height:1;padding:2px 6px;border-radius:6px;">×</button>
  </div>
</div>
<div style="display:flex;gap:6px;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;">
  <button id="${NS}browse" style="flex:1;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:7px 10px;cursor:pointer;font-size:11px;font-weight:700;letter-spacing:0.05em;background:rgba(0,229,176,0.12);color:#00e5b0;">瀏覽</button>
  <button id="${NS}inspect" style="flex:1;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:7px 10px;cursor:pointer;font-size:11px;font-weight:700;letter-spacing:0.05em;background:transparent;color:#94a3b8;">選取</button>
  <button id="${NS}adjust" style="flex:1;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:7px 10px;cursor:pointer;font-size:11px;font-weight:700;letter-spacing:0.05em;background:transparent;color:#94a3b8;">微調</button>
  <button id="${NS}help" title="說明" style="border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:7px 9px;cursor:pointer;font-size:11px;font-weight:700;background:transparent;color:#94a3b8;">?</button>
</div>
<div id="${NS}help_panel" style="display:none;padding:9px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;font-size:11px;line-height:1.9;color:#cbd5e1;">
  <div>點擊 → 鎖定 · 滾輪 → 往上層 · Alt → 暫時選取</div>
  <div>Ctrl+點擊 → 多選 · 右鍵 → 取消選取</div>
  <div style="color:#94a3b8;">Shift+Enter → 換行 · Enter → 送出</div>
</div>
<div style="padding:12px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;min-height:78px;">
  <div style="font-size:10px;letter-spacing:0.08em;color:#94a3b8;margin-bottom:8px;">目標元素</div>
  <div id="${NS}el" style="font-size:12px;color:#94a3b8;font-family:ui-monospace,monospace;">切到「選取」後點擊頁面元素。</div>
  <div id="${NS}src" style="margin-top:5px;font-size:11px;color:#38bdf8;font-family:ui-monospace,monospace;"></div>
  <div id="${NS}chain" style="margin-top:5px;font-size:11px;color:#00e5b0;"></div>
  <div id="${NS}mods" style="margin-top:3px;font-size:11px;color:#ff9f0a;"></div>
  <div id="${NS}hint" style="margin-top:5px;font-size:10px;color:#94a3b8;"></div>
</div>
<div id="${NS}cls_wrap" style="padding:10px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;display:none;">
  <div style="font-size:10px;letter-spacing:0.08em;color:#94a3b8;margin-bottom:8px;">樣式類別</div>
  <div id="${NS}cls" style="font-size:11px;line-height:1.9;font-family:ui-monospace,monospace;"></div>
</div>
<div id="${NS}adjust_wrap" style="padding:12px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;display:none;max-height:320px;overflow:auto;">
  <div style="font-size:10px;letter-spacing:0.08em;color:#94a3b8;margin-bottom:8px;">微調</div>
  <div id="${NS}adjust_body" style="font-size:11px;"></div>
  <div id="${NS}adj_diff" style="font-size:11px;color:#64748b;margin-top:8px;line-height:1.8;"></div>
  <div style="display:flex;gap:8px;margin-top:10px;">
    <button id="${NS}adj_confirm" style="flex:1;border:0;border-radius:10px;padding:8px 10px;background:#00e5b0;color:#042f2e;font-weight:700;cursor:pointer;font-size:11px;">確認送出</button>
    <button id="${NS}adj_cancel" style="border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:8px 12px;background:transparent;color:#cbd5e1;cursor:pointer;font-size:11px;white-space:nowrap;">取消還原</button>
  </div>
</div>
<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 14px;border-bottom:1px solid rgba(255,255,255,0.07);flex-shrink:0;">
  <span style="font-size:11px;color:#94a3b8;">佇列 <span id="${NS}qn">0</span></span>
  <button id="${NS}qclr" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:11px;padding:2px 6px;">清空</button>
</div>
<div id="${NS}log" style="flex:1;overflow:auto;padding:12px 14px;background:rgba(255,255,255,0.01);"></div>
<div style="padding:12px 14px;border-top:1px solid rgba(255,255,255,0.07);flex-shrink:0;background:#0a0a0b;">
  <textarea id="${NS}prompt" placeholder="描述你要的修改——例如：按鈕改小一點、換成次要樣式" style="width:100%;height:76px;resize:vertical;border:1px solid rgba(255,255,255,0.12);border-radius:10px;background:rgba(255,255,255,0.04);color:#f5f5f7;padding:10px 12px;box-sizing:border-box;font-size:12px;line-height:1.5;font-family:inherit;outline:none;"></textarea>
  <div style="display:flex;gap:8px;margin-top:9px;">
    <button id="${NS}send" style="flex:1;border:0;border-radius:10px;padding:10px 12px;background:#00e5b0;color:#042f2e;font-weight:700;cursor:pointer;font-size:12px;letter-spacing:-0.01em;">送給 Claude</button>
    <button id="${NS}qadd" style="border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:10px 14px;background:transparent;color:#cbd5e1;cursor:pointer;font-size:12px;white-space:nowrap;">＋佇列</button>
  </div>
  <div id="${NS}status" style="font-size:11px;color:#94a3b8;margin-top:8px;min-height:16px;"></div>
</div>`;

  document.body.appendChild(panel);

  // ── 9. Refs ────────────────────────────────────────────────────────────
  const $ = id => panel.querySelector('#' + NS + id);
  const elEl=$('el'), srcEl=$('src'), chainEl=$('chain'), modsEl=$('mods'), hintEl=$('hint');
  const clsWrap=$('cls_wrap'), clsEl=$('cls');
  const qnEl=$('qn'), logEl=$('log'), promptEl=$('prompt'), statusEl=$('status');
  const browseBtn=$('browse'), inspectBtn=$('inspect'), adjustBtn=$('adjust');
  const adjustWrap=$('adjust_wrap'), adjustBody=$('adjust_body');

  $('stack').textContent = STACK.join(' · ');

  // ── Drag ──────────────────────────────────────────────────────────────
  let dragging=false, dragX=0, dragY=0;
  $('hdr').addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    dragging=true;
    dragX=e.clientX-panel.getBoundingClientRect().left;
    dragY=e.clientY-panel.getBoundingClientRect().top;
    e.preventDefault();
  });
  function onDragMove(e){if(dragging){panel.style.left=(e.clientX-dragX)+'px';panel.style.top=(e.clientY-dragY)+'px';}}
  function onDragUp(){dragging=false;}
  window.addEventListener('mousemove',onDragMove,true);
  window.addEventListener('mouseup',onDragUp,true);

  // ── 10. State ──────────────────────────────────────────────────────────
  let mode='browse', hovered=null, selected=null, selectedElements=[], depth=0, queue=[], altOn=false, pollT=null, collapsed=false;
  let followUpTo=null; // selection id this next send should be tagged as a follow-up to

  const SEL_COLORS=['#00e5b0','#ff9f0a','#38bdf8','#f472b6'];
  const selBoxes=[];
  function getSelBox(i){while(selBoxes.length<=i){const b=document.createElement('div');Object.assign(b.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483645',borderRadius:'5px',display:'none',boxSizing:'border-box'});document.body.appendChild(b);selBoxes.push(b);}return selBoxes[i];}
  function renderSelBoxes(){selBoxes.forEach(b=>b.style.display='none');selectedElements.forEach((el,i)=>{const r=el.getBoundingClientRect(),c=SEL_COLORS[i%SEL_COLORS.length],b=getSelBox(i);Object.assign(b.style,{display:'block',border:`2px solid ${c}`,background:`${c}1a`,left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});});}
  function clearSelection(statusMessage='已取消選取。', statusColor='#94a3b8'){
    hovered=null;
    selected=null;
    selectedElements=[];
    depth=0;
    hideBox();
    selBoxes.forEach(b=>b.style.display='none');
    renderTarget(null);
    setStatus(statusMessage, statusColor);
  }

  function setStatus(msg, col) { statusEl.textContent=msg; statusEl.style.color=col||'#94a3b8'; }

  function renderTarget(el) {
    if (!el) {
      elEl.textContent='切到「選取」後點擊頁面元素。'; elEl.style.color='#94a3b8';
      srcEl.textContent=''; chainEl.textContent=''; modsEl.textContent=''; hintEl.textContent='';
      clsWrap.style.display='none'; return;
    }
    const tag=el.tagName.toLowerCase(), id_=el.id?'#'+el.id:'';
    const cls0=Array.from(el.classList).slice(0,3).join('.');
    const txt=(el.innerText||'').trim().replace(/\s+/g,' ').slice(0,60);
    elEl.style.color='#f5f5f7';
    elEl.textContent=tag+id_+(cls0?'.'+cls0:'')+(txt?`  "${txt}"`:``);
    const src=sourceHint(el);
    srcEl.textContent=src?`⌖ ${basename(src.file)}${src.line?':'+src.line:''}`:'';
    const chain=reactChain(el);
    chainEl.textContent=chain.length?'⬡ '+chain.join(' ← '):'';
    const mods=cssModules(Array.from(el.classList));
    modsEl.textContent=mods.length?'⊞ '+mods.map(m=>m.file+' '+m.selector).join('  '):'';
    hintEl.textContent=depth>0?`↑ 已往上 ${depth} 層（滾輪可調整）`:'';
    const list=Array.from(el.classList);
    if (list.length) {
      clsWrap.style.display='block';
      const {groups,rest}=groupClasses(list);
      let html='';
      for (const [label,cls] of Object.entries(groups))
        html+=`<div style="margin-bottom:3px;"><span style="color:#94a3b8;font-size:10px;text-transform:uppercase;letter-spacing:0.06em;">${esc(label)} </span><span style="color:#d1d5db;">${esc(cls.join(' '))}</span></div>`;
      if (rest.length) html+=`<div style="color:#cbd5e1;">${esc(rest.join(' '))}</div>`;
      clsEl.innerHTML=html||'<span style="color:#94a3b8;">無樣式類別</span>';
    } else { clsWrap.style.display='none'; }
  }

  function setMode(m) {
    if (m==='adjust' && !selected) { setStatus('先在「選取」點一個元素，再進微調。','#ff453a'); return; }
    if (mode==='adjust' && m!=='adjust') revertAdjust();
    mode=m;
    const tab=(btn,on)=>{btn.style.background=on?'rgba(0,229,176,0.12)':'transparent';btn.style.color=on?'#00e5b0':'#94a3b8';};
    tab(browseBtn,m==='browse'); tab(inspectBtn,m==='inspect'); tab(adjustBtn,m==='adjust');
    adjustWrap.style.display=m==='adjust'?'block':'none';
    if (m==='browse') clearSelection('瀏覽模式。', '#94a3b8');
    if (m==='adjust') buildAdjust();
  }
  browseBtn.addEventListener('click',()=>setMode('browse'));
  inspectBtn.addEventListener('click',()=>setMode('inspect'));
  adjustBtn.addEventListener('click',()=>setMode('adjust'));
  $('collapse').addEventListener('click',()=>{
    collapsed=!collapsed;
    panel.style.transition='transform 180ms ease';
    panel.style.transform=collapsed?'translateX(calc(100% - 44px))':'translateX(0)';
    $('collapse').textContent=collapsed?'‹':'›';
  });
  $('help').addEventListener('click',()=>{
    const hp=$('help_panel'),open=hp.style.display!=='none';
    hp.style.display=open?'none':'block';
    $('help').style.color=open?'#94a3b8':'#00e5b0';
  });

  function atDepth(base,d){let el=base;for(let i=0;i<d&&el?.parentElement;i++)el=el.parentElement;return el;}
  function active(){return mode==='inspect'||altOn;}

  function onMove(e){
    if(!active())return;
    const el=document.elementFromPoint(e.clientX,e.clientY);
    if(!el||panel.contains(el)||el===box||el.hasAttribute('data-cve-handle'))return;
    hovered=el; const t=atDepth(el,depth); placeBox(t);
    if(!selected)renderTarget(t);
  }
  function onClick(e){
    if(!active()||panel.contains(e.target))return;
    e.preventDefault();e.stopPropagation();
    const el=document.elementFromPoint(e.clientX,e.clientY);
    if(!el||panel.contains(el)||el===box||el.hasAttribute('data-cve-handle'))return;
    const target=atDepth(el,depth);
    if((e.ctrlKey||e.metaKey)&&selectedElements.length>0){
      const dup=selectedElements.some(x=>cssPath(x)===cssPath(target)&&(x.innerText||'').slice(0,100)===(target.innerText||'').slice(0,100));
      if(!dup){selectedElements.push(target);renderSelBoxes();}
      setStatus(`已選 ${selectedElements.length} 個元素，Ctrl+點擊可再加。`,'#00e5b0');
    }else{
      selected=target;selectedElements=[target];depth=0;
      box.style.display='none';renderSelBoxes();renderTarget(target);
      setStatus('已鎖定元素。描述修改後按 Enter 送出。','#00e5b0');
    }
  }
  function onWheel(e){
    if(!active()||panel.contains(e.target))return;
    e.preventDefault();
    depth=e.deltaY>0?Math.min(depth+1,12):Math.max(depth-1,0);
    if(hovered){const t=atDepth(hovered,depth);placeBox(t);renderTarget(t);}
  }
  function onContextMenu(e){
    if(!active()||(!selectedElements.length&&!selected))return;
    e.preventDefault();
    clearSelection();
  }

  window.addEventListener('mousemove',onMove,true);
  window.addEventListener('click',onClick,true);
  window.addEventListener('wheel',onWheel,{passive:false,capture:true});
  window.addEventListener('contextmenu',onContextMenu,true);
  window.addEventListener('keydown',e=>{
    if(e.key==='Alt'&&!altOn&&mode==='browse'){altOn=true;setStatus('Alt 按住中——暫時選取');}
    if(e.key==='Escape'){
      if(altOn) altOn=false;
      clearSelection('已取消選取。', '#94a3b8');
      return;
    }
    if((e.metaKey||e.ctrlKey)&&e.key==='Enter')sendAll();
  },true);
  window.addEventListener('keyup',e=>{
    if(e.key==='Alt'){
      altOn=false;
      if(mode==='browse') hideBox();
      setStatus('');
    }
  },true);

  function clearSelectionForNavigation() {
    clearSelection('切換頁面，已重置選取。', '#94a3b8');
  }
  window.addEventListener('hashchange', clearSelectionForNavigation, true);
  window.addEventListener('popstate', clearSelectionForNavigation, true);
  window.addEventListener('pagehide', clearSelectionForNavigation, true);
  const historyWrap = (method) => {
    const original = history[method];
    if (typeof original !== 'function') return;
    history[method] = function(...args) {
      const result = original.apply(this, args);
      clearSelectionForNavigation();
      return result;
    };
  };
  historyWrap('pushState');
  historyWrap('replaceState');

  // ── ADJUST mode ────────────────────────────────────────────────────────
  // Live direct-manipulation of the locked element. before-values are captured
  // from getComputedStyle when the panel opens; only user-touched props ship.
  const PX_PROPS=[
    ['paddingTop','padding ↑'],['paddingRight','padding →'],['paddingBottom','padding ↓'],['paddingLeft','padding ←'],
    ['marginTop','margin ↑'],['marginRight','margin →'],['marginBottom','margin ↓'],['marginLeft','margin ←'],
    ['fontSize','font-size'],['borderRadius','radius'],['width','width'],['height','height'],
  ];
  const COLOR_PROPS=[['color','文字色'],['backgroundColor','背景色']];
  let adjust=null; // { el, before:{}, changed:Set, savedInline:{}, textBefore, textAfter }

  function pxNum(v){const n=parseFloat(v);return Number.isFinite(n)?Math.round(n):0;}
  function rgbToHex(v){
    const m=String(v).match(/rgba?\(([^)]+)\)/);
    if(!m)return'#000000';
    const p=m[1].split(',').map(s=>parseFloat(s));
    const h=n=>Math.max(0,Math.min(255,Math.round(n||0))).toString(16).padStart(2,'0');
    return '#'+h(p[0])+h(p[1])+h(p[2]);
  }
  function markChanged(prop){adjust.changed.add(prop);}

  // Box-model guides: devtools-style margin (orange) / padding (green) overlays
  // drawn on the page while a prop is being adjusted, so the user sees exactly
  // which area is changing. A floating badge names the prop + live value.
  // Auto-hides shortly after the last tweak so the page isn't tinted forever.
  const guideStrips=[]; let guideOutline=null, guideBadge=null, guideProp=null, guideTimer=null;
  function getGuideStrip(i){
    while(guideStrips.length<=i){
      const g=document.createElement('div');
      Object.assign(g.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483644',display:'none',boxSizing:'border-box'});
      document.body.appendChild(g); guideStrips.push(g);
    }
    return guideStrips[i];
  }
  function ensureGuideExtras(){
    if(!guideOutline){
      guideOutline=document.createElement('div');
      Object.assign(guideOutline.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483644',display:'none',boxSizing:'border-box',border:'1.5px dashed #38bdf8',borderRadius:'4px'});
      document.body.appendChild(guideOutline);
    }
    if(!guideBadge){
      guideBadge=document.createElement('div');
      Object.assign(guideBadge.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483647',display:'none',
        background:'#0f0f10',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'6px',padding:'3px 8px',
        fontFamily:'ui-monospace,SFMono-Regular,Consolas,monospace',fontSize:'10px',lineHeight:'1.4',whiteSpace:'nowrap'});
      document.body.appendChild(guideBadge);
    }
  }
  function hideGuides(){
    guideProp=null;
    if(guideTimer){clearTimeout(guideTimer);guideTimer=null;}
    guideStrips.forEach(g=>g.style.display='none');
    if(guideOutline)guideOutline.style.display='none';
    if(guideBadge)guideBadge.style.display='none';
  }
  const ADJ_LABELS=()=>Object.fromEntries([...PX_PROPS,...COLOR_PROPS]);
  function drawGuides(prop){
    if(!adjust)return;
    ensureGuideExtras();
    guideProp=prop;
    const el=adjust.el, r=el.getBoundingClientRect(), cs=getComputedStyle(el);
    const n=k=>parseFloat(cs[k])||0;
    const isSpacing=/^(margin|padding)/.test(prop);
    guideStrips.forEach(g=>g.style.display='none');
    if(isSpacing){
      const strips=[
        ['marginTop',    r.left-n('marginLeft'), r.top-n('marginTop'), r.width+n('marginLeft')+n('marginRight'), n('marginTop'), 'm'],
        ['marginBottom', r.left-n('marginLeft'), r.bottom,             r.width+n('marginLeft')+n('marginRight'), n('marginBottom'), 'm'],
        ['marginLeft',   r.left-n('marginLeft'), r.top,                n('marginLeft'),  r.height, 'm'],
        ['marginRight',  r.right,                r.top,                n('marginRight'), r.height, 'm'],
        ['paddingTop',   r.left,                    r.top,                       r.width,           n('paddingTop'), 'p'],
        ['paddingBottom',r.left,                    r.bottom-n('paddingBottom'), r.width,           n('paddingBottom'), 'p'],
        ['paddingLeft',  r.left,                    r.top+n('paddingTop'),       n('paddingLeft'),  Math.max(r.height-n('paddingTop')-n('paddingBottom'),0), 'p'],
        ['paddingRight', r.right-n('paddingRight'), r.top+n('paddingTop'),       n('paddingRight'), Math.max(r.height-n('paddingTop')-n('paddingBottom'),0), 'p'],
      ];
      strips.forEach((s,i)=>{
        const [sp,x,y,w,h,kind]=s, g=getGuideStrip(i), focus=sp===prop;
        const base=kind==='m'?'255,159,10':'0,229,176';
        let ww=Math.max(w,0), hh=Math.max(h,0);
        if(focus){ if(/Top|Bottom/.test(sp)) hh=Math.max(hh,2); else ww=Math.max(ww,2); }
        if(ww<=0||hh<=0){g.style.display='none';return;}
        Object.assign(g.style,{display:'block',left:x+'px',top:y+'px',width:ww+'px',height:hh+'px',
          background:`rgba(${base},${focus?0.4:0.14})`,outline:focus?`1px solid rgba(${base},0.9)`:'none'});
      });
      guideOutline.style.display='none';
    }else{
      Object.assign(guideOutline.style,{display:'block',left:(r.left-3)+'px',top:(r.top-3)+'px',width:(r.width+6)+'px',height:(r.height+6)+'px'});
    }
    const isColor=COLOR_PROPS.some(([k])=>k===prop);
    const val=isColor?rgbToHex(cs[prop]):pxNum(cs[prop])+'px';
    guideBadge.textContent=`${ADJ_LABELS()[prop]||prop} ${val}`;
    guideBadge.style.color=/^margin/.test(prop)?'#ff9f0a':(/^padding/.test(prop)?'#00e5b0':'#38bdf8');
    Object.assign(guideBadge.style,{display:'block',left:Math.max(r.left,4)+'px',top:Math.max(r.top-26,4)+'px'});
    if(guideTimer)clearTimeout(guideTimer);
    guideTimer=setTimeout(hideGuides,1600);
  }
  function onAdjustScroll(){if(adjust&&guideProp)drawGuides(guideProp);if(adjust)positionResizeHandles();}
  window.addEventListener('scroll',onAdjustScroll,true);

  // Canva-style resize handles: 8 grips (4 corners + 4 edge midpoints) on the
  // locked element. Dragging maps to width/height via the same applyPx path.
  const HANDLE_DIRS=[
    ['nw',-1,-1,'nwse-resize'],['n',0,-1,'ns-resize'],['ne',1,-1,'nesw-resize'],
    ['e',1,0,'ew-resize'],['se',1,1,'nwse-resize'],['s',0,1,'ns-resize'],
    ['sw',-1,1,'nesw-resize'],['w',-1,0,'ew-resize'],
  ];
  const resizeHandles=[];
  function ensureResizeHandles(){
    if(resizeHandles.length)return;
    HANDLE_DIRS.forEach(([dir,dx,dy,cursor])=>{
      const h=document.createElement('div');
      h.setAttribute('data-cve-handle',dir);
      Object.assign(h.style,{position:'fixed',width:'10px',height:'10px',background:'#0f0f10',
        border:'1.5px solid #00e5b0',borderRadius:'2px',zIndex:'2147483646',pointerEvents:'auto',
        cursor,display:'none',boxSizing:'border-box',touchAction:'none'});
      let dragging=false,startX=0,startY=0,startW=0,startH=0;
      h.addEventListener('pointerdown',e=>{
        if(!adjust)return;
        const r=adjust.el.getBoundingClientRect();
        dragging=true;startX=e.clientX;startY=e.clientY;
        startW=Math.round(r.width);startH=Math.round(r.height);
        h.setPointerCapture(e.pointerId);
        e.preventDefault();e.stopPropagation();
      });
      h.addEventListener('pointermove',e=>{
        if(!dragging||!adjust)return;
        e.stopPropagation();
        if(dx!==0){
          const nw=Math.max(1,startW+Math.round((e.clientX-startX)*dx));
          const inp=adjustBody.querySelector('[data-adj-num="width"]');
          if(inp)inp.value=nw;
          applyPx('width',nw);
        }
        if(dy!==0){
          const nh=Math.max(1,startH+Math.round((e.clientY-startY)*dy));
          const inp=adjustBody.querySelector('[data-adj-num="height"]');
          if(inp)inp.value=nh;
          applyPx('height',nh);
        }
      });
      const end=e=>{
        if(!dragging)return;
        dragging=false;
        try{h.releasePointerCapture(e.pointerId);}catch(_){}
      };
      h.addEventListener('pointerup',end);
      h.addEventListener('pointercancel',end);
      h.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();});
      document.body.appendChild(h);resizeHandles.push(h);
    });
  }
  function positionResizeHandles(){
    if(!adjust){hideResizeHandles();return;}
    const r=adjust.el.getBoundingClientRect();
    resizeHandles.forEach((h,i)=>{
      const[,dx,dy]=HANDLE_DIRS[i];
      const x=dx<0?r.left:(dx>0?r.right:r.left+r.width/2);
      const y=dy<0?r.top:(dy>0?r.bottom:r.top+r.height/2);
      Object.assign(h.style,{display:'block',left:(x-5)+'px',top:(y-5)+'px'});
    });
  }
  function hideResizeHandles(){resizeHandles.forEach(h=>h.style.display='none');}

  // Dirty-state feedback: changed inputs turn primary; the summary line under
  // the adjust grid lists every pending change as "label before → after".
  function syncAdjustRow(prop){
    if(!adjust)return;
    const cs=getComputedStyle(adjust.el);
    const numInp=adjustBody.querySelector(`[data-adj-num="${prop}"]`);
    if(numInp){
      const dirty=pxNum(adjust.before[prop])!==pxNum(cs[prop]);
      numInp.style.borderColor=dirty?'#00e5b0':'rgba(255,255,255,0.12)';
      numInp.style.color=dirty?'#00e5b0':'#f5f5f7';
    }
    const colInp=adjustBody.querySelector(`[data-adj-color="${prop}"]`);
    if(colInp){
      const dirty=rgbToHex(adjust.before[prop])!==colInp.value;
      colInp.style.borderColor=dirty?'#00e5b0':'rgba(255,255,255,0.12)';
      colInp.style.boxShadow=dirty?'0 0 0 1px #00e5b0':'none';
    }
  }
  function renderAdjustSummary(){
    const d=$('adj_diff'); if(!d)return;
    if(!adjust){d.textContent='';return;}
    const cs=getComputedStyle(adjust.el), labels=ADJ_LABELS(), parts=[];
    adjust.changed.forEach(p=>{
      const isColor=COLOR_PROPS.some(([k])=>k===p);
      const b=isColor?rgbToHex(adjust.before[p]):pxNum(adjust.before[p]);
      const a=isColor?rgbToHex(cs[p]):pxNum(cs[p]);
      if(b!==a)parts.push(`${esc(labels[p]||p)} <span style="font-family:ui-monospace,monospace;">${esc(String(b))} → ${esc(String(a))}</span>`);
    });
    if(adjust.textAfter!=null&&adjust.textAfter!==adjust.textBefore)parts.push('文字已修改');
    d.innerHTML=parts.length
      ?`<span style="color:#94a3b8;">已更動：</span><span style="color:#f5f5f7;">${parts.join('<span style="color:#64748b;"> · </span>')}</span>`
      :'<span style="color:#64748b;">尚未更動任何屬性。</span>';
  }
  function afterAdjustChange(prop){
    markChanged(prop);
    syncAdjustRow(prop);
    drawGuides(prop);
    renderAdjustSummary();
    if(adjust)positionResizeHandles();
  }

  function buildAdjust(){
    if(!selected)return;
    const el=selected, cs=getComputedStyle(el);
    const before={};
    PX_PROPS.forEach(([p])=>before[p]=cs[p]);
    COLOR_PROPS.forEach(([p])=>before[p]=cs[p]);
    const savedInline={};
    [...PX_PROPS,...COLOR_PROPS].forEach(([p])=>savedInline[p]=el.style[p]);
    adjust={el,before,changed:new Set(),savedInline,textBefore:(el.innerText||''),textAfter:null,editing:false};

    let html='<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;">';
    PX_PROPS.forEach(([prop,label])=>{
      const v=pxNum(before[prop]);
      html+=`<div style="display:flex;align-items:center;gap:5px;">
        <span data-adj-scrub="${prop}" style="flex:1;color:#94a3b8;font-size:10px;font-family:ui-monospace,monospace;cursor:ew-resize;touch-action:none;user-select:none;">${esc(label)}</span>
        <button data-adj-step="${prop}" data-dir="-1" style="border:1px solid rgba(255,255,255,0.12);background:transparent;color:#cbd5e1;border-radius:6px;width:20px;height:22px;cursor:pointer;font-size:12px;line-height:1;">−</button>
        <input data-adj-num="${prop}" value="${v}" inputmode="numeric" style="width:42px;text-align:center;border:1px solid rgba(255,255,255,0.12);background:rgba(255,255,255,0.04);color:#f5f5f7;border-radius:6px;height:22px;font-size:11px;font-family:ui-monospace,monospace;box-sizing:border-box;">
        <button data-adj-step="${prop}" data-dir="1" style="border:1px solid rgba(255,255,255,0.12);background:transparent;color:#cbd5e1;border-radius:6px;width:20px;height:22px;cursor:pointer;font-size:12px;line-height:1;">+</button>
      </div>`;
    });
    html+='</div><div style="display:flex;gap:14px;margin-top:10px;">';
    COLOR_PROPS.forEach(([prop,label])=>{
      html+=`<label style="display:flex;align-items:center;gap:6px;color:#94a3b8;font-size:10px;">${esc(label)}
        <input type="color" data-adj-color="${prop}" value="${rgbToHex(before[prop])}" style="width:26px;height:22px;border:1px solid rgba(255,255,255,0.12);border-radius:6px;background:transparent;cursor:pointer;padding:0;"></label>`;
    });
    html+=`</div><button id="${NS}adj_text" style="margin-top:10px;border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:6px 10px;background:transparent;color:#cbd5e1;cursor:pointer;font-size:11px;">✎ 編輯文字</button>`;
    html+=`<textarea id="${NS}adj_instr" placeholder="額外意圖（選填）——例如：同組按鈕都要一起改" style="width:100%;height:40px;resize:vertical;margin-top:10px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:rgba(255,255,255,0.04);color:#f5f5f7;padding:7px 9px;box-sizing:border-box;font-size:11px;font-family:inherit;outline:none;"></textarea>`;
    adjustBody.innerHTML=html;

    adjustBody.querySelectorAll('[data-adj-step]').forEach(btn=>{
      btn.addEventListener('click',()=>{
        const prop=btn.getAttribute('data-adj-step'), dir=+btn.getAttribute('data-dir');
        const inp=adjustBody.querySelector(`[data-adj-num="${prop}"]`);
        const nv=(parseInt(inp.value,10)||0)+dir;
        inp.value=nv; applyPx(prop,nv);
      });
    });
    adjustBody.querySelectorAll('[data-adj-num]').forEach(inp=>{
      inp.addEventListener('input',()=>applyPx(inp.getAttribute('data-adj-num'),parseInt(inp.value,10)||0));
      // Preview which box-model area this field controls before typing anything.
      inp.addEventListener('focus',()=>drawGuides(inp.getAttribute('data-adj-num')));
    });
    // Figma-style number scrubbing: drag a property label horizontally to change its value.
    adjustBody.querySelectorAll('[data-adj-scrub]').forEach(lbl=>{
      const prop=lbl.getAttribute('data-adj-scrub');
      const inp=adjustBody.querySelector(`[data-adj-num="${prop}"]`);
      const allowNeg=prop.indexOf('margin')===0;
      let dragging=false, active=false, startX=0, startVal=0;
      lbl.addEventListener('pointerdown',e=>{
        dragging=true; active=false; startX=e.clientX;
        startVal=parseInt(inp.value,10)||0;
        lbl.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      lbl.addEventListener('pointermove',e=>{
        if(!dragging)return;
        const dx=e.clientX-startX;
        if(!active){ if(Math.abs(dx)<=3) return; active=true; lbl.style.color='#00e5b0'; }
        let nv=startVal+Math.round(dx)*(e.shiftKey?10:1);
        if(!allowNeg && nv<0) nv=0;
        inp.value=nv; applyPx(prop,nv);
      });
      const end=e=>{
        if(!dragging)return;
        dragging=false; active=false; lbl.style.color='#94a3b8';
        try{lbl.releasePointerCapture(e.pointerId);}catch(_){}
      };
      lbl.addEventListener('pointerup',end);
      lbl.addEventListener('pointercancel',end);
    });
    adjustBody.querySelectorAll('[data-adj-color]').forEach(inp=>{
      inp.addEventListener('input',()=>{const prop=inp.getAttribute('data-adj-color');adjust.el.style[prop]=inp.value;afterAdjustChange(prop);});
    });
    $('adj_text').addEventListener('click',startTextEdit);
    ensureResizeHandles();
    positionResizeHandles();
    renderAdjustSummary();
    setStatus('微調模式——直接調整元素，確認後送出精確 diff。','#38bdf8');
  }

  function applyPx(prop,n){adjust.el.style[prop]=n+'px';afterAdjustChange(prop);}

  function startTextEdit(){
    if(!adjust)return;
    const el=adjust.el;
    adjust.editing=true;
    el.setAttribute('contenteditable','true');
    el.focus();
    setStatus('編輯文字中——按 Enter 或點外面結束。','#38bdf8');
    const end=()=>{
      el.removeAttribute('contenteditable');
      adjust.textAfter=(el.innerText||'');
      adjust.editing=false;
      el.removeEventListener('blur',end);
      el.removeEventListener('keydown',onKey);
      renderAdjustSummary();
      setStatus('文字已更新。','#00e5b0');
    };
    const onKey=(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();el.blur();}};
    el.addEventListener('blur',end);
    el.addEventListener('keydown',onKey);
  }

  function revertAdjust(){
    if(!adjust)return;
    const el=adjust.el;
    if(adjust.editing){el.removeAttribute('contenteditable');adjust.editing=false;}
    [...PX_PROPS,...COLOR_PROPS].forEach(([p])=>{el.style[p]=adjust.savedInline[p]||'';});
    if(adjust.textBefore!=null && el.innerText!==adjust.textBefore) el.innerText=adjust.textBefore;
    adjust=null;
    adjustBody.innerHTML='';
    hideGuides();
    hideResizeHandles();
    const d=$('adj_diff'); if(d)d.textContent='';
  }

  function adjustDiff(){
    if(!adjust||(!adjust.changed.size && adjust.textAfter==null))return null;
    const diff={};
    if(adjust.changed.size){
      const cs=getComputedStyle(adjust.el), styles={};
      // Skip no-ops: props the user stepped back to their original value.
      adjust.changed.forEach(p=>{const b=adjust.before[p],a=cs[p];if(b!==a)styles[p]={before:b,after:a};});
      if(Object.keys(styles).length)diff.styles=styles;
    }
    if(adjust.textAfter!=null && adjust.textAfter!==adjust.textBefore)
      diff.text={before:adjust.textBefore,after:adjust.textAfter};
    return Object.keys(diff).length?diff:null;
  }

  $('adj_confirm').addEventListener('click',()=>{
    if(!adjust){setStatus('沒有可送出的調整。','#ff453a');return;}
    const diff=adjustDiff();
    if(!diff){setStatus('尚未有任何更動。','#ff453a');return;}
    const instr=($('adj_instr')?.value||'').trim();
    sendAdjust(adjust.el,instr,diff);
  });
  $('adj_cancel').addEventListener('click',()=>{revertAdjust();setStatus('已還原調整。','#94a3b8');setMode('inspect');});

  async function sendAdjust(el,instr,diff){
    const p=buildPayload(el,instr||'（直接調整）視覺 diff 見 visualDiff');
    p.visualDiff=diff;
    setStatus('傳送中…','#00e5b0');
    try{
      await fetch(SERVER_ORIGIN+'/clear',{method:'POST'});
      await fetch(SERVER_ORIGIN+'/selection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
      adjust=null; adjustBody.innerHTML='';
      hideGuides();
      hideResizeHandles();
      const d=$('adj_diff'); if(d)d.textContent='';
      setMode('inspect');
      clearSelection('✓ 調整已送出。','#00e5b0');
      await poll();
    }catch{setStatus('傳送失敗——receiver 沒開？','#ff453a');}
  }

  // Breakpoint + dark-mode context, sampled per selection so edits made while
  // previewing mobile width / dark mode can target the right variant.
  function pageContext(){
    const root=document.documentElement, body=document.body;
    let colorScheme='light', darkModeSource=null;
    if((root&&root.classList.contains('dark'))||(body&&body.classList.contains('dark'))){
      colorScheme='dark'; darkModeSource='class';
    }else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches){
      colorScheme='dark'; darkModeSource='media';
    }
    return {viewport:{width:innerWidth,height:innerHeight}, colorScheme, darkModeSource};
  }

  function buildPayload(el,instruction){
    const r=el.getBoundingClientRect(), classList=Array.from(el.classList);
    const p={
      capturedAt:new Date().toISOString(), pageUrl:location.href, pageTitle:document.title,
      stack:STACK, viewport:{width:innerWidth,height:innerHeight}, context:pageContext(), instruction,
      target:{
        tagName:el.tagName.toLowerCase(), id:el.id||null, classList,
        text:(el.innerText||'').trim().replace(/\s+/g,' ').slice(0,500),
        htmlSnippet:(el.outerHTML||'').slice(0,2000),
        cssPath:cssPath(el),
        rect:{left:r.left,top:r.top,width:r.width,height:r.height},
        styles:captureStyles(el),
        sourceHint:sourceHint(el),
        reactChain:reactChain(el),
        cssModules:cssModules(classList),
        dataAttributes:Object.fromEntries(Object.entries(el.dataset||{})),
        parentChain:(()=>{const chain=[];let c=el.parentElement;for(let i=0;i<4&&c;i++,c=c.parentElement)chain.push({tag:c.tagName?.toLowerCase(),id:c.id||null,classList:Array.from(c.classList).slice(0,5)});return chain;})(),
      }
    };
    if (followUpTo) p.followUpTo = followUpTo;
    return p;
  }

  let queue_=[];
  function renderQCount(){qnEl.textContent=queue_.length;}
  $('qadd').addEventListener('click',()=>{
    if(!selected){setStatus('請先選取一個元素。','#ff453a');return;}
    const instr=promptEl.value.trim();
    if(!instr){setStatus('加入佇列前先寫描述。','#ff453a');return;}
    queue_.push(buildPayload(selected,instr)); renderQCount(); promptEl.value='';
    setStatus(`已加入佇列（${queue_.length}）。可再選其他元素或直接送出。`,'#00e5b0');
  });
  $('qclr').addEventListener('click',()=>{queue_=[];renderQCount();});

  async function sendAll(){
    const instr=promptEl.value.trim(), batch=[...queue_];
    if(selectedElements.length>0&&instr){
      const[primary,...rest]=selectedElements;
      const p=buildPayload(primary,instr);
      if(rest.length){
        p.relatedTargets=rest.map(el=>({tagName:el.tagName.toLowerCase(),id:el.id||null,classList:Array.from(el.classList),text:(el.innerText||'').trim().slice(0,200),cssPath:cssPath(el),reactChain:reactChain(el)}));
        p.selectionIntent='multi_select';
        p.targetGroup={count:selectedElements.length,selectionMode:'multi'};
      }else{p.selectionIntent='single_select';}
      batch.push(p);
    }
    if(!batch.length){
      if(!selectedElements.length){setStatus('請先選取一個元素。','#ff453a');return;}
      setStatus('請先描述你要的修改。','#ff453a');return;
    }
    setStatus('傳送中…','#00e5b0');
    try {
      await fetch(SERVER_ORIGIN+'/clear',{method:'POST'});
      for(const p of batch)
        await fetch(SERVER_ORIGIN+'/selection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
      promptEl.value='';queue_=[];renderQCount();
      followUpTo=null; promptEl.placeholder='描述你要的修改——例如：按鈕改小一點、換成次要樣式';
      clearSelection(`✓ 已送出 ${batch.length} 個請求。`,'#00e5b0');
      await poll();
    } catch { setStatus('傳送失敗——receiver 沒開？','#ff453a'); }
  }
  $('send').addEventListener('click',sendAll);
  promptEl.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendAll();}});

  $('close').addEventListener('click',()=>{
    window.removeEventListener('mousemove',onMove,true);
    window.removeEventListener('mousemove',onDragMove,true);
    window.removeEventListener('mouseup',onDragUp,true);
    window.removeEventListener('click',onClick,true);
    window.removeEventListener('wheel',onWheel,true);
    window.removeEventListener('contextmenu',onContextMenu,true);
    window.removeEventListener('hashchange',clearSelectionForNavigation,true);
    window.removeEventListener('popstate',clearSelectionForNavigation,true);
    window.removeEventListener('pagehide',clearSelectionForNavigation,true);
    window.removeEventListener('scroll',onAdjustScroll,true);
    if(pollT)clearInterval(pollT);
    if(guideTimer)clearTimeout(guideTimer);
    guideStrips.forEach(g=>g.remove());
    resizeHandles.forEach(h=>h.remove());
    if(guideOutline)guideOutline.remove();
    if(guideBadge)guideBadge.remove();
    selBoxes.forEach(b=>b.remove());
    panel.remove();box.remove();delete window[FLAG];
  });

  // ── 11. "再調" follow-up ─────────────────────────────────────────────────
  function startFollowUp(selectionId){
    followUpTo=selectionId||null;
    promptEl.placeholder='接續上一次修改繼續描述…';
    promptEl.focus();
    setStatus('接續模式——描述下一步調整。','#38bdf8');
  }

  // POST an undoRequest through /selection — reuses the mailbox, so the monitor
  // loop wakes on last.json with no new endpoint. The skill reverts the files.
  async function sendUndo(ackId,files,message){
    setStatus('傳送復原請求…','#00e5b0');
    try{
      await fetch(SERVER_ORIGIN+'/clear',{method:'POST'});
      await fetch(SERVER_ORIGIN+'/selection',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({type:'undoRequest',undoAckId:ackId,files:files||[],message:message||''})});
      setStatus('復原已送出，等 Claude 還原。','#38bdf8');
      await poll();
    }catch{setStatus('傳送失敗——receiver 沒開？','#ff453a');}
  }

  async function poll(){
    try{
      const r=await fetch(SERVER_ORIGIN+'/state',{cache:'no-store'});
      if(!r.ok)return;
      const{selections,acks}=await r.json();
      const reverted=new Set((selections||[]).filter(s=>s&&s.type==='undoRequest'&&s.undoAckId).map(s=>s.undoAckId));
      const items=[
        ...(selections||[]).filter(s=>!(s&&s.type==='undoRequest')).map(s=>({kind:'selection',t:s.capturedAt,data:s})),
        ...(acks||[]).map(a=>({kind:'ack',t:a.ackedAt,data:a})),
      ].sort((a,b)=>new Date(a.t)-new Date(b.t));
      if(!items.length){logEl.innerHTML='<div style="color:#94a3b8;font-size:12px;">尚無請求。選取 → 點擊 → 送出。</div>';return;}
      logEl.innerHTML=items.slice(-12).reverse().map(item=>{
        const tm=item.t?new Date(item.t).toLocaleTimeString():'';
        if(item.kind==='ack'){
          const a=item.data;
          const done=a.id&&reverted.has(a.id);
          const msgStyle=done?'font-size:12px;color:#94a3b8;margin-bottom:4px;text-decoration:line-through;':'font-size:12px;color:#00e5b0;margin-bottom:4px;';
          return `<div style="margin-bottom:10px;padding:10px 12px;background:rgba(0,229,176,0.06);border-radius:10px;border-left:3px solid ${done?'#475569':'#00e5b0'};">
            <div style="font-size:10px;color:#94a3b8;margin-bottom:3px;">${esc(tm)}</div>
            <div style="${msgStyle}">✅ ${esc(a.message||'完成。')}</div>
            ${(a.files&&a.files.length)?`<div style="font-size:11px;color:#94a3b8;font-family:ui-monospace,monospace;margin-bottom:6px;">${esc(a.files.join(', '))}</div>`:''}
            ${done?'<div style="font-size:10px;color:#64748b;">已復原</div>':`<div style="display:flex;gap:6px;">
            <button data-followup="${esc(a.selectionId||'')}" class="${NS}followup-btn" style="border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:5px 10px;background:transparent;color:#cbd5e1;cursor:pointer;font-size:11px;">再調 →</button>
            ${a.id?`<button data-undo="${esc(a.id)}" class="${NS}undo-btn" style="border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:5px 10px;background:transparent;color:#cbd5e1;cursor:pointer;font-size:11px;">復原</button>`:''}
          </div>`}
          </div>`;
        }
        const s=item.data;
        const chain=(s.target?.reactChain||[]).join(' ← ');
        const label=chain||s.target?.cssPath||s.target?.tagName||'?';
        return `<div style="margin-bottom:10px;padding:10px 12px;background:rgba(255,255,255,0.03);border-radius:10px;border-left:2px solid #00e5b0;">
          <div style="font-size:10px;color:#94a3b8;margin-bottom:3px;">${esc(tm)}</div>
          <div style="font-size:11px;color:#00e5b0;font-family:ui-monospace,monospace;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(label)}</div>
          <div style="font-size:12px;color:#f5f5f7;">${esc(s.instruction)}</div>
        </div>`;
      }).join('');
      logEl.querySelectorAll('.'+NS+'followup-btn').forEach(btn=>{
        btn.addEventListener('click',()=>startFollowUp(btn.getAttribute('data-followup')));
      });
      const ackById=Object.fromEntries((acks||[]).filter(a=>a&&a.id).map(a=>[a.id,a]));
      logEl.querySelectorAll('.'+NS+'undo-btn').forEach(btn=>{
        btn.addEventListener('click',()=>{const a=ackById[btn.getAttribute('data-undo')];if(a)sendUndo(a.id,a.files,a.message);});
      });
    } catch{}
  }
  poll(); pollT=setInterval(poll,3000);
  setStatus('已連線 · ' + SERVER_ORIGIN);

})();
