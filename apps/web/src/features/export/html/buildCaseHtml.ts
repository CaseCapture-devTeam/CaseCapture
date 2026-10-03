// @ts-nocheck — template ported verbatim from the v1 prototype; typed wrapper lives in ./index.ts
import { esc } from '@/lib/text';

export function buildCaseHTML(data: any): string {
  const A=data.a||data.accent||'14B8A6', AD=data.ad||data.accentD||'0F766E', A2=data.a2||data.accent2||'5EEAD4', GOLD=data.gold||'C9A24B';
  const BG=data.bg||'070B10', INK=data.ink||'EAF1F8', MUT=data.mut||'8397AB';
  const CARD=data.card||'rgba(255,255,255,.045)', LINE=data.line||'rgba(255,255,255,.09)';
  const NF=data.nameFrom||'#ffffff', NT=data.nameTo||'#9fb6c9';
  const FONT=data.font||"-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const SCRIPT=data.script||"'Snell Roundhand','Segoe Script','Brush Script MT',cursive";
  const LIGHT=!!data.light;
  const ALIGN=data.align||'center', CAPS=data.caps?'caps':'', PRE='pre-'+(data.pre||'script'), TW=data.tw||800;
  const TFD=data.titleFontData||'', TFF=data.titleFontFmt||'truetype', TFB=data.titleFontFallback||'inherit';
  const TITLEFONT = TFD ? ("'CCTitle',"+TFB) : 'var(--font)';
  const FONTFACE = TFD ? ("@font-face{font-family:'CCTitle';src:url("+TFD+") format('"+TFF+"');font-display:swap}") : '';
  const P=x=>'#'+x;
  const ONA=data.ona?'#'+String(data.ona).replace('#',''):'#fff';
  // Export styles: journal numbers its sections and figures, patient-friendly drops the "Clinical/The/Treatment" lead words.
  const JOURNAL=!!data.journal, PATIENT=!!data.patientLook, FRAMES=data.frames||'';
  let secNo=0, figNo=0;
  const ttl=(pre,text,full)=>JOURNAL?`<span class="secnum">${++secNo}.</span> ${esc(full||text)}`:(PATIENT?esc(full||text):`<span class="pre">${esc(pre)}</span> ${esc(text)}`);
  const figCap=(label)=>JOURNAL?esc((data.figureWord||'Figure')+' '+(++figNo)+'. '+(label||'')):esc(label||'');
  const clinicName=(data.clinicName||'').trim(), clinicLogo=data.clinicLogo||'';
  const clinicBlock=(cls)=>(clinicName||clinicLogo)?`<div class="${cls}">${clinicLogo?`<img class="cl-logo" src="${clinicLogo}" alt="">`:''}${clinicName?`<b>${esc(clinicName)}</b>`:''}</div>`:'';
  const findings=(data.findings||[]).filter(f=>f.text);
  const gallery=(data.gallery||[]).filter(g=>g.src);
  const beforeArr = Array.isArray(data.before)?data.before.filter(x=>x&&x.src):((data.before&&data.before.src)?[data.before]:[]);
  const afterArr = Array.isArray(data.after)?data.after.filter(x=>x&&x.src):((data.after&&data.after.src)?[data.after]:[]);
  const hasBA = beforeArr.length && afterArr.length;
  const sections=[];
  const during=((data.during&&data.during.photos)||[]).filter(g=>g.src);
  const finalP=((data.final&&data.final.photos)||[]).filter(g=>g.src);
  const gallerySection=(title,pre,items)=>`
    <section class="sec gal" data-name="${esc(title)}">
      <h2 class="stitle reveal">${ttl(pre,title)}</h2>
      <div class="grid reveal" data-d="1">
        ${items.map((g,i)=>`<figure class="card" style="--i:${i}" data-src="${g.src}"><img src="${g.src}" alt="${esc(g.label||'')}"><figcaption>${figCap(g.label)}</figcaption></figure>`).join('')}
      </div>
    </section>`;

  // 1) HERO — patient + optional hero photo (beside the name) + cover-strip highlights
  const heroImg=data.hero&&data.hero.img;
  const strip=((data.hero&&data.hero.strip)||[]).filter(Boolean);
  sections.push(`
  <section class="sec hero ${heroImg?'has-img':''}" data-name="Overview">
    <div class="glow g1"></div><div class="glow g2"></div>
    <div class="hero-grid">
      <div class="hero-txt">
        <div class="chip reveal">${esc(data.casetype||'Case')}</div>
        <h1 class="name reveal" data-d="1">${esc(data.name||'Patient')}</h1>
        <div class="meta reveal" data-d="2">
          ${data.age?`<span>Age <b>${esc(data.age)}</b></span>`:''}
          ${data.dob?`<span>DOB <b>${esc(data.dob)}</b></span>`:''}
          ${data.gender?`<span><b>${esc(data.gender)}</b></span>`:''}
        </div>
        ${data.cc?`<p class="cc reveal" data-d="4">&ldquo;${esc(data.cc)}&rdquo;</p>`:''}
        ${findings.length?`<div class="pills reveal" data-d="5">${findings.map(f=>`<span class="pill ${f.hl?'hot':''}">${f.hl?'&#9873; ':''}${esc(f.text)}</span>`).join('')}</div>`:''}
      </div>
      ${heroImg?`<div class="hero-img reveal" data-d="2"><img src="${heroImg}" data-src="${heroImg}" alt="${esc(data.name||'')}"></div>`:''}
    </div>
    ${strip.length?`<div class="hero-strip reveal" data-d="6">${strip.map(s=>`<div class="hs" data-src="${s}" style="background-image:url('${s}')"></div>`).join('')}</div>`:''}
    <div class="scrollcue reveal" data-d="6">scroll<span></span></div>
  </section>`);

  // 2) RECORDS gallery (initial documentation — categorised per specialty upstream)
  if(gallery.length) sections.push(gallerySection(data.galleryTitle||'Case Documentation','Case',gallery));

  // 3) CLINICAL records: straight after the photo gallery and before the problem list (the editor's order: clinical records, findings, problem list; the key findings are the hero pills, not a section).
  // Widget tables (flagged readings highlighted) and, for the tooth chart, its picture as inline SVG.
  const clin=(data.clinical||[]).filter(w=>w&&w.rows&&w.rows.length);
  if(clin.length){
    const cell=(c,i)=>{const o=(c&&typeof c==='object')?c:{text:c};const tag=i?'td':'th';return `<${tag}${i?'':' scope="row"'} class="${o.head?'grp':o.flag?'flag':''}">${esc(o.text)}</${tag}>`;};
    sections.push(`
    <section class="sec clinical" data-name="${esc(data.clinicalTitle||'Clinical records')}">
      <h2 class="stitle reveal">${ttl(data.clinicalPre||'Clinical',data.clinicalHeading||'Records',data.clinicalTitle||'Clinical records')}</h2>
      <div class="clin-list reveal" data-d="1">
        ${clin.map(w=>`<article class="clin-card">
          <h3>${esc(w.title)}</h3>
          ${w.svg?`<div class="clin-pic">${w.svg}</div>`:''}
          <div class="clin-scroll"><table class="clin-tbl"><thead><tr>${w.head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${w.rows.map(r=>`<tr>${r.map(cell).join('')}</tr>`).join('')}</tbody></table></div>
          ${w.note?`<p class="clin-note">${esc(w.note)}</p>`:''}
        </article>`).join('')}
      </div>
    </section>`);
  }

  // 4) PROBLEM list, 5) TREATMENT plan, 6) TREATMENT steps
  const prob=(data.problem||[]).filter(c=>c.name&&c.items&&c.items.length);
  if(prob.length){
    sections.push(`
    <section class="sec cols" data-name="${esc(data.problemTitle||'Problem list')}">
      <h2 class="stitle reveal">${ttl('Clinical',data.problemTitle||'Problem List')}</h2>
      <div class="colgrid reveal" data-d="1">
        ${prob.map((c,i)=>`<div class="colcard" style="--i:${i}"><h3>${esc(c.name)}</h3><ul>${c.items.map(it=>`<li class="${it.hl?'hot':''}">${esc(it.text)}</li>`).join('')}</ul></div>`).join('')}
      </div>
    </section>`);
  }

  const plan=(data.plan||[]).filter(r=>r.values&&r.values.length);
  if(plan.length){
    sections.push(`
    <section class="sec plan" data-name="${esc(data.planTitle||'Treatment plan')}">
      <h2 class="stitle reveal">${ttl('The',data.planTitle||'Treatment Plan')}</h2>
      <div class="planlist reveal" data-d="1">
        ${plan.map((r,i)=>`<div class="planrow" style="--i:${i}">
          <div class="pl-k">${esc(r.label)}</div>
          <div class="pl-v">${r.values.map(v=>`<span>${esc(v)}</span>`).join('')}${r.why?`<em>${esc(r.why)}</em>`:''}</div>
        </div>`).join('')}
      </div>
    </section>`);
  }

  const steps=(data.steps||[]).filter(p=>p.label&&p.items&&p.items.length);
  const stepsList=(data.stepsList||[]).filter(Boolean);
  if(stepsList.length){
    sections.push(`
    <section class="sec steps simple" data-name="${esc(data.stepsTitle||'What we did')}">
      <h2 class="stitle reveal">${ttl('',data.stepsTitle||'What we did')}</h2>
      <ul class="simple-list reveal" data-d="1">${stepsList.map((x,i)=>`<li style="--i:${i}">${esc(x)}</li>`).join('')}</ul>
    </section>`);
  } else if(steps.length){
    sections.push(`
    <section class="sec steps" data-name="${esc(data.stepsTitle||'Treatment steps')}">
      <h2 class="stitle reveal">${ttl('Treatment',data.stepsTitle||'Journey',data.stepsTitle||'Treatment steps')}</h2>
      <div class="timeline reveal" data-d="1">
        ${steps.map((p,i)=>`<div class="tstep" style="--i:${i}"><div class="tnum">${i+1}</div><div class="tbody"><h3>${esc(p.label)}</h3><div class="tchips">${p.items.map(it=>`<span class="${it.hl?'hot':''}">${esc(it.text)}</span>`).join('')}</div></div></div>`).join('')}
      </div>
    </section>`);
  }

  // 7) DURING-treatment gallery, 8) FINAL-result gallery
  if(during.length) sections.push(gallerySection((data.during&&data.during.label)||'During Treatment','During',during));
  if(finalP.length) sections.push(gallerySection((data.final&&data.final.label)||'Final Result','The',finalP));

  // 9) BEFORE / AFTER reveal (the climax) — initial record vs final result
  if(hasBA){
    const n=Math.max(beforeArr.length, afterArr.length);
    for(let i=0;i<n;i++){
      const bsrc=beforeArr[Math.min(i,beforeArr.length-1)].src;
      const asrc=afterArr[Math.min(i,afterArr.length-1)].src;
      const cnt=n>1?` <span style="opacity:.55;font-weight:400">${i+1} / ${n}</span>`:'';
      sections.push(`
      <section class="sec ba" data-name="Transformation${n>1?' '+(i+1):''}">
        <h2 class="stitle reveal">${ttl('The',data.baHeading||'Transformation',data.baHeading||'Transformation')}${cnt}</h2>
        <div class="ba-wrap reveal" data-d="1">
          <div class="ba-slider" data-ba="1">
            <img class="ba-after" src="${asrc}" alt="after">
            <div class="ba-before-wrap"><img class="ba-before" src="${bsrc}" alt="before"></div>
            <div class="ba-handle"><div class="ba-knob">&#8596;</div></div>
            <div class="ba-tag tag-b">${esc(data.tagBefore||'BEFORE')}</div><div class="ba-tag tag-a">${esc(data.tagAfter||'AFTER')}</div>
          </div>
        </div>
        <p class="hint reveal" data-d="2">Drag to reveal</p>
      </section>`);
    }
  }

  const refs=(data.references||[]).filter(Boolean);
  if(JOURNAL&&refs.length){
    sections.push(`
    <section class="sec refs" data-name="${esc(data.referencesTitle||'References')}">
      <h2 class="stitle reveal">${ttl('',data.referencesTitle||'References')}</h2>
      <ol class="reflist reveal" data-d="1">${refs.map(r=>`<li>${esc(r)}</li>`).join('')}</ol>
    </section>`);
  }

  sections.push(`
  <section class="sec closing" data-name="End">
    <div class="glow g1"></div>
    <div class="reveal">
      <div class="thanks">${esc(data.thanks||'Thank you')}</div>
      ${clinicBlock('cl-closing')}
      ${data.doctor?`<div class="presedby"><span>Presented by</span> ${esc(data.doctor)}</div>`:''}
      <div class="genby">Generated by</div>
      <img class="cclogo" src="${data.logo||''}" alt="CaseCapture">
    </div>
  </section>`);

  const navDots=sections.map((s,i)=>{const m=s.match(/data-name="([^"]*)"/);return `<button class="dot" data-i="${i}" title="${m?m[1]:''}"></button>`;}).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(data.name||'Case')} — CaseCapture</title>
<style>
${FONTFACE}
:root{--a:${P(A)};--ad:${P(AD)};--a2:${P(A2)};--gold:${P(GOLD)};--bg:${P(BG)};--ink:${P(INK)};--mut:${P(MUT)};--card:${CARD};--line:${LINE};--font:${FONT};--script:${SCRIPT};--tw:${TW};--titlefont:${TITLEFONT};--ona:${ONA}}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{background-color:var(--bg);color:var(--ink);font-family:var(--font);overflow-x:hidden;-webkit-font-smoothing:antialiased}
.scroller{height:100vh;overflow-y:scroll;scroll-snap-type:y proximity;scroll-behavior:smooth}
.scroller::-webkit-scrollbar{display:none}
.sec{min-height:100vh;scroll-snap-align:start;position:relative;display:flex;flex-direction:column;justify-content:safe center;align-items:center;padding:8vh 6vw;overflow:visible}
.glow{position:absolute;border-radius:50%;filter:blur(90px);opacity:.5;z-index:0;pointer-events:none}
body.light .glow{opacity:.2}
.g1{width:46vw;height:46vw;background:radial-gradient(circle,var(--a),transparent 62%);top:-12vw;left:-10vw}
.g2{width:40vw;height:40vw;background:radial-gradient(circle,var(--gold),transparent 60%);bottom:-14vw;right:-10vw;opacity:.28}
.stitle{font-family:var(--titlefont);font-size:clamp(30px,5vw,62px);font-weight:var(--tw);letter-spacing:-.02em;text-align:center;margin-bottom:6vh;z-index:2;line-height:1.02}
.stitle .pre{margin-right:.14em}
.pre-script .stitle .pre{font-family:var(--script);font-weight:400;color:var(--gold);font-size:.72em}
.pre-italic .stitle .pre{font-family:var(--font);font-style:italic;font-weight:400;color:var(--gold);font-size:.66em}
.pre-label .stitle .pre{font-family:var(--font);font-weight:800;color:var(--a);font-size:.32em;text-transform:uppercase;letter-spacing:.34em;vertical-align:.22em;margin-right:.4em}
.caps .stitle{text-transform:uppercase;letter-spacing:.005em}
/* composition: left-editorial vs centered */
.al-left .sec{align-items:flex-start}
.al-left .closing{align-items:center;text-align:center}
.al-left .stitle{text-align:left}
.al-left .hero-txt{text-align:left}
.al-left .hero .meta,.al-left .hero .pills{justify-content:flex-start}
.hero-in{z-index:2;text-align:center;max-width:1000px}
.hero-grid{z-index:2;width:100%;max-width:1100px;display:grid;grid-template-columns:1fr;gap:44px;align-items:center}
.hero-txt{text-align:center}
.hero.has-img .hero-grid{grid-template-columns:1.05fr .95fr;text-align:left}
.hero.has-img .hero-txt{text-align:left}
.hero.has-img .meta{justify-content:flex-start}
.hero.has-img .pills{justify-content:flex-start}
.hero.has-img .cc{margin-left:0}
.hero-img img{display:block;width:100%;height:auto;max-height:66vh;object-fit:contain;border-radius:20px;border:1px solid var(--line);box-shadow:0 40px 120px rgba(0,0,0,.55);background:var(--card)}
.hero-strip{z-index:2;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:34px}
.hs{width:92px;height:64px;border-radius:9px;background-size:contain;background-repeat:no-repeat;background-position:center;background-color:var(--card);border:1px solid var(--line);cursor:zoom-in;transition:transform .3s}
.hs:hover{transform:translateY(-3px) scale(1.04)}
@media(max-width:820px){.hero.has-img .hero-grid{grid-template-columns:1fr;text-align:center}.hero.has-img .hero-txt{text-align:center}.hero.has-img .meta,.hero.has-img .pills{justify-content:center}.hero-img{order:-1}.hero-img img{max-height:38vh}}
.chip{display:inline-block;padding:9px 20px;border:1px solid var(--a);border-radius:999px;color:var(--a);font-size:13px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;background:color-mix(in srgb,var(--a) 10%,transparent);margin-bottom:26px}
.name{font-family:var(--titlefont);font-size:clamp(44px,9vw,120px);font-weight:var(--tw);letter-spacing:-.03em;line-height:.98;background:linear-gradient(180deg,${NF},${NT});-webkit-background-clip:text;background-clip:text;color:transparent}
.meta{display:flex;gap:26px;justify-content:center;flex-wrap:wrap;margin-top:22px;color:var(--mut);font-size:15px;letter-spacing:.02em}
.meta b{color:var(--ink);font-weight:700}
.cc{margin-top:30px;font-size:clamp(18px,2.4vw,27px);font-style:italic;color:var(--ink);opacity:.88;max-width:820px;margin-left:auto;margin-right:auto;line-height:1.4}
.pills{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:34px}
.pill{padding:10px 18px;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:14px;font-weight:600;backdrop-filter:blur(6px)}
.pill.hot{border-color:rgba(244,110,110,.5);color:#e0483f;background:rgba(244,80,80,.1)}
.scrollcue{position:absolute;bottom:4vh;left:50%;transform:translateX(-50%);color:var(--mut);font-size:12px;letter-spacing:.3em;text-transform:uppercase;z-index:2}
.scrollcue span{display:block;width:1px;height:34px;margin:8px auto 0;background:linear-gradient(var(--a),transparent);animation:cue 1.8s infinite}
@keyframes cue{0%{transform:scaleY(.2);transform-origin:top;opacity:.3}50%{transform:scaleY(1);opacity:1}100%{transform:scaleY(.2);transform-origin:bottom;opacity:.3}}
.ba-wrap{z-index:2;width:min(92vw,108vh,1050px)}
.ba-slider{position:relative;width:100%;aspect-ratio:16/9;border-radius:20px;overflow:hidden;box-shadow:0 40px 120px rgba(0,0,0,.6);border:1px solid var(--line);user-select:none;cursor:ew-resize;background:#0a0e14}
.ba-after{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
.ba-before-wrap{position:absolute;top:0;left:0;height:100%;width:50%;overflow:hidden;background:#0a0e14}
.ba-before{position:absolute;top:0;left:0;height:100%;object-fit:contain;pointer-events:none;max-width:none}
.ba-handle{position:absolute;top:0;bottom:0;left:50%;width:3px;background:#fff;transform:translateX(-50%);box-shadow:0 0 20px rgba(0,0,0,.5);pointer-events:none}
.ba-knob{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:52px;height:52px;border-radius:50%;background:var(--a);color:var(--ona);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:900;box-shadow:0 6px 24px rgba(0,0,0,.5)}
.ba-tag{position:absolute;bottom:18px;padding:7px 16px;border-radius:999px;font-size:12px;font-weight:800;letter-spacing:.18em;backdrop-filter:blur(6px)}
.tag-b{left:18px;background:rgba(0,0,0,.5);color:#fff}
.tag-a{right:18px;background:var(--a);color:var(--ona)}
.hint{margin-top:22px;color:var(--mut);font-size:13px;letter-spacing:.2em;text-transform:uppercase;z-index:2}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;width:min(94vw,1200px);z-index:2}
.card{position:relative;border-radius:16px;overflow:hidden;aspect-ratio:4/3;border:1px solid var(--line);cursor:zoom-in;background:var(--card)}
.card img{width:100%;height:100%;object-fit:contain;background:var(--card);transition:transform .6s cubic-bezier(.2,.7,.2,1)}
.card:hover img{transform:scale(1.08)}
.card figcaption{position:absolute;left:0;right:0;bottom:0;padding:26px 16px 12px;font-size:13px;font-weight:600;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.8))}
.colgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px;width:min(94vw,1200px);z-index:2}
.colcard{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px 22px;backdrop-filter:blur(8px)}
.colcard h3{font-size:14px;letter-spacing:.14em;text-transform:uppercase;color:var(--a);margin-bottom:14px;border-bottom:1px solid var(--line);padding-bottom:12px}
.colcard ul{list-style:none}
.colcard li{padding:8px 0 8px 20px;position:relative;color:var(--ink);font-size:15.5px}
.colcard li:before{content:'';position:absolute;left:0;top:15px;width:7px;height:7px;border-radius:50%;background:var(--a)}
.colcard li.hot{color:#e0483f}.colcard li.hot:before{background:#f46e6e}
.planlist{width:min(92vw,940px);z-index:2;display:flex;flex-direction:column;gap:12px}
.planrow{display:grid;grid-template-columns:230px 1fr;gap:18px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 24px;backdrop-filter:blur(8px)}
.pl-k{font-weight:800;color:var(--ink);font-size:16px}
.pl-v span{display:inline-block;padding:6px 14px;margin:3px 6px 3px 0;border-radius:999px;background:color-mix(in srgb,var(--a) 15%,transparent);border:1px solid var(--a);color:var(--a);font-size:14px;font-weight:700}
.pl-v em{display:block;margin-top:6px;color:var(--mut);font-size:13px;font-style:italic}
.timeline{width:min(92vw,900px);z-index:2;display:flex;flex-direction:column;gap:14px}
.tstep{display:grid;grid-template-columns:64px 1fr;gap:20px;align-items:start}
.tnum{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:var(--ona);background:linear-gradient(135deg,var(--a2),var(--a));box-shadow:0 8px 30px color-mix(in srgb,var(--a) 40%,transparent)}
.tbody{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 22px;backdrop-filter:blur(8px)}
.tbody h3{font-size:17px;margin-bottom:10px;color:var(--ink)}
.tchips span{display:inline-block;padding:6px 13px;margin:3px 6px 3px 0;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:13.5px;color:var(--ink)}
.tchips span.hot{color:#e0483f;border-color:rgba(244,110,110,.4)}
/* clinical records */
.clin-list{width:min(94vw,1100px);z-index:2;display:flex;flex-direction:column;gap:22px}
.clin-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px 24px;backdrop-filter:blur(8px)}
.clin-card h3{font-size:14px;letter-spacing:.14em;text-transform:uppercase;color:var(--a);margin-bottom:14px;border-bottom:1px solid var(--line);padding-bottom:12px}
.clin-pic{background:#fff;border-radius:12px;padding:8px;margin-bottom:16px;overflow-x:auto}
.clin-pic svg{display:block;width:100%;height:auto;min-width:560px}
.clin-scroll{overflow-x:auto}
.clin-tbl{width:100%;border-collapse:collapse;font-size:14.5px}
.clin-tbl th,.clin-tbl td{padding:9px 12px;text-align:start;border-bottom:1px solid var(--line);vertical-align:top}
.clin-tbl thead th{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
.clin-tbl tbody th{font-weight:700;color:var(--ink)}
.clin-tbl td.flag{color:#e0483f;background:rgba(244,80,80,.1);font-weight:600}
.clin-tbl .grp{background:rgba(127,127,127,.14);font-weight:700;color:var(--ink)}
.clin-note{margin-top:12px;font-size:13.5px;line-height:1.55;color:var(--mut)}
.closing{text-align:center}
.thanks{font-family:var(--script);font-size:clamp(46px,9vw,110px);color:var(--ink);z-index:2}
.genby{margin-top:18px;color:var(--mut);letter-spacing:.24em;text-transform:uppercase;font-size:12px;z-index:2}
.cclogo{height:54px;margin-top:14px;z-index:2;position:relative}
.nav{position:fixed;right:26px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:14px;z-index:50}
.dot{width:11px;height:11px;border-radius:50%;border:1px solid var(--mut);background:transparent;cursor:pointer;padding:0;transition:.25s}
.dot.on{background:var(--a);border-color:var(--a);box-shadow:0 0 14px var(--a);transform:scale(1.25)}
.prog{position:fixed;top:0;left:0;height:3px;background:linear-gradient(90deg,var(--a),var(--gold));z-index:60;width:0;transition:width .2s}
.brand{position:fixed;top:16px;left:22px;z-index:50;display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.brand span{font-size:9px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut)}
.brand img{height:24px;display:block}
.presenter{position:fixed;top:16px;right:26px;z-index:50;text-align:right;max-width:40vw}
.presenter span{display:block;font-size:9px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut)}
.presenter b{font-size:14px;color:var(--ink);font-weight:700;line-height:1.15;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pres{margin-top:16px;font-size:14px;letter-spacing:.04em;color:var(--mut)}
.pres span{text-transform:uppercase;font-size:11px;letter-spacing:.2em;color:var(--a)}
.pres b{color:var(--ink);font-weight:700}
.presedby{margin-top:14px;color:var(--ink);font-size:clamp(16px,2vw,22px);font-weight:600;z-index:2}
.presedby span{color:var(--a);font-size:.7em;text-transform:uppercase;letter-spacing:.2em;display:block;margin-bottom:2px;font-weight:700}
.reveal{opacity:0;transform:translateY(26px);transition:opacity .8s cubic-bezier(.2,.7,.2,1),transform .8s cubic-bezier(.2,.7,.2,1)}
.reveal[data-d="1"]{transition-delay:.08s}.reveal[data-d="2"]{transition-delay:.16s}.reveal[data-d="3"]{transition-delay:.24s}.reveal[data-d="4"]{transition-delay:.32s}.reveal[data-d="5"]{transition-delay:.4s}
.sec.in .reveal{opacity:1;transform:none}
.card,.colcard,.planrow,.tstep{opacity:0;transform:translateY(24px);transition:.6s cubic-bezier(.2,.7,.2,1)}
.sec.in .card,.sec.in .colcard,.sec.in .planrow,.sec.in .tstep{opacity:1;transform:none;transition-delay:calc(var(--i,0)*.08s + .1s)}
.lb{position:fixed;inset:0;background:rgba(3,6,10,.94);display:none;align-items:center;justify-content:center;z-index:100;backdrop-filter:blur(6px)}
.lb.on{display:flex}
.lb-stage{position:relative;margin:auto;touch-action:none;line-height:0}
.lb-stage img{display:block;max-width:94vw;max-height:82vh;border-radius:10px;box-shadow:0 30px 100px rgba(0,0,0,.7)}
.lb-stage canvas{position:absolute;top:0;left:0;width:100%;height:100%;touch-action:none;border-radius:10px}
#lbLaser{pointer-events:none}
.lb-tools{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:flex;gap:7px;align-items:center;background:rgba(16,22,30,.92);border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:7px 9px;z-index:110;backdrop-filter:blur(10px);flex-wrap:wrap;justify-content:center;max-width:96vw}
.lb-tools .lt{min-width:38px;height:38px;border-radius:9px;border:1px solid transparent;background:transparent;color:#eaf1f8;font-size:17px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-family:inherit;padding:0 6px}
.lb-tools .lt.on{background:#14b8a6;color:#04201f}
.lb-tools .lc{width:24px;height:24px;border-radius:50%;border:2px solid rgba(255,255,255,.35);cursor:pointer;padding:0}
.lb-tools .lc.on{border-color:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.25)}
.lt-sep{width:1px;height:26px;background:rgba(255,255,255,.16);margin:0 2px}
.lb-hint2{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);color:rgba(255,255,255,.5);font-size:12px;letter-spacing:.08em;z-index:110;text-align:center;padding:0 10px}
@media(max-width:640px){.planrow{grid-template-columns:1fr}.tstep{grid-template-columns:48px 1fr}.tnum{width:48px;height:48px;font-size:18px}.nav{right:12px}}
/* ===== MOTION / LAYOUT MODES ===== */
/* Slides — horizontal deck; native horizontal scroll-snap */
.m-slides .scroller{display:flex;flex-direction:row;height:100vh;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-behavior:smooth}
.m-slides .sec{min-width:100vw;width:100vw;height:100vh;min-height:100vh;scroll-snap-align:start;overflow-y:auto}
.m-slides .scrollcue{display:none}
.m-slides .reveal{transform:translateX(40px)}
.m-slides .sec.in .reveal{transform:none}
/* Cinematic — one at a time, cross-fade + scale, contents un-blur */
.m-cinematic .scroller{height:100vh;overflow:hidden;position:relative}
.m-cinematic .sec{position:absolute;inset:0;opacity:0;transform:scale(1.06);transition:opacity .9s ease,transform 1.2s cubic-bezier(.2,.7,.2,1);pointer-events:none;overflow-y:auto}
.m-cinematic .sec.active{opacity:1;transform:none;pointer-events:auto}
.m-cinematic .scrollcue{display:none}
.m-cinematic .reveal{transform:none;filter:blur(16px)}
.m-cinematic .sec.in .reveal{filter:blur(0)}
.m-cinematic .glow{opacity:.72}
/* Kinetic — zoom-in reveals, drifting glows, sharper geometry */
.m-kinetic .reveal{opacity:0;transform:scale(.84) translateY(32px);transition:.9s cubic-bezier(.2,.85,.2,1)}
.m-kinetic .sec.in .reveal{opacity:1;transform:none}
.m-kinetic .card,.m-kinetic .colcard,.m-kinetic .planrow,.m-kinetic .tstep{transform:scale(.88)}
.m-kinetic .sec.in .card,.m-kinetic .sec.in .colcard,.m-kinetic .sec.in .planrow,.m-kinetic .sec.in .tstep{transform:none}
.m-kinetic .colcard,.m-kinetic .tbody,.m-kinetic .planrow,.m-kinetic .card,.m-kinetic .ba-slider,.m-kinetic .hero-img img,.m-kinetic .chip{border-radius:5px}
.m-kinetic .glow{animation:drift 13s ease-in-out infinite alternate}
@keyframes drift{0%{transform:translate(0,0) scale(1)}100%{transform:translate(7vw,5vh) scale(1.18)}}
/* Parallax — vertical scroll with layered depth (glows/hero drift via JS) */
.m-parallax .reveal{opacity:0;transform:translateY(30px)}
.m-parallax .sec.in .reveal{opacity:1;transform:none}
/* Reveal — content wipes in left-to-right */
.m-reveal .reveal{opacity:1;transform:none;clip-path:inset(0 100% 0 0);transition:clip-path 1s cubic-bezier(.7,0,.2,1)}
.m-reveal .sec.in .reveal{clip-path:inset(0 0 0 0)}
.m-reveal .card,.m-reveal .colcard,.m-reveal .planrow,.m-reveal .tstep{clip-path:inset(0 100% 0 0);opacity:1;transform:none;transition:clip-path .7s cubic-bezier(.7,0,.2,1)}
.m-reveal .sec.in .card,.m-reveal .sec.in .colcard,.m-reveal .sec.in .planrow,.m-reveal .sec.in .tstep{clip-path:inset(0 0 0 0)}
/* Rise — content lifts up from below with a soft spring */
.m-rise .reveal{opacity:0;transform:translateY(54px);transition:.8s cubic-bezier(.16,.84,.28,1)}
.m-rise .sec.in .reveal{opacity:1;transform:none}
/* Tilt — content flips in on a subtle 3D hinge */
.m-tilt .sec{perspective:1200px}
.m-tilt .reveal{opacity:0;transform:rotateX(12deg) translateY(40px);transform-origin:top center;transition:.85s cubic-bezier(.2,.8,.2,1)}
.m-tilt .sec.in .reveal{opacity:1;transform:none}
/* ===== LAYOUT ARRANGEMENTS — how content is composed inside each section ===== */
/* Editorial — magazine: fewer/larger columns, borderless accent blocks, huge titles */
.arr-editorial .stitle{font-size:clamp(34px,7vw,86px);margin-bottom:5vh}
.arr-editorial .colgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:30px}
.arr-editorial .colcard{background:transparent;border:0;border-top:2px solid var(--a);border-radius:0;padding:16px 2px 6px;backdrop-filter:none}
.arr-editorial .colcard h3{border:0;padding-bottom:6px;color:var(--ink);font-size:16px}
.arr-editorial .colcard li{font-size:16.5px}
.arr-editorial .grid{grid-template-columns:repeat(2,1fr);gap:22px}
.arr-editorial .planrow{background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:18px 2px;backdrop-filter:none}
.arr-editorial .tbody{background:transparent;border:0;border-left:3px solid var(--a);border-radius:0;backdrop-filter:none}
.arr-editorial .timeline{gap:24px}
/* Panel — split: section title pinned left, content on the right */
.arr-panel .sec.cols,.arr-panel .sec.plan,.arr-panel .sec.steps,.arr-panel .sec.gal{display:grid;grid-template-columns:31% 1fr;align-content:safe center;column-gap:5vw;padding:8vh 6vw}
.arr-panel .sec.cols>.stitle,.arr-panel .sec.plan>.stitle,.arr-panel .sec.steps>.stitle,.arr-panel .sec.gal>.stitle{grid-column:1;grid-row:1;text-align:left;align-self:center;margin:0;font-size:clamp(28px,3.6vw,54px)}
.arr-panel .sec.cols>.colgrid,.arr-panel .sec.plan>.planlist,.arr-panel .sec.steps>.timeline,.arr-panel .sec.gal>.grid{grid-column:2;grid-row:1;width:auto;max-width:none;margin:0}
.arr-panel .colgrid{grid-template-columns:1fr 1fr}
@media(max-width:820px){.arr-panel .sec.cols,.arr-panel .sec.plan,.arr-panel .sec.steps,.arr-panel .sec.gal{grid-template-columns:1fr}.arr-panel .sec.cols>.stitle,.arr-panel .sec.plan>.stitle,.arr-panel .sec.steps>.stitle,.arr-panel .sec.gal>.stitle{grid-row:auto;margin-bottom:4vh}.arr-panel .sec>[class$="grid"],.arr-panel .planlist,.arr-panel .timeline{grid-column:1}}
/* Minimal — centered single column, borderless, airy */
.arr-minimal .colgrid{grid-template-columns:repeat(auto-fit,minmax(220px,1fr));max-width:840px}
.arr-minimal .grid{grid-template-columns:repeat(auto-fit,minmax(230px,1fr));max-width:900px}
.arr-minimal .planlist,.arr-minimal .timeline{max-width:680px}
.arr-minimal .colcard,.arr-minimal .tbody{background:transparent;border:0;box-shadow:none;backdrop-filter:none;text-align:center}
.arr-minimal .colcard h3{border:0}
.arr-minimal .colcard li{list-style:none}
.arr-minimal .colcard li:before{display:none}
.arr-minimal .planrow{background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;backdrop-filter:none;grid-template-columns:1fr;text-align:center;gap:6px}
.arr-minimal .pl-v{justify-items:center}
.arr-minimal .stitle{margin-bottom:8vh}
/* Compact — dense, business-like: more columns, tighter */
.arr-compact .stitle{font-size:clamp(24px,3.6vw,46px);margin-bottom:4vh}
.arr-compact .colgrid{grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.arr-compact .colcard{padding:16px 16px}
.arr-compact .colcard li{font-size:14px;padding:6px 0 6px 18px}
.arr-compact .grid{grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px}
.arr-compact .planrow{padding:12px 18px}
.arr-compact .tbody{padding:12px 16px}
.arr-compact .planlist,.arr-compact .timeline{gap:9px}
/* Spotlight — giant centered title, single centered column, dramatic */
.arr-spotlight .sec{align-items:center}
.arr-spotlight .stitle{text-align:center;font-size:clamp(40px,8.5vw,110px);margin-bottom:7vh}
.arr-spotlight .colgrid{grid-template-columns:repeat(auto-fit,minmax(240px,1fr));max-width:960px;margin-left:auto;margin-right:auto}
.arr-spotlight .grid{grid-template-columns:repeat(auto-fit,minmax(240px,1fr));max-width:960px;margin-left:auto;margin-right:auto}
.arr-spotlight .planlist,.arr-spotlight .timeline{max-width:720px;margin-left:auto;margin-right:auto}
.arr-spotlight .colcard{text-align:center}
.arr-spotlight .colcard li{padding-left:0;list-style:none}
.arr-spotlight .colcard li:before{display:none}
.arr-spotlight .colcard h3{border-bottom:0}
/* Stack — bold single-column rows with a heavy accent edge */
.arr-stack .colgrid{grid-template-columns:1fr;gap:14px;max-width:900px}
.arr-stack .colcard{border:0;border-left:4px solid var(--a);border-radius:0 12px 12px 0;background:color-mix(in srgb,var(--a) 8%,transparent);padding:20px 22px}
.arr-stack .grid{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.arr-stack .planlist,.arr-stack .timeline{max-width:840px}
.arr-stack .planrow{border-left:4px solid var(--a);border-radius:0 10px 10px 0}
.arr-stack .stitle{font-size:clamp(30px,5vw,66px);margin-bottom:5vh}
/* Wide — full-bleed, edge-to-edge columns for big screens */
.arr-wide .sec{padding-left:4vw;padding-right:4vw}
.arr-wide .colgrid{grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:26px;max-width:1400px;width:100%}
.arr-wide .grid{grid-template-columns:repeat(auto-fit,minmax(320px,1fr));max-width:1500px;width:100%}
.arr-wide .planlist,.arr-wide .timeline{max-width:1200px;width:100%}
.arr-wide .stitle{font-size:clamp(30px,6vw,80px)}
/* ===== BACKGROUND TEXTURES ===== */
body.bgfx-dots{background-image:radial-gradient(var(--line) 1.2px,transparent 1.2px);background-size:26px 26px}
body.bgfx-grid{background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:48px 48px}
body.bgfx-diagonal{background-image:repeating-linear-gradient(45deg,var(--line) 0 1px,transparent 1px 26px)}
body.bgfx-mesh{background-image:radial-gradient(at 16% 20%, color-mix(in srgb,var(--a) 20%,transparent), transparent 42%),radial-gradient(at 84% 74%, color-mix(in srgb,var(--gold) 16%,transparent), transparent 46%),radial-gradient(at 60% 10%, color-mix(in srgb,var(--a2) 12%,transparent), transparent 40%)}
body.bgfx-vignette{background-image:radial-gradient(ellipse 120% 82% at 50% 42%, transparent 44%, rgba(0,0,0,.5) 100%)}
body.light.bgfx-vignette{background-image:radial-gradient(ellipse 120% 82% at 50% 42%, transparent 46%, rgba(0,0,0,.14) 100%)}
body.bgfx-glow{background-image:radial-gradient(at 18% 22%, color-mix(in srgb,var(--a) 26%,transparent), transparent 44%),radial-gradient(at 82% 80%, color-mix(in srgb,var(--a2) 18%,transparent), transparent 48%)}
body.bgfx-rays{background-image:repeating-conic-gradient(from 0deg at 50% 46%, color-mix(in srgb,var(--a) 7%,transparent) 0deg 5deg, transparent 5deg 10deg)}
/* export styles */
.clinic{display:flex;align-items:center;gap:8px;margin-bottom:6px;max-width:44vw}
.clinic b{font-size:13px;color:var(--ink);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cl-logo{height:34px;width:auto;max-width:120px;object-fit:contain;background:#fff;border-radius:8px;padding:3px;display:block}
.cl-closing{display:flex;flex-direction:column;align-items:center;gap:8px;margin-top:18px}
.cl-closing .cl-logo{height:72px;max-width:220px;padding:6px;border-radius:12px}
.cl-closing b{font-size:clamp(18px,2.2vw,26px);color:var(--ink);font-weight:700}
.simple-list{list-style:none;width:min(92vw,820px);z-index:2;display:flex;flex-direction:column;gap:14px}
.simple-list li{position:relative;padding:18px 24px 18px 58px;border-radius:18px;background:var(--card);border:1px solid var(--line);font-size:clamp(18px,2.4vw,26px);line-height:1.3;color:var(--ink)}
.simple-list li:before{content:'';position:absolute;left:24px;top:50%;width:14px;height:14px;margin-top:-7px;border-radius:50%;background:var(--a)}
.patient .stitle{font-size:clamp(34px,6vw,72px)}
.secnum{font-variant-numeric:tabular-nums;margin-right:.35em;color:var(--a)}
.journal .stitle{text-transform:none;letter-spacing:0;text-align:left;width:min(94vw,1000px);border-bottom:1px solid var(--line);padding-bottom:.3em;font-size:clamp(26px,3.6vw,44px)}
.journal .sec{align-items:flex-start}
.journal .closing{align-items:center}
.journal .card{aspect-ratio:auto;overflow:visible;border:0;background:none;cursor:zoom-in}
.journal .card img{height:auto;aspect-ratio:4/3;border:1px solid var(--line);border-radius:4px}
.journal .card figcaption{position:static;background:none;color:var(--ink);font-weight:400;font-style:italic;font-size:14px;padding:8px 2px 0}
.reflist{width:min(94vw,1000px);z-index:2;display:flex;flex-direction:column;gap:12px;list-style:none;color:var(--ink);font-size:clamp(14px,1.6vw,18px);line-height:1.5}
body.frames-thin .card,body.frames-thin .hero-img img,body.frames-thin .ba-slider,body.frames-thin .hs{border:1px solid rgba(255,255,255,.6);border-radius:4px}
body.frames-thin .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))}
body.bgfx-carbon{background-image:linear-gradient(45deg,var(--line) 0 1px,transparent 1px 10px),linear-gradient(-45deg,var(--line) 0 1px,transparent 1px 10px)}
</style></head>
<body class="${LIGHT?'light':''} ${JOURNAL?'journal':''} ${PATIENT?'patient':''} ${FRAMES?'frames-'+FRAMES:''} m-${data.motion||'flow'} al-${ALIGN} ${PRE} ${CAPS} arr-${data.arrange||'cards'} bgfx-${data.bgfx||'plain'}">
<div class="prog" id="prog"></div>
<div class="brand">${clinicBlock('clinic')}<span>Generated by</span><img src="${data.logo||''}" alt="CaseCapture"></div>
${data.doctor?`<div class="presenter"><span>Presented by</span><b>${esc(data.doctor)}</b></div>`:''}
<nav class="nav" id="nav">${navDots}</nav>
<div class="scroller" id="scroller">
${sections.join('\n')}
</div>
<div class="lb" id="lb">
  <div class="lb-tools" id="lbTools">
    <button class="lt on" data-tool="pen" title="Pen — draw &amp; write">&#9998;</button>
    <button class="lt" data-tool="hi" title="Highlighter">&#9639;</button>
    <button class="lt" data-tool="laser" title="Laser pointer">&#9673;</button>
    <span class="lt-sep"></span>
    <button class="lc on" data-col="#ff3b3b" style="background:#ff3b3b"></button>
    <button class="lc" data-col="#ffd400" style="background:#ffd400"></button>
    <button class="lc" data-col="#22d3ee" style="background:#22d3ee"></button>
    <button class="lc" data-col="#ffffff" style="background:#fff"></button>
    <span class="lt-sep"></span>
    <button class="lt" id="lbUndo" title="Undo">&#8630;</button>
    <button class="lt" id="lbClear" title="Clear all">&#128465;</button>
    <button class="lt" id="lbClose" title="Close">&#10005;</button>
  </div>
  <div class="lb-stage" id="lbStage"><img id="lbimg" alt=""><canvas id="lbInk"></canvas><canvas id="lbLaser"></canvas></div>
  <div class="lb-hint2">Pen / highlighter to annotate &middot; Laser to point &middot; works with stylus &amp; touch</div>
</div>
<script>
(function(){
  var scroller=document.getElementById('scroller');
  var secs=[].slice.call(document.querySelectorAll('.sec'));
  var dots=[].slice.call(document.querySelectorAll('.dot'));
  var prog=document.getElementById('prog');
  var mode=(document.body.className.match(/m-([a-z]+)/)||[])[1]||'flow';
  var cur=0;
  function setDots(i){ dots.forEach(function(d,di){d.classList.toggle('on',di===i);}); }
  function setProg(i){ prog.style.width=(secs.length>1?100*i/(secs.length-1):100)+'%'; }
  function reveal(i){ if(secs[i]) secs[i].classList.add('in'); }
  function goTo(i){ i=Math.max(0,Math.min(secs.length-1,i)); cur=i; setDots(i);
    if(mode==='cinematic'){ secs.forEach(function(s,j){s.classList.toggle('active',j===i);}); reveal(i); setProg(i); }
    else { secs[i].scrollIntoView({behavior:'smooth',block:'start',inline:'start'}); }
  }
  if(mode!=='cinematic'){
    var io=new IntersectionObserver(function(es){es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); cur=secs.indexOf(e.target); setDots(cur); } });},{root:scroller,threshold:.5});
    secs.forEach(function(s){io.observe(s);});
    scroller.addEventListener('scroll',function(){ var mx,v; if(mode==='slides'){mx=scroller.scrollWidth-scroller.clientWidth;v=scroller.scrollLeft;}else{mx=scroller.scrollHeight-scroller.clientHeight;v=scroller.scrollTop;} prog.style.width=(mx?100*v/mx:0)+'%'; });
    if(mode==='slides'){ scroller.addEventListener('wheel',function(e){ if(Math.abs(e.deltaY)>Math.abs(e.deltaX)){ e.preventDefault(); scroller.scrollLeft+=e.deltaY; } },{passive:false}); }
    if(mode==='parallax'){ scroller.addEventListener('scroll',function(){ var vh=scroller.clientHeight||1,t=scroller.scrollTop; secs.forEach(function(s){ var fr=(s.offsetTop-t)/vh; var gs=s.querySelectorAll('.glow'); for(var i=0;i<gs.length;i++){ gs[i].style.transform='translateY('+(fr*(i?70:120))+'px)'; } var hi=s.querySelector('.hero-img img'); if(hi) hi.style.transform='translateY('+(fr*40)+'px)'; }); },{passive:true}); }
  } else {
    setTimeout(function(){ goTo(0); },30);
    var sx=0,sy=0;
    scroller.addEventListener('touchstart',function(e){sx=e.touches[0].clientX;sy=e.touches[0].clientY;},{passive:true});
    scroller.addEventListener('touchend',function(e){var dx=e.changedTouches[0].clientX-sx,dy=e.changedTouches[0].clientY-sy,ax=Math.abs(dx),ay=Math.abs(dy); if(Math.max(ax,ay)>50){ var d=ax>ay?dx:dy; goTo(cur+(d<0?1:-1)); }},{passive:true});
    var wlock=false;
    scroller.addEventListener('wheel',function(e){ e.preventDefault(); if(wlock)return; wlock=true; setTimeout(function(){wlock=false;},720); goTo(cur+(((e.deltaY||e.deltaX)>0)?1:-1)); },{passive:false});
  }
  dots.forEach(function(d){d.onclick=function(){goTo(+d.dataset.i);};});
  document.addEventListener('keydown',function(e){ if(window.__lbOpen&&window.__lbOpen()){ if(e.key==='Escape'&&window.__lbClose)window.__lbClose(); return; } if(e.key==='ArrowDown'||e.key==='ArrowRight'||e.key==='PageDown'||e.key===' '){e.preventDefault();goTo(cur+1);} else if(e.key==='ArrowUp'||e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();goTo(cur-1);} });
  var lb=document.getElementById('lb'),lbimg=document.getElementById('lbimg'),stage=document.getElementById('lbStage');
  var ink=document.getElementById('lbInk'),laser=document.getElementById('lbLaser');
  var inkCtx=ink.getContext('2d'),laserCtx=laser.getContext('2d');
  var tool='pen',color='#ff3b3b',drawing=false,lx=0,ly=0,undoStack=[],laserPts=[],rafOn=false;
  function pos(e){var r=ink.getBoundingClientRect();return {x:(e.clientX-r.left)*ink.width/(r.width||1),y:(e.clientY-r.top)*ink.height/(r.height||1)};}
  function hexA(hx,a){var n=parseInt(hx.slice(1),16);return 'rgba('+((n>>16)&255)+','+((n>>8)&255)+','+(n&255)+','+a+')';}
  function sizeCanvas(){var r=stage.getBoundingClientRect();[ink,laser].forEach(function(cv){cv.width=Math.max(1,Math.round(r.width));cv.height=Math.max(1,Math.round(r.height));});}
  function clearInk(){inkCtx.clearRect(0,0,ink.width,ink.height);undoStack=[];}
  function pushUndo(){try{undoStack.push(inkCtx.getImageData(0,0,ink.width,ink.height));if(undoStack.length>25)undoStack.shift();}catch(e){}}
  function seg(x0,y0,x1,y1,e){inkCtx.lineCap='round';inkCtx.lineJoin='round';
    if(tool==='hi'){inkCtx.strokeStyle=hexA(color,.3);inkCtx.lineWidth=20;}
    else{var pr=(e&&e.pointerType==='pen'&&e.pressure)?e.pressure:0.5;inkCtx.strokeStyle=color;inkCtx.lineWidth=2.4+pr*5;}
    inkCtx.beginPath();inkCtx.moveTo(x0,y0);inkCtx.lineTo(x1,y1);inkCtx.stroke();}
  function laserLoop(){ if(!lb.classList.contains('on')){rafOn=false;return;}
    var now=performance.now();laserCtx.clearRect(0,0,laser.width,laser.height);
    laserPts=laserPts.filter(function(p){return now-p.t<650;});
    for(var i=0;i<laserPts.length;i++){var p=laserPts[i],a=1-(now-p.t)/650;laserCtx.beginPath();laserCtx.arc(p.x,p.y,3,0,6.29);laserCtx.fillStyle='rgba(255,40,40,'+(a*0.45)+')';laserCtx.fill();}
    if(laserPts.length){var L=laserPts[laserPts.length-1],g=laserCtx.createRadialGradient(L.x,L.y,0,L.x,L.y,18);g.addColorStop(0,'rgba(255,70,70,.95)');g.addColorStop(1,'rgba(255,0,0,0)');laserCtx.fillStyle=g;laserCtx.beginPath();laserCtx.arc(L.x,L.y,18,0,6.29);laserCtx.fill();}
    requestAnimationFrame(laserLoop);}
  function openLB(src){ lbimg.src=src; lb.classList.add('on'); laserPts=[];
    var setup=function(){sizeCanvas();clearInk();};
    if(lbimg.complete&&lbimg.naturalWidth){setTimeout(setup,20);} else {lbimg.onload=function(){setTimeout(setup,10);};}
    if(!rafOn){rafOn=true;requestAnimationFrame(laserLoop);} }
  function closeLB(){ lb.classList.remove('on'); lbimg.src=''; clearInk(); laserCtx.clearRect(0,0,laser.width,laser.height); laserPts=[]; }
  window.__lbClose=closeLB; window.__lbOpen=function(){return lb.classList.contains('on');};
  [].slice.call(document.querySelectorAll('.card,.hs,.hero-img img')).forEach(function(c){c.style.cursor='zoom-in';c.addEventListener('click',function(){var s=c.dataset.src||(c.tagName==='IMG'?c.getAttribute('src'):null);if(s)openLB(s);});});
  var tools=document.getElementById('lbTools');
  [].slice.call(tools.querySelectorAll('[data-tool]')).forEach(function(bn){bn.onclick=function(){tool=bn.getAttribute('data-tool');[].slice.call(tools.querySelectorAll('[data-tool]')).forEach(function(x){x.classList.toggle('on',x===bn);});};});
  [].slice.call(tools.querySelectorAll('[data-col]')).forEach(function(bn){bn.onclick=function(){color=bn.getAttribute('data-col');[].slice.call(tools.querySelectorAll('[data-col]')).forEach(function(x){x.classList.toggle('on',x===bn);});};});
  document.getElementById('lbUndo').onclick=function(){if(undoStack.length){inkCtx.putImageData(undoStack.pop(),0,0);}};
  document.getElementById('lbClear').onclick=function(){clearInk();};
  document.getElementById('lbClose').onclick=function(){closeLB();};
  lb.addEventListener('click',function(e){if(e.target===lb)closeLB();});
  stage.addEventListener('pointerdown',function(e){ if(!lb.classList.contains('on'))return; var p=pos(e);
    if(tool==='laser'){laserPts.push({x:p.x,y:p.y,t:performance.now()});return;}
    drawing=true;pushUndo();lx=p.x;ly=p.y;seg(p.x,p.y,p.x+0.01,p.y+0.01,e);e.preventDefault();},{passive:false});
  stage.addEventListener('pointermove',function(e){ if(!lb.classList.contains('on'))return; var p=pos(e);
    if(tool==='laser'){laserPts.push({x:p.x,y:p.y,t:performance.now()});return;}
    if(!drawing)return;seg(lx,ly,p.x,p.y,e);lx=p.x;ly=p.y;e.preventDefault();},{passive:false});
  stage.addEventListener('pointerup',function(){drawing=false;});
  stage.addEventListener('pointercancel',function(){drawing=false;});
  window.addEventListener('resize',function(){if(lb.classList.contains('on'))sizeCanvas();});
  [].forEach.call(document.querySelectorAll('.ba-slider'),function(bs){
    var bw=bs.querySelector('.ba-before-wrap'),bimg=bs.querySelector('.ba-before'),h=bs.querySelector('.ba-handle');
    function syncW(){var r=bs.getBoundingClientRect();bimg.style.width=r.width+'px';bimg.style.height=r.height+'px';}
    function set(px){var r=bs.getBoundingClientRect();var p=Math.max(0,Math.min(1,(px-r.left)/r.width));bw.style.width=(p*100)+'%';h.style.left=(p*100)+'%';syncW();}
    syncW();window.addEventListener('resize',syncW);
    [].forEach.call(bs.querySelectorAll('img'),function(im){ if(im.complete) syncW(); else im.addEventListener('load',syncW); });
    var drag=false;
    bs.addEventListener('mousedown',function(e){drag=true;set(e.clientX);});
    window.addEventListener('mousemove',function(e){if(drag)set(e.clientX);});
    window.addEventListener('mouseup',function(){drag=false;});
    bs.addEventListener('touchstart',function(e){drag=true;set(e.touches[0].clientX);},{passive:true});
    bs.addEventListener('touchmove',function(e){if(drag)set(e.touches[0].clientX);},{passive:true});
    bs.addEventListener('touchend',function(){drag=false;});
  });
})();
<\/script>
</body></html>`;
}

