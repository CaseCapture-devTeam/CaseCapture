// @ts-nocheck — template ported from the v1 prototype; typed wrapper lives in ./index.ts
import { esc } from '@/lib/text';
import { deckLabels } from '../labels';
import { bestOn } from '../looks/color';
import { lightboxMathSource } from './lightboxZoom';
import { FIT_CSS } from './fitCss';
import { WIDE_CSS } from './wideCss';
import { EDIT_CSS, EDIT_ICONS, EDIT_SCRIPT } from './editable';

/** Arabic-capable system faces, in the order a phone or a laptop is likely to have them (nothing is embedded). */
export const ARABIC_STACK = "'IBM Plex Sans Arabic','Segoe UI','SF Arabic','Noto Sans Arabic','Geeza Pro','Tahoma','Arial'";

/**
 * The interactive case page: ONE self-contained HTML file.
 *
 * - Without JavaScript (iOS Quick Look, mail/chat previews, Drive preview) `<html class="no-js">` stays: everything is visible and
 *   reads as one long page. Everything "hidden until revealed" is scoped under `.js`, which the first line of the script sets.
 * - Right-to-left pages (Arabic) use logical CSS properties throughout (inline-start/end), so the layout mirrors by itself.
 * - Every picture's base64 is written once: the best-placed `<img>` carries it, the other places carry `data-ref` and the script
 *   hands them the same string (so a page with 30 photos is not 3x its size).
 * - Print shows everything in flow on white.
 * The script is plain ES5 and the page asks for nothing from the network.
 */
export function buildCaseHTML(data: any): string {
  const A=data.a||data.accent||'14B8A6', AD=data.ad||data.accentD||'0F766E', A2=data.a2||data.accent2||'5EEAD4', GOLD=data.gold||'C9A24B';
  const BG=data.bg||'070B10', INK=data.ink||'EAF1F8', MUT=data.mut||'8397AB';
  const CARD=data.card||'rgba(255,255,255,.045)', LINE=data.line||'rgba(255,255,255,.09)';
  const NF=data.nameFrom||'#ffffff', NT=data.nameTo||'#9fb6c9';
  const RTL=!!data.rtl;
  // A page that exists in both languages (the link pages, see langPair.ts) is built twice with the SAME fonts, so its styles and script are identical in both and the second copy can refer to the first.
  const BIL=!!data.bilingual;
  const LANG=data.lang||(RTL?'ar':'en');
  const WL=data.web||deckLabels('en').web;
  const BASEFONT=data.font||"-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const FONT=(RTL||BIL)?(BASEFONT+','+ARABIC_STACK):BASEFONT;
  const LATIN_SCRIPT=data.script||"'Snell Roundhand','Segoe Script','Brush Script MT',cursive";
  const SCRIPT=BIL?LATIN_SCRIPT.replace(/,\s*cursive\s*$/,','+ARABIC_STACK+',cursive'):RTL?ARABIC_STACK+',sans-serif':LATIN_SCRIPT;
  const LIGHT=!!data.light;
  const ALIGN=data.align||'center', CAPS=data.caps?'caps':'', PRE='pre-'+(data.pre||'script'), TW=data.tw||800;
  const TFD=data.titleFontData||'', TFF=data.titleFontFmt||'truetype', TFB=data.titleFontFallback||'';
  // the embedded display face only has Latin letters: Arabic text falls through to the system faces after it
  const TITLEFONT = TFD ? ("'CCTitle',"+((RTL||BIL)?ARABIC_STACK+',':'')+(TFB&&TFB!=='inherit'?TFB:'sans-serif')) : 'var(--font)';
  const FONTFACE = TFD ? ("@font-face{font-family:'CCTitle';src:url("+TFD+") format('"+TFF+"');font-display:swap}") : '';
  const P=x=>'#'+x;
  const ONA=data.ona?'#'+String(data.ona).replace('#',''):'#fff';
  // The accent colours at a few strengths, worked out here: older viewers know no color-mix(), and these need no fallback at all.
  const rgba=(hex,al)=>{const h=String(hex).replace('#','');if(!/^[0-9a-fA-F]{6}$/.test(h))return 'rgba(127,127,127,'+al+')';return 'rgba('+parseInt(h.slice(0,2),16)+','+parseInt(h.slice(2,4),16)+','+parseInt(h.slice(4,6),16)+','+al+')';};
  // Export styles: journal numbers its sections and figures, patient-friendly drops the "Clinical/The/Treatment" lead words.
  const JOURNAL=!!data.journal, PATIENT=!!data.patientLook, FRAMES=data.frames||'';
  let secNo=0, figNo=0;
  const ttl=(pre,text,full)=>JOURNAL?`<span class="secnum">${++secNo}.</span> ${esc(full||text)}`:(PATIENT||!pre?esc(full||text):`<span class="pre">${esc(pre)}</span> ${esc(text)}`);
  const figCap=(label)=>JOURNAL?esc((data.figureWord||'Figure')+' '+(++figNo)+'. '+(label||'')):esc(label||'');
  // EDITABLE MODE (the page the "link for another app" shows): small buttons that ask the page around it to change the case. Absent in every other page, which is then exactly what it was.
  const ED=(data.edit&&data.edit.on)?data.edit:null;
  const edBtn=(action,label,attrs)=>`<button type="button" class="ed-b ed-${action}" data-ed="${action}" ${attrs} aria-label="${esc(label)}">${EDIT_ICONS[action]}</button>`;
  const clinicName=(data.clinicName||'').trim(), clinicLogo=data.clinicLogo||'';
  const clinicBlock=(cls)=>(clinicName||clinicLogo)?`<div class="${cls}">${clinicLogo?`<img class="cl-logo" src="${clinicLogo}" alt="">`:''}${clinicName?`<b>${esc(clinicName)}</b>`:''}</div>`:'';

  // Pictures: every place that shows one asks for a marker; at the end the best-placed use of each picture carries its data
  // and the others carry a reference to it (see the header comment).
  const uses=[]; // { src, prio }
  const ph=(src,prio,attrs)=>{uses.push({src,prio,attrs:attrs||''});return '@@PH'+(uses.length-1)+'@@';};
  const phClass=(...ids)=>'@@PC'+ids.join(',')+'@@';
  // The viewer's order (see export/html/viewerOrder.ts): every element that opens a picture carries its number and its category's name, the same on every element
  // that shows the same picture. A page without them (an older file) is walked in the order it is printed.
  const lbAttr=(o)=>(o&&typeof o.lb==='number')?' data-lb="'+o.lb+'" data-lbc="'+esc(o.lbc||'')+'"':'';

  const findings=(data.findings||[]).filter(f=>f.text);
  const gallery=(data.gallery||[]).filter(g=>g.src);
  const beforeArr = Array.isArray(data.before)?data.before.filter(x=>x&&x.src):((data.before&&data.before.src)?[data.before]:[]);
  const afterArr = Array.isArray(data.after)?data.after.filter(x=>x&&x.src):((data.after&&data.after.src)?[data.after]:[]);
  const hasBA = beforeArr.length && afterArr.length;
  const sections=[];
  const during=((data.during&&data.during.photos)||[]).filter(g=>g.src);
  const finalP=((data.final&&data.final.photos)||[]).filter(g=>g.src);
  // headed: a small heading opens each category (the case documentation holds several; the other galleries are one category and their section title says it)
  const gallerySection=(title,pre,items,headed)=>`
    <section class="sec gal" data-name="${esc(title)}">
      <h2 class="stitle reveal">${ttl(pre,title)}</h2>
      <div class="grid reveal" data-d="1">
        ${items.map((g,i)=>{const id=uses.length;const head=headed&&g.label&&(i===0||items[i-1].label!==g.label)?`<h4 class="galcat" dir="auto">${esc(g.label)}</h4>`:'';return `${head}<figure class="card${phClass(id)}"${lbAttr(g)} style="--i:${i}">${ph(g.src,0,'alt="'+esc(g.label||'')+'"')}<figcaption>${figCap(g.label)}</figcaption></figure>`;}).join('')}
      </div>
    </section>`;

  // 1) HERO — patient + optional hero photo (beside the name) + cover-strip highlights
  const heroImg=data.hero&&data.hero.img;
  const strip=((data.hero&&data.hero.strip)||[]).map(s=>typeof s==='string'?{src:s}:s).filter(s=>s&&s.src);
  const ageW=data.ageWord||'Age', dobW=data.dobWord||'DOB';
  sections.push(`
  <section class="sec hero ${heroImg?'has-img':''}" data-name="${esc(WL.overview)}">
    <div class="glow g1"></div><div class="glow g2"></div>
    <div class="hero-grid">
      <div class="hero-txt">
        ${(data.casetype||'').trim()?`<div class="chip reveal">${esc(data.casetype)}</div>`:''}
        <h1 class="name reveal" data-d="1" dir="auto">${esc(data.name||data.patientWord||'Patient')}</h1>
        <div class="meta reveal" data-d="2">
          ${data.age?`<span>${esc(ageW)} <b>${esc(data.age)}</b></span>`:''}
          ${data.dob?`<span>${esc(dobW)} <b>${esc(data.dob)}</b></span>`:''}
          ${data.gender?`<span><b>${esc(data.gender)}</b></span>`:''}
        </div>
        ${data.cc?`<p class="cc reveal" data-d="4" dir="auto">&ldquo;${esc(data.cc)}&rdquo;</p>`:''}
        ${findings.length?`<div class="pills reveal" data-d="5">${findings.map(f=>`<span class="pill ${f.hl?'hot':''}">${f.hl?'&#9873; ':''}${esc(f.text)}${ED&&typeof f.dx==='number'?edBtn('dxPhoto',ED.words.dxPhoto+': '+f.text,'data-line="'+f.dx+'"'):''}</span>`).join('')}</div>`:''}
      </div>
      ${heroImg?`<div class="hero-img reveal${phClass(uses.length)}" data-d="2">${ph(heroImg,1,'alt="'+esc(data.name||'')+'"'+lbAttr(data.hero&&data.hero.imgLb))}</div>`:''}
    </div>
    ${strip.length?`<div class="hero-strip reveal" data-d="6">${strip.map(s=>`<div class="hs${phClass(uses.length)}"${lbAttr(s)}>${ph(s.src,3,'alt=""')}</div>`).join('')}</div>`:''}
    <div class="scrollcue reveal" data-d="6">${esc(WL.scroll)}<span></span></div>
  </section>`);

  // 2) RECORDS gallery (initial documentation — categorised per specialty upstream)
  if(gallery.length) sections.push(gallerySection(data.galleryTitle||WL.caseDocumentation,WL.preCase,gallery,true));

  // 3) CLINICAL records: straight after the photo gallery and before the problem list (the editor's order: clinical records, findings, problem list; the key findings are the hero pills, not a section).
  // Widget tables (flagged readings highlighted) and, for the tooth chart, its picture as inline SVG.
  const clin=(data.clinical||[]).filter(w=>w&&w.rows&&w.rows.length);
  if(clin.length){
    const cell=(c,i)=>{const o=(c&&typeof c==='object')?c:{text:c};const tag=i?'td':'th';return `<${tag}${i?'':' scope="row"'} class="${o.head?'grp':o.flag?(o.tone==='warn'?'warn':'flag'):''}">${esc(o.text)}</${tag}>`;};
    sections.push(`
    <section class="sec clinical" data-name="${esc(data.clinicalTitle||WL.clinicalRecords)}">
      <h2 class="stitle reveal">${ttl(data.clinicalPre==null?WL.preClinical:data.clinicalPre,data.clinicalHeading||'Records',data.clinicalTitle||WL.clinicalRecords)}</h2>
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
  const noted=(data.noted||[]).filter(Boolean);
  if(prob.length||noted.length){
    sections.push(`
    <section class="sec cols" data-name="${esc(data.problemTitle||WL.problemTitle)}">
      <h2 class="stitle reveal">${ttl(WL.preClinical,data.problemTitle||WL.problemTitle)}</h2>
      <div class="colgrid reveal" data-d="1">
        ${prob.map((c,i)=>`<div class="colcard" style="--i:${i}"><h3>${esc(c.name)}</h3><ul>${c.items.map(it=>`<li class="${it.hl?'hot':''}">${esc(it.text)}${ED&&typeof it.dx==='number'?edBtn('dxPhoto',ED.words.dxPhoto+': '+it.text,'data-line="'+it.dx+'"'):''}</li>`).join('')}</ul></div>`).join('')}
      </div>
      ${noted.length?`<div class="noted reveal" data-d="2"><h3>${esc(data.notedTitle||'Findings')}</h3><ul>${noted.map(t=>`<li>${esc(t)}</li>`).join('')}</ul></div>`:''}
    </section>`);
  }

  // The findings that have photos ("Findings in pictures"): one card per finding, its words (and its teeth) beside its pictures. The pictures are the gallery's own
  // cards (same lightbox, same single copy of their data: a picture under two findings is written once).
  const fpics=(data.findingPhotos||[]).filter(f=>f&&f.text&&(f.photos||[]).some(p=>p&&p.src));
  if(fpics.length){
    const fpFig=(p,i)=>{const id=uses.length;return `<figure class="card${phClass(id)}"${lbAttr(p)} style="--i:${i}">${ph(p.src,0,'alt="'+esc(p.caption||p.alt||'')+'"')}${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}</figure>`;};
    sections.push(`
    <section class="sec fpics" data-name="${esc(data.findingPhotosTitle||'Findings in pictures')}">
      <h2 class="stitle reveal">${ttl('',data.findingPhotosTitle||'Findings in pictures')}</h2>
      <div class="fp-list reveal" data-d="1">
        ${fpics.map((f,i)=>`<article class="colcard fp-item${f.isKey?' fp-key':''}" style="--i:${i}"><div class="fp-words"><h3 dir="auto">${esc(f.text)}</h3>${f.teeth?`<p class="fp-teeth" dir="auto">${esc(f.teeth)}</p>`:''}</div><div class="fp-grid">${f.photos.filter(p=>p&&p.src).map((p,k)=>fpFig({src:p.src,caption:p.caption||'',alt:f.text,lb:p.lb,lbc:p.lbc},k)).join('')}</div></article>`).join('')}
      </div>
    </section>`);
  }

  const plan=(data.plan||[]).filter(r=>r.values&&r.values.length);
  if(plan.length){
    sections.push(`
    <section class="sec plan" data-name="${esc(data.planTitle||WL.planTitle)}">
      <h2 class="stitle reveal">${ttl(WL.preThe,data.planTitle||WL.planTitle)}</h2>
      <div class="planlist reveal" data-d="1">
        ${plan.map((r,i)=>`<div class="planrow" style="--i:${i}">
          <div class="pl-k">${esc(r.label)}${ED&&r.id?edBtn('plan',ED.words.editPlan+': '+r.label,'data-row="'+esc(r.id)+'"'):''}</div>
          <div class="pl-v">${r.values.map(v=>`<span>${esc(v)}</span>`).join('')}${r.why?`<em>${esc(r.why)}</em>`:''}</div>
        </div>`).join('')}
      </div>
    </section>`);
  }

  // 5b) The planned-treatment tooth chart: right after the plan, in the same card style as the clinical pictures (omitted in the patient-friendly style upstream).
  const planChart=(data.planChart||[]).filter(w=>w&&w.rows&&w.rows.length);
  if(planChart.length){
    const pcell=(c,i)=>{const o=(c&&typeof c==='object')?c:{text:c};const tag=i?'td':'th';return `<${tag}${i?'':' scope="row"'}>${esc(o.text)}</${tag}>`;};
    sections.push(`
    <section class="sec clinical planchart" data-name="${esc(data.planChartTitle||WL.planChart)}">
      <h2 class="stitle reveal">${ttl('',data.planChartTitle||WL.planChart)}</h2>
      <div class="clin-list reveal" data-d="1">
        ${planChart.map(w=>`<article class="clin-card">
          <h3>${esc(w.title)}</h3>
          ${w.svg?`<div class="clin-pic">${w.svg}</div>`:''}
          <div class="clin-scroll"><table class="clin-tbl"><thead><tr>${w.head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${w.rows.map(r=>`<tr>${r.map(pcell).join('')}</tr>`).join('')}</tbody></table></div>
        </article>`).join('')}
      </div>
    </section>`);
  }

  const steps=(data.steps||[]).filter(p=>p.label&&p.items&&p.items.length);
  const stepsList=(data.stepsList||[]).filter(Boolean);
  const journey=(data.journey||[]).filter(r=>r&&r.title&&r.chips&&r.chips.length);
  // The treatment journey (once started): a timeline of stages. Each mark is a small inline picture (a disc with a tick, a ring with a dot, an empty
  // ring, a disc with a dash) and the status is ALSO written as a word, so it never rests on colour alone. The picture is the same in both directions.
  const jrMark=(k)=>'<svg class="jr-mark jr-'+k+'" viewBox="0 0 64 64" aria-hidden="true" focusable="false">'+(k==='done'?'<circle class="jr-disc" cx="32" cy="32" r="31"/><path class="jr-tick" d="M19 33l9 9 17-19"/>':k==='now'?'<circle class="jr-ring" cx="32" cy="32" r="29"/><circle class="jr-dot" cx="32" cy="32" r="11"/>':k==='skipped'?'<circle class="jr-disc jr-quiet" cx="32" cy="32" r="31"/><path class="jr-dash" d="M20 32h24"/>':'<circle class="jr-ring jr-quiet" cx="32" cy="32" r="29"/>')+'</svg>';
  // The pictures put on steps: a step's before / after pairs side by side, then its other pictures in a grid. Each is a card like the gallery's (same
  // lightbox, same single copy of its data), captioned in words ("Before · Bonding – 12 Oct"). A step's title heads its block.
  const spFig=(p,i)=>{const id=uses.length;return `<figure class="card${phClass(id)}"${lbAttr(p)} style="--i:${i}">${ph(p.src,0,'alt="'+esc(p.caption||'')+'"')}<figcaption>${esc(p.caption||'')}</figcaption></figure>`;};
  const spBlock=(steps)=>(steps||[]).map(st=>{
    const pairs=(st.pairs||[]).filter(pr=>pr&&pr.before&&pr.after&&pr.before.src&&pr.after.src);
    const rest=(st.rest||[]).filter(x=>x&&x.src);
    if(!pairs.length&&!rest.length)return '';
    return `<div class="jr-photos"><h4 dir="auto">${esc(st.step)}</h4>${pairs.map(pr=>`<div class="jr-pair">${spFig(pr.before,0)}${spFig(pr.after,1)}</div>`).join('')}${rest.length?`<div class="jr-grid">${rest.map((x,i)=>spFig(x,i)).join('')}</div>`:''}</div>`;
  }).join('');
  const jrChip=(c,sid)=>{
    const text=c.status==='skipped'?`<s>${esc(c.text)}</s>`:esc(c.text);
    const hot=c.hl&&c.status!=='skipped'?' hot':'';
    if(!(ED&&sid&&c.k))return `<span class="st-${esc(c.status)}${hot}">${text}${c.suffix?`<em>${esc(c.suffix)}</em>`:''}</span>`;
    // an editable step: a tick button before it (pressed = done), the step, its date, a camera button after it
    const at='data-stage="'+esc(sid)+'" data-step="'+esc(c.k)+'"';
    const done=c.status==='done';
    return `<span class="st-${esc(c.status)}${hot} ed-chip">${edBtn('tick',(done?ED.words.untick:ED.words.tick)+': '+c.text,at+' data-to="'+(done?'planned':'done')+'" aria-pressed="'+done+'"')}${text}${c.suffix?`<em>${esc(c.suffix)}</em>`:''}${edBtn('stepPhoto',ED.words.photo+': '+c.text,at)}</span>`;
  };
  // 6a) DURING gallery, ahead of the treatment (a cosmetic case calls it "Before"). The pictures run in the order things happened: this record,
  // the treatment with its pictures (the journey and the step galleries), then the final result.
  // The title is the specialty's own name for these photos ("Before", "During therapy", "Progress"): no lead-in word in front of it (it read "During Before").
  if(during.length) sections.push(gallerySection((data.during&&data.during.label)||WL.duringTreatment,'',during));
  if(journey.length){
    sections.push(`
    <section class="sec steps journey" data-name="${esc(data.journeyTitle||'Treatment journey')}">
      <h2 class="stitle reveal">${ttl('',data.journeyTitle||'Treatment journey')}</h2>
      <div class="timeline reveal" data-d="1">
        ${journey.map((r,i)=>`<div class="tstep jr jr-${esc(r.mark)}" style="--i:${i}">${jrMark(r.mark)}<div class="tbody"><h3>${esc(r.title)}</h3><p class="jr-meta"><b>${esc(r.word)}</b><span>${esc(r.progress)}</span>${r.owner?`<span class="jr-owner">${esc(r.owner)}</span>`:''}</p><div class="tchips">${r.chips.map(c=>jrChip(c,c.sid||r.id)).join('')}</div>${spBlock(r.photos)}</div></div>`).join('')}
      </div>
    </section>`);
  } else if(stepsList.length){
    sections.push(`
    <section class="sec steps simple" data-name="${esc(data.stepsTitle||'What we did')}">
      <h2 class="stitle reveal">${ttl('',data.stepsTitle||'What we did')}</h2>
      <ul class="simple-list reveal" data-d="1">${stepsList.map((x,i)=>`<li style="--i:${i}">${esc(x)}</li>`).join('')}</ul>
    </section>`);
  } else if(steps.length){
    sections.push(`
    <section class="sec steps" data-name="${esc(data.stepsTitle||'Treatment steps')}">
      <h2 class="stitle reveal">${ttl(WL.preTreatment,data.stepsTitle||WL.journey,data.stepsTitle||'Treatment steps')}</h2>
      <div class="timeline reveal" data-d="1">
        ${steps.map((p,i)=>`<div class="tstep" style="--i:${i}"><div class="tnum">${i+1}</div><div class="tbody"><h3>${esc(p.label)}</h3><div class="tchips">${p.items.map(it=>`<span class="${it.hl?'hot':''}">${esc(it.text)}</span>`).join('')}</div></div></div>`).join('')}
      </div>
    </section>`);
  }

  // The treatment team (a shared case with a colleague): one card per dentist, the lead first. The avatar is the initials on the accent, the role is a
  // word under the name, and the stages the person edits are the same chips as the steps'. Without the credit there is no markup and no rules.
  const team=(data.team||[]).filter(r=>r&&r.name);
  if(team.length){
    sections.push(`
    <section class="sec steps team" data-name="${esc(data.teamTitle||'Treatment team')}">
      <h2 class="stitle reveal">${ttl('',data.teamTitle||'Treatment team')}</h2>
      <div class="timeline reveal" data-d="1">
        ${team.map((r,i)=>`<div class="tstep tm" style="--i:${i}"><div class="tav" aria-hidden="true">${esc(r.initials||'')}</div><div class="tbody"><h3 dir="auto">${esc(r.name)}</h3>${r.line?`<p class="jr-meta">${esc(r.line)}</p>`:''}${(r.stages||[]).length?`<div class="tchips">${r.stages.map(x=>`<span>${esc(x)}</span>`).join('')}</div>`:''}</div></div>`).join('')}
      </div>
    </section>`);
  }

  // The step photos of stages that are not in the journey section above (a case whose journey has not started, or the shared highlights page).
  const spGroups=(data.stepPhotos||[]).filter(g=>g&&(g.steps||[]).length);
  if(spGroups.length){
    const body=spGroups.map((g,i)=>{const b=spBlock(g.steps);return b?`<div class="tstep jr jr-spstage" style="--i:${i}"><div class="tbody"><h3>${esc(g.stage)}</h3>${b}</div></div>`:'';}).join('');
    if(body)sections.push(`
    <section class="sec steps jr-sp" data-name="${esc(data.stepPhotosTitle||'Treatment photos by step')}">
      <h2 class="stitle reveal">${ttl('',data.stepPhotosTitle||'Treatment photos by step')}</h2>
      <div class="timeline reveal" data-d="1">${body}</div>
    </section>`);
  }
  // The step photos no step holds: a gallery of their own, all of them.
  const stepGallery=(data.stepGallery||[]).filter(g=>g.src);
  if(stepGallery.length) sections.push(gallerySection(data.stepGalleryTitle||'Treatment photos','',stepGallery));

  // 8) FINAL-result gallery: last of the photos, after the treatment and its pictures
  if(finalP.length) sections.push(gallerySection((data.final&&data.final.label)||WL.finalResult,(data.final&&data.final.label)?'':WL.preThe,finalP));

  // 9) BEFORE / AFTER reveal (the climax) — initial record vs final result
  if(hasBA){
    const n=Math.max(beforeArr.length, afterArr.length);
    for(let i=0;i<n;i++){
      const bsrc=beforeArr[Math.min(i,beforeArr.length-1)].src;
      const asrc=afterArr[Math.min(i,afterArr.length-1)].src;
      const cnt=n>1?` <span class="cnt">${i+1} / ${n}</span>`:'';
      const idA=uses.length;
      const aimg=ph(asrc,2,'class="ba-after" alt="'+esc(WL.alt.after)+'"');
      const bimg=ph(bsrc,2,'class="ba-before" alt="'+esc(WL.alt.before)+'"');
      sections.push(`
      <section class="sec ba" data-name="${esc(WL.transformation)}${n>1?' '+(i+1):''}">
        <h2 class="stitle reveal">${ttl(WL.preThe,data.baHeading||WL.transformation,data.baHeading||WL.transformation)}${cnt}</h2>
        <div class="ba-wrap reveal" data-d="1">
          <div class="ba-slider${phClass(idA,idA+1)}" data-ba="1" dir="ltr" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" aria-label="${esc(WL.alt.before)} / ${esc(WL.alt.after)}">
            ${aimg}
            <div class="ba-before-wrap">${bimg}</div>
            <div class="ba-handle"><div class="ba-knob">&#8596;</div></div>
            <div class="ba-tag tag-b" dir="auto">${esc(data.tagBefore||'BEFORE')}</div><div class="ba-tag tag-a" dir="auto">${esc(data.tagAfter||'AFTER')}</div>
          </div>
        </div>
        <p class="hint reveal" data-d="2">${esc(WL.dragToReveal)}</p>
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
  <section class="sec closing" data-name="${esc(WL.end)}">
    <div class="glow g1"></div>
    <div class="reveal">
      <div class="thanks">${esc(data.thanks||'Thank you')}</div>
      ${clinicBlock('cl-closing')}
      ${data.doctor?`<div class="presedby"><span>${esc(data.presentedBy||'Presented by')}</span> ${esc(data.doctor)}</div>`:''}
      <div class="genby">${esc(data.generatedBy||'Generated by')}</div>
      <img class="cclogo" src="${data.logo||''}" alt="CaseCapture">
      ${data.madeWith?`<a class="madewith" href="${esc(data.madeWith.url)}" target="_blank" rel="noopener">${esc(data.madeWith.line)} · ${esc(data.madeWith.cta)}</a>`:''}
    </div>
  </section>`);

  const navDots=sections.map((s,i)=>{const m=s.match(/data-name="([^"]*)"/);return `<button class="dot" data-i="${i}" title="${m?m[1]:''}"></button>`;}).join('');

  const LB=WL.lightbox;
  // The journey's own rules are only in a page that has a journey: a page without one is exactly the page it always was.
  // The tick reads on the accent whatever the style: the better of the style's own "on accent" colour, the page colour, white and black.
  const hex6=(x)=>{const h=String(x).replace('#','');return h.length===3?h.split('').map(d=>d+d).join(''):h;};
  const TICK=bestOn(hex6(A),[hex6(ONA),hex6(BG),'FFFFFF','000000']);
  const hasSP=sections.some(x=>x.indexOf('class="jr-photos"')>=0);
  const SPCSS=hasSP?`
/* pictures on treatment steps: a pair side by side, the rest in a grid; the cards are the gallery's own */
.jr-photos{margin-top:16px;display:flex;flex-direction:column;gap:10px}
.jr-photos h4{font-size:13px;font-weight:700;color:var(--mut)}
.jr-pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.jr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.jr-photos .card figcaption{padding:18px 8px 6px;font-size:11.5px;line-height:1.25}
.tstep.jr-spstage{grid-template-columns:1fr}`:'';
  const FPCSS=fpics.length?`
/* findings with their pictures: the words on the start side, the pictures (the gallery's own cards) beside them; one column on a phone */
.fp-list{display:flex;flex-direction:column;gap:18px;width:min(100%,1200px);z-index:2}
.fp-item{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
@media(min-width:720px){.fp-item{grid-template-columns:minmax(170px,.32fr) minmax(0,1fr);gap:22px}}
.fp-item h3{font-size:17px;font-weight:700;letter-spacing:0;text-transform:none;color:var(--ink);border:0;margin:0;padding:0;line-height:1.35;overflow-wrap:anywhere}
.fp-teeth{margin-top:6px;color:var(--mut);font-size:13.5px}
.fp-key{border-inline-start:4px solid var(--a)}
.fp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.fp-item .card figcaption{padding:18px 8px 6px;font-size:11.5px;line-height:1.25}
@media print{.fp-item{break-inside:avoid;page-break-inside:avoid}}`:'';
  const TEAMCSS=team.length?`
/* treatment team: a round avatar of initials (the tick colour reads on the accent), the name, the role and the stages as chips */
.tav{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:800;color:#${TICK};background:var(--a);flex:none}
.tstep.tm{align-items:stretch}
.tstep.tm .tbody h3{margin-bottom:4px}
.tstep.tm .jr-meta{margin:0 0 10px;color:var(--ink)}`:'';
  const JRCSS=journey.length?`
/* treatment journey: a mark (inline picture), the stage's words, and its steps with their dates */
.tstep.jr{align-items:stretch}
.jr-mark{width:64px;height:64px;display:block;flex:none}
.jr-disc{fill:var(--a)}.jr-disc.jr-quiet{fill:var(--mut)}
.jr-tick{fill:none;stroke:#${TICK};stroke-width:5;stroke-linecap:round;stroke-linejoin:round}
.jr-dash{fill:none;stroke:var(--bg);stroke-width:5;stroke-linecap:round}
.jr-ring{fill:none;stroke:var(--a);stroke-width:5}.jr-ring.jr-quiet{stroke:var(--mut);stroke-width:3}
.jr-dot{fill:var(--a)}
.tstep.jr-now .tbody{border-color:var(--a)}
.jr-meta{display:flex;flex-wrap:wrap;gap:2px 14px;margin:-4px 0 10px;font-size:13px;color:var(--mut)}
.jr-meta b{color:var(--ink)}
.tchips span em{font-style:normal;font-size:12px;color:var(--mut);margin-inline-start:7px}
.tchips span.st-done{border-color:var(--a)}
.tchips span.st-skipped{color:var(--mut)}`:'';
  let html=`<!doctype html><html lang="${esc(LANG)}"${RTL?' dir="rtl"':''} class="no-js"><head><meta charset="utf-8">
<script>document.documentElement.className='js';<\/script>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(data.name||data.caseWord||'Case')} — CaseCapture</title>
<style>
${FONTFACE}
:root{--a:${P(A)};--ad:${P(AD)};--a2:${P(A2)};--gold:${P(GOLD)};--bg:${P(BG)};--ink:${P(INK)};--mut:${P(MUT)};--card:${CARD};--line:${LINE};--font:${FONT};--script:${SCRIPT};--tw:${TW};--titlefont:${TITLEFONT};--ona:${ONA};--a07:${rgba(A,.07)};--a08:${rgba(A,.08)};--a10:${rgba(A,.1)};--a15:${rgba(A,.15)};--a20:${rgba(A,.2)};--a26:${rgba(A,.26)};--a40:${rgba(A,.4)};--g16:${rgba(GOLD,.16)};--b12:${rgba(A2,.12)};--b18:${rgba(A2,.18)}}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{background-color:var(--bg);color:var(--ink);font-family:var(--font);overflow-x:hidden;-webkit-font-smoothing:antialiased}
img{max-width:100%}
/* The page is one nested scroller only when the script runs (it needs scroll-snap and the layout modes); without it the page is a plain document. */
.js,.js body{height:100%;overflow:hidden}
.js .scroller{height:100vh;height:100dvh;overflow-y:scroll;scroll-snap-type:y proximity;-webkit-overflow-scrolling:touch;scrollbar-width:none}
.js .scroller::-webkit-scrollbar{display:none}
@media (prefers-reduced-motion:no-preference){html,.js .scroller{scroll-behavior:smooth}}
.sec{min-height:100vh;min-height:100svh;scroll-snap-align:start;position:relative;display:flex;flex-direction:column;justify-content:center;justify-content:safe center;align-items:center;padding:8vh 6vw;overflow:visible}
@supports (padding:max(1px,env(safe-area-inset-top))){.sec{padding-top:max(8vh,calc(env(safe-area-inset-top) + 56px));padding-bottom:max(8vh,calc(env(safe-area-inset-bottom) + 24px));padding-inline:max(6vw,calc(env(safe-area-inset-left) + 16px),calc(env(safe-area-inset-right) + 16px))}}
/* safe centring for older viewers: the two spacers share the free room and shrink to nothing when the content is taller than the screen */
.sec::before,.sec::after{content:'';flex:1 1 0;min-height:0}
.glow{position:absolute;border-radius:50%;-webkit-filter:blur(90px);filter:blur(90px);opacity:.5;z-index:0;pointer-events:none}
body.light .glow{opacity:.2}
.g1{width:46vw;height:46vw;background:radial-gradient(circle,var(--a),transparent 62%);top:-12vw;inset-inline-start:-10vw}
.g2{width:40vw;height:40vw;background:radial-gradient(circle,var(--gold),transparent 60%);bottom:-14vw;inset-inline-end:-10vw;opacity:.28}
@media(max-width:640px){.glow{-webkit-filter:blur(48px);filter:blur(48px)}}
.stitle{font-family:var(--titlefont);font-size:clamp(30px,5vw,62px);font-weight:var(--tw);letter-spacing:-.02em;text-align:center;margin-bottom:6vh;z-index:2;line-height:1.02}
.stitle .cnt{opacity:.55;font-weight:400}
.stitle .pre{margin-inline-end:.14em}
.pre-script .stitle .pre{font-family:var(--script);font-weight:400;color:var(--gold);font-size:.72em}
.pre-italic .stitle .pre{font-family:var(--font);font-style:italic;font-weight:400;color:var(--gold);font-size:.66em}
.pre-label .stitle .pre{font-family:var(--font);font-weight:800;color:var(--a);font-size:.32em;text-transform:uppercase;letter-spacing:.34em;vertical-align:.22em;margin-inline-end:.4em}
.caps .stitle{text-transform:uppercase;letter-spacing:.005em}
/* composition: start-aligned editorial vs centered */
.al-left .sec{align-items:flex-start}
.al-left .closing{align-items:center;text-align:center}
.al-left .stitle{text-align:start}
.al-left .hero-txt{text-align:start}
.al-left .hero .meta,.al-left .hero .pills{justify-content:flex-start}
.hero-in{z-index:2;text-align:center;max-width:1000px}
.hero-grid{z-index:2;width:100%;max-width:1100px;display:grid;grid-template-columns:1fr;gap:44px;align-items:center}
.hero-txt{text-align:center}
.hero.has-img .hero-grid{grid-template-columns:1.05fr .95fr;text-align:start}
.hero.has-img .hero-txt{text-align:start}
.hero.has-img .meta{justify-content:flex-start}
.hero.has-img .pills{justify-content:flex-start}
.hero.has-img .cc{margin-inline-start:0}
.hero-img img{display:block;width:100%;height:auto;max-height:66vh;object-fit:contain;border-radius:20px;border:1px solid var(--line);box-shadow:0 40px 120px rgba(0,0,0,.55);background:var(--card)}
.hero-strip{z-index:2;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:34px}
.hs{width:92px;height:64px;border-radius:9px;background-color:var(--card);border:1px solid var(--line);cursor:zoom-in;transition:transform .3s;overflow:hidden}
.hs img{display:block;width:100%;height:100%;object-fit:contain}
.hs:hover{transform:translateY(-3px) scale(1.04)}
@media(max-width:820px){.hero.has-img .hero-grid{grid-template-columns:1fr;text-align:center}.hero.has-img .hero-txt{text-align:center}.hero.has-img .meta,.hero.has-img .pills{justify-content:center}.hero-img{order:-1}.hero-img img{max-height:38vh}}
.chip{display:inline-block;padding:9px 20px;border:1px solid var(--a);border-radius:999px;color:var(--a);font-size:13px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;background:var(--a10);margin-bottom:26px}
.name{font-family:var(--titlefont);font-size:clamp(44px,9vw,120px);font-weight:var(--tw);letter-spacing:-.03em;line-height:.98;color:var(--ink)}
@supports ((-webkit-background-clip:text) or (background-clip:text)){.name{background:linear-gradient(180deg,${NF},${NT});-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}}
.meta{display:flex;gap:26px;justify-content:center;flex-wrap:wrap;margin-top:22px;color:var(--mut);font-size:15px;letter-spacing:.02em}
.meta b{color:var(--ink);font-weight:700}
.cc{margin:30px auto 0;font-size:clamp(18px,2.4vw,27px);font-style:italic;color:var(--ink);opacity:.88;max-width:820px;line-height:1.4}
.pills{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:34px}
.pill{padding:10px 18px;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:14px;font-weight:600;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.pill.hot{border-color:rgba(244,110,110,.5);color:#e0483f;background:rgba(244,80,80,.1)}
.scrollcue{position:absolute;bottom:4vh;inset-inline:0;text-align:center;color:var(--mut);font-size:12px;letter-spacing:.3em;text-transform:uppercase;z-index:2;pointer-events:none}
.scrollcue span{display:block;width:1px;height:34px;margin:8px auto 0;background:linear-gradient(var(--a),transparent);animation:cue 1.8s infinite}
@keyframes cue{0%{transform:scaleY(.2);transform-origin:top;opacity:.3}50%{transform:scaleY(1);opacity:1}100%{transform:scaleY(.2);transform-origin:bottom;opacity:.3}}
.ba-wrap{z-index:2;width:min(92vw,108vh,1050px)}
/* the slider keeps its own left-to-right geometry (before on the left) in every language; its markup says dir="ltr" */
.ba-slider{position:relative;width:100%;height:0;padding-top:56.25%;border-radius:20px;overflow:hidden;box-shadow:0 40px 120px rgba(0,0,0,.6);border:1px solid var(--line);-webkit-user-select:none;user-select:none;cursor:ew-resize;background:#0a0e14;touch-action:pan-y}
@supports (aspect-ratio:16/9){.ba-slider{height:auto;padding-top:0;aspect-ratio:16/9}}
.ba-after{position:absolute;top:0;inset-inline-start:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
.ba-before-wrap{position:absolute;top:0;inset-inline-start:0;height:100%;width:50%;overflow:hidden;background:#0a0e14}
.ba-before{position:absolute;top:0;inset-inline-start:0;height:100%;object-fit:contain;pointer-events:none;max-width:none}
.ba-handle{position:absolute;top:0;bottom:0;inset-inline-start:50%;width:3px;background:#fff;transform:translateX(-50%);box-shadow:0 0 20px rgba(0,0,0,.5);pointer-events:none}
.ba-knob{position:absolute;top:50%;inset-inline-start:50%;transform:translate(-50%,-50%);width:52px;height:52px;border-radius:50%;background:var(--a);color:var(--ona);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:900;box-shadow:0 6px 24px rgba(0,0,0,.5)}
.ba-slider:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.ba-tag{position:absolute;bottom:18px;padding:7px 16px;border-radius:999px;font-size:12px;font-weight:800;letter-spacing:.18em;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.tag-b{inset-inline-start:18px;background:rgba(0,0,0,.5);color:#fff}
.tag-a{inset-inline-end:18px;background:var(--a);color:var(--ona)}
.hint{margin-top:22px;color:var(--mut);font-size:13px;letter-spacing:.2em;text-transform:uppercase;z-index:2}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;width:min(100%,1200px);z-index:2}
/* the small heading of a photo category inside a gallery (the same quiet sub-heading as the step photos' titles) */
.grid .galcat{grid-column:1/-1;font-size:13px;font-weight:700;color:var(--mut);margin:8px 0 -4px}
.grid .galcat:first-child{margin-top:0}
.card{position:relative;border-radius:16px;overflow:hidden;height:0;padding-top:75%;border:1px solid var(--line);cursor:zoom-in;background:var(--card)}
@supports (aspect-ratio:4/3){.card{height:auto;padding-top:0;aspect-ratio:4/3}}
.card img{position:absolute;top:0;inset-inline-start:0;width:100%;height:100%;object-fit:contain;background:var(--card);transition:transform .6s cubic-bezier(.2,.7,.2,1)}
.card:hover img{transform:scale(1.08)}
.card figcaption{position:absolute;inset-inline:0;bottom:0;padding:26px 16px 12px;font-size:13px;font-weight:600;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.8))}
.colgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px;width:min(100%,1200px);z-index:2}
.colcard{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px 22px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.colcard h3{font-size:14px;letter-spacing:.14em;text-transform:uppercase;color:var(--a);margin-bottom:14px;border-bottom:1px solid var(--line);padding-bottom:12px}
.colcard ul{list-style:none}
.colcard li{padding:8px 0;padding-inline-start:20px;position:relative;color:var(--ink);font-size:15.5px}
.colcard li:before{content:'';position:absolute;inset-inline-start:0;top:15px;width:7px;height:7px;border-radius:50%;background:var(--a)}
.noted{width:min(100%,1200px);margin-top:18px;z-index:2;color:var(--mut)}.noted h3{font-size:13px;letter-spacing:.14em;text-transform:uppercase;margin-bottom:8px}.noted ul{list-style:none;display:flex;flex-wrap:wrap;gap:8px}.noted li{border:1px solid var(--line);border-radius:999px;padding:6px 14px;font-size:14px}
.colcard li.hot{color:#e0483f}.colcard li.hot:before{background:#f46e6e}
.planlist{width:min(92vw,940px);z-index:2;display:flex;flex-direction:column;gap:12px}
.planrow{display:grid;grid-template-columns:230px 1fr;gap:18px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 24px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.pl-k{font-weight:800;color:var(--ink);font-size:16px}
.pl-v span{display:inline-block;padding:6px 14px;margin:3px 0;margin-inline-end:6px;border-radius:999px;background:var(--a15);border:1px solid var(--a);color:var(--a);font-size:14px;font-weight:700}
.pl-v em{display:block;margin-top:6px;color:var(--mut);font-size:13px;font-style:italic}
.timeline{width:min(92vw,900px);z-index:2;display:flex;flex-direction:column;gap:14px}
.tstep{display:grid;grid-template-columns:64px 1fr;gap:20px;align-items:start}
.tnum{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:var(--ona);background:linear-gradient(135deg,var(--a2),var(--a));box-shadow:0 8px 30px var(--a40)}
.tbody{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 22px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.tbody h3{font-size:17px;margin-bottom:10px;color:var(--ink)}
.tchips span{display:inline-block;padding:6px 13px;margin:3px 0;margin-inline-end:6px;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:13.5px;color:var(--ink)}
.tchips span.hot{color:#e0483f;border-color:rgba(244,110,110,.4)}${JRCSS}${SPCSS}${TEAMCSS}${FPCSS}
/* clinical records */
.clin-list{width:min(100%,1100px);z-index:2;display:flex;flex-direction:column;gap:22px}
.clin-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px 24px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.clin-card h3{font-size:14px;letter-spacing:.14em;text-transform:uppercase;color:var(--a);margin-bottom:14px;border-bottom:1px solid var(--line);padding-bottom:12px}
.clin-pic{background:#fff;border-radius:12px;padding:8px;margin-bottom:16px;overflow-x:auto}
.clin-pic svg{display:block;width:100%;height:auto;min-width:560px}
.clin-scroll{overflow-x:auto}
.clin-tbl{width:100%;border-collapse:collapse;font-size:14.5px}
.clin-tbl th,.clin-tbl td{padding:9px 12px;text-align:start;border-bottom:1px solid var(--line);vertical-align:top}
.clin-tbl thead th{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
.clin-tbl tbody th{font-weight:700;color:var(--ink)}
.clin-tbl td.flag{color:#e0483f;background:rgba(244,80,80,.1);font-weight:600}
.clin-tbl td.warn{color:#c2680a;background:rgba(245,158,11,.14);font-weight:600}
.clin-tbl .grp{background:rgba(127,127,127,.14);font-weight:700;color:var(--ink)}
.clin-note{margin-top:12px;font-size:13.5px;line-height:1.55;color:var(--mut)}
.closing{text-align:center}
.thanks{font-family:var(--script);font-size:clamp(46px,9vw,110px);color:var(--ink);z-index:2}
.genby{margin-top:18px;color:var(--mut);letter-spacing:.24em;text-transform:uppercase;font-size:12px;z-index:2}
.cclogo{height:54px;margin-top:14px;z-index:2;position:relative}
.madewith{display:block;width:fit-content;margin:12px auto 0;padding:10px 6px;color:var(--mut);font-size:12px;text-decoration:none;opacity:.85;position:relative;z-index:2}
.madewith:hover,.madewith:focus-visible{text-decoration:underline;opacity:1}
/* fixed chrome: logical placement, kept clear of notches and home bars */
.nav{position:fixed;inset-inline-end:26px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:14px;z-index:50}
.dot{width:11px;height:11px;border-radius:50%;border:1px solid var(--mut);background:transparent;cursor:pointer;padding:0;transition:.25s}
.dot.on{background:var(--a);border-color:var(--a);box-shadow:0 0 14px var(--a);transform:scale(1.25)}
.dot:focus-visible,.lt:focus-visible,.lc:focus-visible{outline:2px solid var(--a);outline-offset:3px}
.prog{position:fixed;top:0;inset-inline-start:0;height:3px;background:linear-gradient(90deg,var(--a),var(--gold));z-index:60;width:0;transition:width .2s}
/* the top bar: clinic on one side, presenter on the other, in one row that cannot overlap itself; it lets taps through to the page */
.topbar{position:fixed;top:0;inset-inline:0;z-index:50;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 0 0;padding-inline:22px 26px;pointer-events:none}
.topbar>*{pointer-events:auto}
.brand{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.brand .gen{font-size:9px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut)}
.brand .gen-logo{height:24px;width:auto;display:block}
.presenter{flex:0 1 auto;min-width:0;text-align:end;max-width:45%}
@supports (top:env(safe-area-inset-top)){
.nav{inset-inline-end:calc(18px + env(safe-area-inset-right));padding-bottom:env(safe-area-inset-bottom)}
.prog{top:env(safe-area-inset-top)}
.topbar{padding-top:calc(16px + env(safe-area-inset-top));padding-inline:calc(22px + env(safe-area-inset-left)) calc(26px + env(safe-area-inset-right))}
html[dir=rtl] .topbar{padding-inline:calc(22px + env(safe-area-inset-right)) calc(26px + env(safe-area-inset-left))}
}
.presenter span{display:block;font-size:9px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut)}
.presenter b{font-size:14px;color:var(--ink);font-weight:700;line-height:1.15;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* phones and small tablets: names may take two lines instead of being cut, and the CaseCapture credit leaves the bar (it is on the closing page), so nothing covers the photo */
@media(max-width:820px){
.topbar{gap:10px;padding-top:12px;padding-inline:14px}
.brand .gen,.brand .gen-logo,.brand.no-clinic{display:none}
.presenter{max-width:44%}
.presenter b{white-space:normal;font-size:12.5px;line-height:1.2;max-height:2.4em;overflow-wrap:break-word}
.presenter span{font-size:8.5px;letter-spacing:.12em}
.sec{padding-top:max(8vh,76px)}
}
@supports (padding:max(1px,env(safe-area-inset-top))){@media(max-width:820px){.topbar{padding-top:calc(12px + env(safe-area-inset-top));padding-inline:calc(14px + env(safe-area-inset-left)) calc(14px + env(safe-area-inset-right))}.sec{padding-top:max(8vh,calc(env(safe-area-inset-top) + 76px))}}}
${WIDE_CSS}
.pres{margin-top:16px;font-size:14px;letter-spacing:.04em;color:var(--mut)}
.pres span{text-transform:uppercase;font-size:11px;letter-spacing:.2em;color:var(--a)}
.pres b{color:var(--ink);font-weight:700}
.presedby{margin-top:14px;color:var(--ink);font-size:clamp(16px,2vw,22px);font-weight:600;z-index:2}
.presedby span{color:var(--a);font-size:.7em;text-transform:uppercase;letter-spacing:.2em;display:block;margin-bottom:2px;font-weight:700}
/* "hidden until revealed" exists only when the script runs (html.js): with no script everything is on the page */
.js .reveal{opacity:0;transform:translateY(26px);transition:opacity .8s cubic-bezier(.2,.7,.2,1),transform .8s cubic-bezier(.2,.7,.2,1)}
.js .reveal[data-d="1"]{transition-delay:.08s}.js .reveal[data-d="2"]{transition-delay:.16s}.js .reveal[data-d="3"]{transition-delay:.24s}.js .reveal[data-d="4"]{transition-delay:.32s}.js .reveal[data-d="5"]{transition-delay:.4s}
.js .sec.in .reveal{opacity:1;transform:none}
.js .card,.js .colcard,.js .planrow,.js .tstep{opacity:0;transform:translateY(24px);transition:.6s cubic-bezier(.2,.7,.2,1)}
.js .sec.in .card,.js .sec.in .colcard,.js .sec.in .planrow,.js .sec.in .tstep{opacity:1;transform:none;transition-delay:calc(var(--i,0)*.08s + .1s)}
img[data-ref]:not([src]){visibility:hidden}
.no-js .nav,.no-js .prog,.no-js .lb,.no-js .scrollcue,.no-js .hint,.no-js .ba-knob,.no-js .js-only{display:none}
.no-js .topbar{position:static;padding-bottom:8px}
.no-js .brand .gen,.no-js .brand .gen-logo{display:none}
.no-js .card,.no-js .hs,.no-js .hero-img img{cursor:default}
.lb{position:fixed;inset:0;background:rgba(3,6,10,.94);display:none;align-items:center;justify-content:center;z-index:100;overflow:hidden;overscroll-behavior:contain;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.lb.on{display:flex}
.lb-stage{position:relative;margin:auto;touch-action:none;line-height:0}
/* the zoom layer: ONE transform (set by the script) moves and scales the picture and both canvases together */
.lb-zoom{position:relative;transform-origin:0 0}
.lb-zoom.anim{transition:transform .15s ease-out}
.lb-stage img{display:block;max-width:94vw;max-height:82vh;max-height:var(--lb-maxh,82vh);border-radius:10px;box-shadow:0 30px 100px rgba(0,0,0,.7);-webkit-user-drag:none;user-select:none}
.lb[data-tool=move]{cursor:zoom-in}
.lb[data-tool=move][data-z="1"]{cursor:-webkit-grab;cursor:grab}
.lb.grabbing,.lb.grabbing[data-tool=move]{cursor:-webkit-grabbing;cursor:grabbing}
.lb[data-tool=pen],.lb[data-tool=hi]{cursor:crosshair}
.lb-stage canvas{position:absolute;top:0;inset-inline-start:0;width:100%;height:100%;touch-action:none;border-radius:10px}
#lbLaser{pointer-events:none}
.lb-tools{position:fixed;top:14px;inset-inline:0;margin-inline:auto;width:-webkit-max-content;width:max-content;display:flex;gap:7px;align-items:center;background:rgba(16,22,30,.92);border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:7px 9px;z-index:110;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);flex-wrap:wrap;justify-content:center;max-width:96vw}
.lb-tools .lt{min-width:38px;height:38px;border-radius:9px;border:1px solid transparent;background:transparent;color:#eaf1f8;font-size:17px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-family:inherit;padding:0 6px}
.lb-tools .lt.on{background:#14b8a6;color:#04201f}
.lb-tools .lt[disabled]{opacity:.35;cursor:default}
.lb-tools .lt svg{display:block;pointer-events:none}
.lb-tools .lc{width:24px;height:24px;border-radius:50%;border:2px solid rgba(255,255,255,.35);cursor:pointer;padding:0}
.lb-tools .lc.on{border-color:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.25)}
.lb:not([data-tool=pen]):not([data-tool=hi]) .lb-tools .lc,.lb:not([data-tool=pen]):not([data-tool=hi]) .lb-tools .ink{display:none}
.lt-sep{width:1px;height:26px;background:rgba(255,255,255,.16);margin:0 2px}
/* the thumbnail strip: under the tools (the script puts it there), one 56 px square per photo in the viewer's order, a small category chip before each category.
   Quiet like the tools; hidden while the picture is zoomed in or a stroke is drawn, and on very short screens. It scrolls sideways on its own. */
.lb-strip{position:fixed;top:0;inset-inline:0;margin-inline:auto;width:-webkit-max-content;width:max-content;max-width:96vw;display:flex;align-items:center;gap:6px;padding:6px 8px;overflow-x:auto;overflow-y:hidden;touch-action:pan-x;overscroll-behavior:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch;background:rgba(16,22,30,.92);border:1px solid rgba(255,255,255,.14);border-radius:14px;z-index:109;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);transition:opacity .15s}
.lb-strip::-webkit-scrollbar{display:none}
.lb-strip:empty{display:none}
.lb-chip{flex:none;max-width:130px;margin-inline-start:4px;padding:3px 9px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:rgba(255,255,255,.78);font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.4}
.lb-thumb{flex:none;position:relative;width:56px;height:56px;padding:0;border:2px solid transparent;border-radius:9px;overflow:hidden;background:#0a0e14;cursor:pointer}
.lb-thumb img{display:block;width:100%;height:100%;object-fit:cover;pointer-events:none;-webkit-user-drag:none}
.lb-thumb[aria-current=true]{border-color:var(--a)}
.lb-thumb:focus-visible{outline:2px solid #fff;outline-offset:1px}
.js .lb[data-z="1"] .lb-strip,.js .lb[data-draw="1"] .lb-strip{visibility:hidden;opacity:0;pointer-events:none}
@media(max-height:419px){.lb-strip{display:none}}
.lb-hint2{position:fixed;bottom:16px;inset-inline:0;color:rgba(255,255,255,.5);font-size:12px;letter-spacing:.08em;z-index:110;text-align:center;padding:0 10px;pointer-events:none}
@supports (bottom:env(safe-area-inset-bottom)){.lb-hint2{bottom:calc(16px + env(safe-area-inset-bottom))}.lb-tools{top:calc(14px + env(safe-area-inset-top))}}
@media(max-width:640px){.planrow{grid-template-columns:1fr}.tstep{grid-template-columns:48px 1fr}.tnum{width:48px;height:48px;font-size:18px}${journey.length?'.jr-mark{width:48px;height:48px}':''}${team.length?'.tav{width:48px;height:48px;font-size:16px}':''}.nav{inset-inline-end:12px}}
/* ===== MOTION / LAYOUT MODES ===== */
/* Slides — horizontal deck; native horizontal scroll-snap (the script moves by section, so it works the same right to left) */
.js .m-slides .scroller{display:flex;flex-direction:row;height:100vh;height:100dvh;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory}
.js .m-slides .sec{min-width:100vw;width:100vw;height:100vh;height:100dvh;min-height:100vh;min-height:100dvh;scroll-snap-align:start;overflow-y:auto;overscroll-behavior:contain}
.js .m-slides .scrollcue{display:none}
.js .m-slides .reveal{transform:translateX(40px)}
.js .m-slides .sec.in .reveal{transform:none}
html[dir=rtl].js .m-slides .reveal{transform:translateX(-40px)}
html[dir=rtl].js .m-slides .sec.in .reveal{transform:none}
/* Cinematic — one at a time, cross-fade + scale, contents un-blur; a section taller than the screen scrolls itself first */
.js .m-cinematic .scroller{height:100vh;height:100dvh;overflow:hidden;position:relative}
.js .m-cinematic .sec{position:absolute;inset:0;min-height:0;opacity:0;transform:scale(1.06);transition:opacity .9s ease,transform 1.2s cubic-bezier(.2,.7,.2,1);pointer-events:none;overflow-y:auto;overscroll-behavior:contain}
.js .m-cinematic .sec.active{opacity:1;transform:none;pointer-events:auto}
.js .m-cinematic .scrollcue{display:none}
.js .m-cinematic .reveal{transform:none;-webkit-filter:blur(16px);filter:blur(16px)}
.js .m-cinematic .sec.in .reveal{-webkit-filter:blur(0);filter:blur(0)}
.js .m-cinematic .glow{opacity:.72}
/* Kinetic — zoom-in reveals, drifting glows, sharper geometry */
.js .m-kinetic .reveal{opacity:0;transform:scale(.84) translateY(32px);transition:.9s cubic-bezier(.2,.85,.2,1)}
.js .m-kinetic .sec.in .reveal{opacity:1;transform:none}
.js .m-kinetic .card,.js .m-kinetic .colcard,.js .m-kinetic .planrow,.js .m-kinetic .tstep{transform:scale(.88)}
.js .m-kinetic .sec.in .card,.js .m-kinetic .sec.in .colcard,.js .m-kinetic .sec.in .planrow,.js .m-kinetic .sec.in .tstep{transform:none}
.m-kinetic .colcard,.m-kinetic .tbody,.m-kinetic .planrow,.m-kinetic .card,.m-kinetic .ba-slider,.m-kinetic .hero-img img,.m-kinetic .chip{border-radius:5px}
.m-kinetic .glow{animation:drift 13s ease-in-out infinite alternate}
@keyframes drift{0%{transform:translate(0,0) scale(1)}100%{transform:translate(7vw,5vh) scale(1.18)}}
/* Parallax — vertical scroll with layered depth (glows/hero drift via JS) */
.js .m-parallax .reveal{opacity:0;transform:translateY(30px)}
.js .m-parallax .sec.in .reveal{opacity:1;transform:none}
/* Reveal — content wipes in from the start edge */
.js .m-reveal .reveal{opacity:1;transform:none;clip-path:inset(0 100% 0 0);transition:clip-path 1s cubic-bezier(.7,0,.2,1)}
.js .m-reveal .sec.in .reveal{clip-path:inset(0 0 0 0)}
.js .m-reveal .card,.js .m-reveal .colcard,.js .m-reveal .planrow,.js .m-reveal .tstep{clip-path:inset(0 100% 0 0);opacity:1;transform:none;transition:clip-path .7s cubic-bezier(.7,0,.2,1)}
.js .m-reveal .sec.in .card,.js .m-reveal .sec.in .colcard,.js .m-reveal .sec.in .planrow,.js .m-reveal .sec.in .tstep{clip-path:inset(0 0 0 0)}
html[dir=rtl].js .m-reveal .reveal,html[dir=rtl].js .m-reveal .card,html[dir=rtl].js .m-reveal .colcard,html[dir=rtl].js .m-reveal .planrow,html[dir=rtl].js .m-reveal .tstep{clip-path:inset(0 0 0 100%)}
html[dir=rtl].js .m-reveal .sec.in .reveal,html[dir=rtl].js .m-reveal .sec.in .card,html[dir=rtl].js .m-reveal .sec.in .colcard,html[dir=rtl].js .m-reveal .sec.in .planrow,html[dir=rtl].js .m-reveal .sec.in .tstep{clip-path:inset(0 0 0 0)}
/* Rise — content lifts up from below with a soft spring */
.js .m-rise .reveal{opacity:0;transform:translateY(54px);transition:.8s cubic-bezier(.16,.84,.28,1)}
.js .m-rise .sec.in .reveal{opacity:1;transform:none}
/* Tilt — content flips in on a subtle 3D hinge */
.m-tilt .sec{perspective:1200px}
.js .m-tilt .reveal{opacity:0;transform:rotateX(12deg) translateY(40px);transform-origin:top center;transition:.85s cubic-bezier(.2,.8,.2,1)}
.js .m-tilt .sec.in .reveal{opacity:1;transform:none}
/* ===== LAYOUT ARRANGEMENTS — how content is composed inside each section ===== */
/* Editorial — magazine: fewer/larger columns, borderless accent blocks, huge titles */
.arr-editorial .stitle{font-size:clamp(34px,7vw,86px);margin-bottom:5vh}
.arr-editorial .colgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:30px}
.arr-editorial .colcard{background:transparent;border:0;border-top:2px solid var(--a);border-radius:0;padding:16px 2px 6px;-webkit-backdrop-filter:none;backdrop-filter:none}
.arr-editorial .colcard h3{border:0;padding-bottom:6px;color:var(--ink);font-size:16px}
.arr-editorial .colcard li{font-size:16.5px}
.arr-editorial .grid{grid-template-columns:repeat(2,1fr);gap:22px}
.arr-editorial .planrow{background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:18px 2px;-webkit-backdrop-filter:none;backdrop-filter:none}
.arr-editorial .tbody{background:transparent;border:0;border-inline-start:3px solid var(--a);border-radius:0;-webkit-backdrop-filter:none;backdrop-filter:none}
.arr-editorial .timeline{gap:24px}
/* Panel — split: section title pinned at the start, content on the other side */
.arr-panel .sec.cols,.arr-panel .sec.plan,.arr-panel .sec.steps,.arr-panel .sec.gal{display:grid;grid-template-columns:31% 1fr;align-content:center;align-content:safe center;column-gap:5vw;padding:8vh 6vw}
.arr-panel .sec.cols::before,.arr-panel .sec.cols::after,.arr-panel .sec.plan::before,.arr-panel .sec.plan::after,.arr-panel .sec.steps::before,.arr-panel .sec.steps::after,.arr-panel .sec.gal::before,.arr-panel .sec.gal::after{display:none}
.arr-panel .sec.cols>.stitle,.arr-panel .sec.plan>.stitle,.arr-panel .sec.steps>.stitle,.arr-panel .sec.gal>.stitle{grid-column:1;grid-row:1;text-align:start;align-self:center;margin:0;font-size:clamp(28px,3.6vw,54px)}
.arr-panel .sec.cols>.colgrid,.arr-panel .sec.plan>.planlist,.arr-panel .sec.steps>.timeline,.arr-panel .sec.gal>.grid{grid-column:2;grid-row:1;width:auto;max-width:none;margin:0}
.arr-panel .colgrid{grid-template-columns:1fr 1fr}
@media(max-width:820px){.arr-panel .sec.cols,.arr-panel .sec.plan,.arr-panel .sec.steps,.arr-panel .sec.gal{grid-template-columns:1fr}.arr-panel .sec.cols>.stitle,.arr-panel .sec.plan>.stitle,.arr-panel .sec.steps>.stitle,.arr-panel .sec.gal>.stitle{grid-row:auto;margin-bottom:4vh}.arr-panel .sec>[class$="grid"],.arr-panel .planlist,.arr-panel .timeline{grid-column:1}}
/* Minimal — centered single column, borderless, airy */
.arr-minimal .colgrid{grid-template-columns:repeat(auto-fit,minmax(220px,1fr));max-width:840px}
.arr-minimal .grid{grid-template-columns:repeat(auto-fit,minmax(230px,1fr));max-width:900px}
.arr-minimal .planlist,.arr-minimal .timeline{max-width:680px}
.arr-minimal .colcard,.arr-minimal .tbody{background:transparent;border:0;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;text-align:center}
.arr-minimal .colcard h3{border:0}
.arr-minimal .colcard li{list-style:none}
.arr-minimal .colcard li:before{display:none}
.arr-minimal .planrow{background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;-webkit-backdrop-filter:none;backdrop-filter:none;grid-template-columns:1fr;text-align:center;gap:6px}
.arr-minimal .pl-v{justify-items:center}
.arr-minimal .stitle{margin-bottom:8vh}
/* Compact — dense, business-like: more columns, tighter */
.arr-compact .stitle{font-size:clamp(24px,3.6vw,46px);margin-bottom:4vh}
.arr-compact .colgrid{grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.arr-compact .colcard{padding:16px 16px}
.arr-compact .colcard li{font-size:14px;padding-block:6px;padding-inline-start:18px}
.arr-compact .grid{grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px}
.arr-compact .planrow{padding:12px 18px}
.arr-compact .tbody{padding:12px 16px}
.arr-compact .planlist,.arr-compact .timeline{gap:9px}
/* Spotlight — giant centered title, single centered column, dramatic */
.arr-spotlight .sec{align-items:center}
.arr-spotlight .stitle{text-align:center;font-size:clamp(40px,8.5vw,110px);margin-bottom:7vh}
.arr-spotlight .colgrid{grid-template-columns:repeat(auto-fit,minmax(240px,1fr));max-width:960px;margin-inline:auto}
.arr-spotlight .grid{grid-template-columns:repeat(auto-fit,minmax(240px,1fr));max-width:960px;margin-inline:auto}
.arr-spotlight .planlist,.arr-spotlight .timeline{max-width:720px;margin-inline:auto}
.arr-spotlight .colcard{text-align:center}
.arr-spotlight .colcard li{padding-inline-start:0;list-style:none}
.arr-spotlight .colcard li:before{display:none}
.arr-spotlight .colcard h3{border-bottom:0}
/* Stack — bold single-column rows with a heavy accent edge */
.arr-stack .colgrid{grid-template-columns:1fr;gap:14px;max-width:900px}
.arr-stack .colcard{border:0;border-inline-start:4px solid var(--a);border-radius:0;border-start-end-radius:12px;border-end-end-radius:12px;background:var(--a08);padding:20px 22px}
.arr-stack .grid{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.arr-stack .planlist,.arr-stack .timeline{max-width:840px}
.arr-stack .planrow{border-inline-start:4px solid var(--a);border-radius:0;border-start-end-radius:10px;border-end-end-radius:10px}
.arr-stack .stitle{font-size:clamp(30px,5vw,66px);margin-bottom:5vh}
/* Wide — full-bleed, edge-to-edge columns for big screens */
.arr-wide .sec{padding-inline:4vw}
.arr-wide .colgrid{grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:26px;max-width:1400px;width:100%}
.arr-wide .grid{grid-template-columns:repeat(auto-fit,minmax(320px,1fr));max-width:1500px;width:100%}
.arr-wide .planlist,.arr-wide .timeline{max-width:1200px;width:100%}
.arr-wide .stitle{font-size:clamp(30px,6vw,80px)}
/* ===== BACKGROUND TEXTURES ===== */
body.bgfx-dots{background-image:radial-gradient(var(--line) 1.2px,transparent 1.2px);background-size:26px 26px}
body.bgfx-grid{background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:48px 48px}
body.bgfx-diagonal{background-image:repeating-linear-gradient(45deg,var(--line) 0 1px,transparent 1px 26px)}
body.bgfx-mesh{background-image:radial-gradient(at 16% 20%,var(--a20),transparent 42%),radial-gradient(at 84% 74%,var(--g16),transparent 46%),radial-gradient(at 60% 10%,var(--b12),transparent 40%)}
body.bgfx-vignette{background-image:radial-gradient(ellipse 120% 82% at 50% 42%,transparent 44%,rgba(0,0,0,.5) 100%)}
body.light.bgfx-vignette{background-image:radial-gradient(ellipse 120% 82% at 50% 42%,transparent 46%,rgba(0,0,0,.14) 100%)}
body.bgfx-glow{background-image:radial-gradient(at 18% 22%,var(--a26),transparent 44%),radial-gradient(at 82% 80%,var(--b18),transparent 48%)}
body.bgfx-rays{background-image:repeating-conic-gradient(from 0deg at 50% 46%,var(--a07) 0deg 5deg,transparent 5deg 10deg)}
/* export styles */
.clinic{display:flex;align-items:center;gap:8px;margin-bottom:6px;max-width:44vw}
.clinic b{font-size:13px;color:var(--ink);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand .cl-logo{height:34px}
.cl-logo{height:34px;width:auto;max-width:120px;object-fit:contain;background:#fff;border-radius:8px;padding:3px;display:block}
.cl-closing{display:flex;flex-direction:column;align-items:center;gap:8px;margin-top:18px}
.cl-closing .cl-logo{height:72px;max-width:220px;padding:6px;border-radius:12px}
.cl-closing b{font-size:clamp(18px,2.2vw,26px);color:var(--ink);font-weight:700}
.simple-list{list-style:none;width:min(92vw,820px);z-index:2;display:flex;flex-direction:column;gap:14px}
.simple-list li{position:relative;padding:18px 24px;padding-inline-start:58px;border-radius:18px;background:var(--card);border:1px solid var(--line);font-size:clamp(18px,2.4vw,26px);line-height:1.3;color:var(--ink)}
.simple-list li:before{content:'';position:absolute;inset-inline-start:24px;top:50%;width:14px;height:14px;margin-top:-7px;border-radius:50%;background:var(--a)}
.patient .stitle{font-size:clamp(34px,6vw,72px)}
.secnum{font-variant-numeric:tabular-nums;margin-inline-end:.35em;color:var(--a)}
.journal .stitle{text-transform:none;letter-spacing:0;text-align:start;width:min(100%,1000px);border-bottom:1px solid var(--line);padding-bottom:.3em;font-size:clamp(26px,3.6vw,44px)}
.journal .sec{align-items:flex-start}
.journal .closing{align-items:center}
.journal .card{height:auto;padding-top:0;aspect-ratio:auto;overflow:visible;border:0;background:none;cursor:zoom-in}
.journal .card img{position:static;height:auto;aspect-ratio:auto;border:1px solid var(--line);border-radius:4px}
@supports (aspect-ratio:4/3){.journal .card img{aspect-ratio:4/3}}
.journal .card figcaption{position:static;background:none;color:var(--ink);font-weight:400;font-style:italic;font-size:14px;padding:8px 2px 0}
.reflist{width:min(100%,1000px);z-index:2;display:flex;flex-direction:column;gap:12px;list-style:none;color:var(--ink);font-size:clamp(14px,1.6vw,18px);line-height:1.5}
body.frames-thin .card,body.frames-thin .hero-img img,body.frames-thin .ba-slider,body.frames-thin .hs{border:1px solid rgba(255,255,255,.6);border-radius:4px}
body.frames-thin .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))}
body.bgfx-carbon{background-image:linear-gradient(45deg,var(--line) 0 1px,transparent 1px 10px),linear-gradient(-45deg,var(--line) 0 1px,transparent 1px 10px)}
/* right-to-left text: no letter-spacing (it breaks the joined letters), no forced capitals */
html[dir=rtl] *{letter-spacing:0!important;text-transform:none!important}
html[dir=rtl] .name{line-height:1.25}
html[dir=rtl] .stitle{line-height:1.25}
/* phone top bar, clinic part (after the clinic's own rules above, which it overrides): the name may take two lines instead of being cut */
@media(max-width:820px){
.scrollcue{display:none}
.brand{align-items:stretch}
.clinic{margin-bottom:0;max-width:none;gap:7px}
.clinic b{flex:1 1 auto;min-width:0;white-space:normal;text-overflow:clip;font-size:12.5px;line-height:1.2;max-height:2.4em;overflow:hidden;overflow-wrap:break-word}
.brand .cl-logo{flex:none;height:28px;max-width:84px;padding:2px;border-radius:7px}
}
/* fit the screen: nothing sticks out sideways (the same text the share page adds to older pages, see fitCss.ts) */
${FIT_CSS}
/* GENTLE motion for people whose device asks for less motion (this page is a file and cannot read the app's Motion setting, so gentle is what it does): everything still moves, softer and
   about 1.6 times slower; nothing blurs, zooms, flies in from the side or draws in with a wipe. Items rise 10 px and fade; slides and sections cross-fade; the glows barely drift. */
@media (prefers-reduced-motion:reduce){
html,.scroller{scroll-behavior:auto!important}
.js .reveal,.js .card,.js .colcard,.js .planrow,.js .tstep{opacity:0!important;transform:translateY(10px)!important;-webkit-filter:none!important;filter:none!important;clip-path:none!important;transition-property:opacity,transform!important;transition-duration:1.3s!important;transition-timing-function:ease!important}
.js .sec.in .reveal,.js .sec.in .card,.js .sec.in .colcard,.js .sec.in .planrow,.js .sec.in .tstep{opacity:1!important;transform:none!important}
.js .m-cinematic .sec{transform:none!important;transition-duration:1.4s!important}
.glow{-webkit-filter:none!important;filter:none!important;opacity:.16!important}
.m-kinetic .glow{animation-name:drift-soft!important;animation-duration:21s!important}
@keyframes drift-soft{0%{transform:translate(0,0) scale(1)}100%{transform:translate(2vw,1.5vh) scale(1.03)}}
.scrollcue span{animation-duration:2.9s}
.card:hover img{transform:scale(1.03)}
.hs:hover{transform:translateY(-2px) scale(1.02)}
.card img,.hs{transition-duration:.9s!important}
.tstep{transition-duration:1.3s!important}
.lb-zoom.anim{transition-duration:.24s!important}
.lb-strip{transition-duration:.24s!important}
}
/* print: everything in flow on white, no chrome */
@page{margin:12mm}
@media print{
:root{--bg:#fff;--ink:#111;--mut:#555;--card:#f5f5f5;--line:#cfcfcf;--a10:#eee;--a15:#eee;--a40:#ccc;--a08:#f3f3f3}
html,body,.js,.js body{height:auto!important;overflow:visible!important;background:#fff!important;background-image:none!important;color:#111}
.scroller,.js .scroller,.js .m-slides .scroller,.js .m-cinematic .scroller{display:block!important;height:auto!important;overflow:visible!important}
.sec,.js .m-slides .sec,.js .m-cinematic .sec{position:static!important;display:block!important;opacity:1!important;transform:none!important;width:auto!important;min-width:0!important;height:auto!important;min-height:0!important;overflow:visible!important;padding:8mm 0!important;pointer-events:auto!important;break-inside:auto}
.sec::before,.sec::after{display:none!important}
.glow,.nav,.prog,.lb,.scrollcue,.hint,.ba-knob,.ba-handle,.ccmw{display:none!important}
.topbar{position:static!important;padding:0 0 4mm!important}
.brand .gen,.brand .gen-logo{display:none!important}
.js .reveal,.js .card,.js .colcard,.js .planrow,.js .tstep,.reveal,.card,.colcard,.planrow,.tstep{opacity:1!important;transform:none!important;-webkit-filter:none!important;filter:none!important;clip-path:none!important;transition:none!important}
.name{background:none!important;color:#111!important;-webkit-text-fill-color:#111!important}
.stitle{break-after:avoid;page-break-after:avoid;margin-bottom:5mm}
.hero{break-after:page;page-break-after:always}
.card,.colcard,.planrow,.tstep,.clin-card,.simple-list li,.ba-wrap{break-inside:avoid;page-break-inside:avoid}
.card{height:auto!important;padding-top:0!important}
.card img{position:static!important;height:auto!important;width:100%!important}
.card figcaption{position:static!important;color:#111!important;background:none!important;padding:4px 0 0!important}
.grid{grid-template-columns:repeat(3,1fr)!important}
.ba-slider{height:auto!important;padding-top:0!important;aspect-ratio:auto!important;overflow:visible!important;box-shadow:none!important;display:grid!important;grid-template-columns:1fr 1fr;gap:4mm;background:none!important;border:0!important}
.ba-after,.ba-before-wrap{position:static!important;width:auto!important;height:auto!important;background:none!important}
.ba-before,.ba-after{position:static!important;width:100%!important;height:auto!important}
.ba-before-wrap{order:1}.ba-after{order:2}
.ba-tag{position:static!important;display:inline-block;color:#111!important;background:none!important}
.hero-img img{box-shadow:none!important;max-height:90mm!important}
.clin-pic svg{min-width:0!important}
.clin-scroll,.clin-pic{overflow:visible!important}
.hs{display:none!important}
}
</style></head>
<body class="${LIGHT?'light':''} ${JOURNAL?'journal':''} ${PATIENT?'patient':''} ${FRAMES?'frames-'+FRAMES:''} m-${data.motion||'flow'} al-${ALIGN} ${PRE} ${CAPS} arr-${data.arrange||'cards'} bgfx-${data.bgfx||'plain'}">
<div class="prog" id="prog"></div>
<header class="topbar"><div class="brand${(clinicName||clinicLogo)?'':' no-clinic'}">${clinicBlock('clinic')}<span class="gen">${esc(data.generatedBy||'Generated by')}</span><img class="gen-logo" src="${data.logo||''}" alt="CaseCapture"></div>
${data.doctor?`<div class="presenter"><span>${esc(data.presentedBy||'Presented by')}</span><b dir="auto">${esc(data.doctor)}</b></div>`:''}</header>
<nav class="nav" id="nav" aria-label="${esc(WL.sections)}">${navDots}</nav>
<div class="scroller" id="scroller">
${sections.join('\n')}
</div>
<div class="lb" id="lb" role="dialog" aria-modal="true" data-tool="move" data-photo-of="${esc(LB.photoOf)}">
  <div class="lb-tools" id="lbTools" dir="ltr">
    <button class="lt on" data-tool="move" title="${esc(LB.move)}" aria-label="${esc(LB.move)}" aria-pressed="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/></svg></button>
    <button class="lt" data-tool="pen" title="${esc(LB.pen)}" aria-label="${esc(LB.pen)}" aria-pressed="false">&#9998;</button>
    <button class="lt" data-tool="hi" title="${esc(LB.highlighter)}" aria-label="${esc(LB.highlighter)}" aria-pressed="false">&#9639;</button>
    <button class="lt" data-tool="laser" title="${esc(LB.laser)}" aria-label="${esc(LB.laser)}" aria-pressed="false">&#9673;</button>
    <span class="lt-sep"></span>
    <button class="lt" id="lbZoomOut" title="${esc(LB.zoomOut)}" aria-label="${esc(LB.zoomOut)}" disabled>&#8722;</button>
    <button class="lt" id="lbZoomIn" title="${esc(LB.zoomIn)}" aria-label="${esc(LB.zoomIn)}">+</button>
    <button class="lt" id="lbFit" title="${esc(LB.fit)}" aria-label="${esc(LB.fit)}" disabled><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg></button>
    <span class="lt-sep ink"></span>
    <button class="lc on" data-col="#ff3b3b" style="background:#ff3b3b"></button>
    <button class="lc" data-col="#ffd400" style="background:#ffd400"></button>
    <button class="lc" data-col="#22d3ee" style="background:#22d3ee"></button>
    <button class="lc" data-col="#ffffff" style="background:#fff"></button>
    <span class="lt-sep ink"></span>
    <button class="lt ink" id="lbUndo" title="${esc(LB.undo)}">&#8630;</button>
    <button class="lt ink" id="lbClear" title="${esc(LB.clear)}">&#128465;</button>
    <button class="lt" id="lbClose" title="${esc(LB.close)}">&#10005;</button>
  </div>
  <div class="lb-strip" id="lbStrip" role="group" aria-label="${esc(LB.photos)}" dir="${RTL?'rtl':'ltr'}"></div>
  <div class="lb-stage" id="lbStage" dir="ltr"><div class="lb-zoom" id="lbZoom"><img id="lbimg" alt="" draggable="false"><canvas id="lbInk"></canvas><canvas id="lbLaser"></canvas></div></div>
  <div class="lb-hint2">${esc(LB.hint)}</div>
</div>
<script>
(function(){
  var doc=document, root=doc.documentElement;
  var scroller=doc.getElementById('scroller');
  var secs=[].slice.call(doc.querySelectorAll('.sec'));
  var dots=[].slice.call(doc.querySelectorAll('.dot'));
  var prog=doc.getElementById('prog');
  var mode=(doc.body.className.match(/m-([a-z]+)/)||[])[1]||'flow';
  var rtl=root.getAttribute('dir')==='rtl';
  var reduced=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var cur=0, ioFired=false, ticking=false;
  function reveal(i){ if(secs[i]) secs[i].classList.add('in'); }
  function revealAll(){ for(var i=0;i<secs.length;i++) secs[i].classList.add('in'); }
  /* something went wrong: show the page as a plain document (nothing stays hidden) */
  function plain(){ root.className='no-js'; revealAll(); }
  function init(){
    /* every picture's data is in the page once; the other places that show it get the same string here */
    var own={}, k, im, ims;
    ims=doc.querySelectorAll('img[data-own]');
    for(k=0;k<ims.length;k++) own[ims[k].getAttribute('data-own')]=ims[k].getAttribute('src');
    ims=doc.querySelectorAll('img[data-ref]');
    for(k=0;k<ims.length;k++){ var s0=own[ims[k].getAttribute('data-ref')]; if(s0) ims[k].setAttribute('src',s0); }
    function setDots(i){ dots.forEach(function(d,di){d.classList.toggle('on',di===i);}); }
    function setProg(){
      var n=secs.length, p;
      if(mode==='slides'||mode==='cinematic') p=n>1?cur/(n-1):1;
      else { var mx=scroller.scrollHeight-scroller.clientHeight; p=mx>0?scroller.scrollTop/mx:0; }
      prog.style.width=(100*Math.max(0,Math.min(1,p)))+'%';
    }
    function canScroll(el,dy){ return dy>0 ? (el.scrollTop+el.clientHeight<el.scrollHeight-2) : (el.scrollTop>2); }
    function goTo(i){
      i=Math.max(0,Math.min(secs.length-1,i)); cur=i; setDots(i); reveal(i); setProg();
      if(mode==='cinematic'){ secs.forEach(function(s,j){s.classList.toggle('active',j===i);}); secs[i].scrollTop=0; }
      else { try{ secs[i].scrollIntoView({behavior:reduced?'auto':'smooth',block:mode==='slides'?'nearest':'start',inline:mode==='slides'?'start':'nearest'}); }catch(e){ secs[i].scrollIntoView(true); } }
    }
    /* the section under the middle of the screen (works for tall sections, for rows and for right-to-left decks) */
    function pick(){
      var r=scroller.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2, best=cur;
      for(var i=0;i<secs.length;i++){ var b=secs[i].getBoundingClientRect();
        if(mode==='slides'?(b.left<=x&&b.right>x):(b.top<=y&&b.bottom>y)){ best=i; break; } }
      /* the section under the middle of the screen is the one the visitor reads: reveal it here as well (no
         waiting for a postponed IntersectionObserver tick — on a busy phone a section could stay invisible) */
      if(best!==cur){ cur=best; setDots(cur); reveal(best); }
      setProg();
    }
    if(mode!=='cinematic'){
      /* a section is revealed as soon as any part of it is on screen */
      if('IntersectionObserver' in window){
        var io=new IntersectionObserver(function(es){ ioFired=true; es.forEach(function(e){ if(e.isIntersecting||e.intersectionRatio>0) e.target.classList.add('in'); }); },{root:scroller,threshold:0});
        secs.forEach(function(s){io.observe(s);});
        setTimeout(function(){ if(!ioFired) revealAll(); },1500);
      } else revealAll();
      scroller.addEventListener('scroll',function(){ if(ticking) return; ticking=true; (window.requestAnimationFrame||setTimeout)(function(){ ticking=false; pick(); }); },{passive:true});
      if(mode==='slides'){
        var wl=false;
        scroller.addEventListener('wheel',function(e){
          if(Math.abs(e.deltaY)<=Math.abs(e.deltaX)) return;
          if(canScroll(secs[cur],e.deltaY)) return;
          e.preventDefault(); if(wl) return; wl=true; setTimeout(function(){wl=false;},600); goTo(cur+(e.deltaY>0?1:-1));
        },{passive:false});
      }
      if(mode==='parallax'){ scroller.addEventListener('scroll',function(){ var vh=scroller.clientHeight||1,t=scroller.scrollTop; secs.forEach(function(s){ var fr=(s.offsetTop-t)/vh; var gs=s.querySelectorAll('.glow'); for(var i=0;i<gs.length;i++){ gs[i].style.transform='translateY('+(fr*(i?70:120))+'px)'; } var hi=s.querySelector('.hero-img img'); if(hi) hi.style.transform='translateY('+(fr*40)+'px)'; }); },{passive:true}); }
      setDots(0); setProg();
    } else {
      setTimeout(function(){ goTo(0); },30);
      var sx=0,sy=0,st=0;
      scroller.addEventListener('touchstart',function(e){ sx=e.touches[0].clientX; sy=e.touches[0].clientY; st=secs[cur].scrollTop; },{passive:true});
      scroller.addEventListener('touchend',function(e){
        var dx=e.changedTouches[0].clientX-sx, dy=e.changedTouches[0].clientY-sy, ax=Math.abs(dx), ay=Math.abs(dy);
        if(Math.max(ax,ay)<=50) return;
        var s=secs[cur];
        if(ax>ay){ goTo(cur+((dx<0)!==rtl?1:-1)); return; }
        /* a vertical swipe turns the page only when the section did not scroll and is at its end (or start) */
        if(s.scrollTop!==st) return;
        if(dy<0){ if(!canScroll(s,1)) goTo(cur+1); } else if(!canScroll(s,-1)) goTo(cur-1);
      },{passive:true});
      var wlock=false;
      scroller.addEventListener('wheel',function(e){
        var dy=e.deltaY||e.deltaX, s=secs[cur];
        if(canScroll(s,dy)) return;
        e.preventDefault(); if(wlock) return; wlock=true; setTimeout(function(){wlock=false;},720); goTo(cur+(dy>0?1:-1));
      },{passive:false});
    }
    dots.forEach(function(d){d.onclick=function(){goTo(+d.getAttribute('data-i'));};});
    doc.addEventListener('keydown',function(e){
      if(window.__lbOpen&&window.__lbOpen()){ if(e.key==='Escape'&&window.__lbClose)window.__lbClose(); else if(window.__lbKey)window.__lbKey(e); return; }
      var t=e.target, tag=t&&t.tagName;
      if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT') return;
      if(t&&t.getAttribute&&t.getAttribute('data-ba')){ if(e.key==='ArrowLeft'||e.key==='ArrowRight') return; }
      if((tag==='BUTTON'||tag==='A')&&(e.key===' '||e.key==='Enter')) return;
      var next=e.key==='ArrowDown'||e.key==='PageDown'||e.key===' '||e.key===(rtl?'ArrowLeft':'ArrowRight');
      var prev=e.key==='ArrowUp'||e.key==='PageUp'||e.key===(rtl?'ArrowRight':'ArrowLeft');
      if(!next&&!prev) return;
      e.preventDefault();
      var s=secs[cur], dy=next?1:-1;
      if((mode==='cinematic'||mode==='slides')&&canScroll(s,dy)){ s.scrollBy?s.scrollBy(0,dy*s.clientHeight*.85):(s.scrollTop+=dy*s.clientHeight*.85); return; }
      goTo(cur+dy);
    });
    /* lightbox: move and zoom, pen, highlighter and laser. One transform (translate + scale) on #lbZoom carries the picture AND both
       canvases, so marks stay on the anatomy. The maths is the same code the tests run (features/export/html/lightboxZoom.ts). */
    var LZ=${lightboxMathSource()};
    var lb=doc.getElementById('lb'),lbimg=doc.getElementById('lbimg'),stage=doc.getElementById('lbStage'),wrap=doc.getElementById('lbZoom');
    var ink=doc.getElementById('lbInk'),laser=doc.getElementById('lbLaser');
    var inkCtx=ink.getContext('2d'),laserCtx=laser.getContext('2d');
    var tools=doc.getElementById('lbTools'),strip=doc.getElementById('lbStrip'),hint2=doc.querySelector('.lb-hint2');
    /* the words come from the page, not from this script: the script is then the same text in every language */
    var LBW={photoOf:lb.getAttribute('data-photo-of')||'Photo {{n}} of {{total}}'};
    var bZoomIn=doc.getElementById('lbZoomIn'),bZoomOut=doc.getElementById('lbZoomOut'),bFit=doc.getElementById('lbFit');
    var tool='move',color='#ff3b3b',drawing=false,drawType='',lx=0,ly=0,undoStack=[],laserPts=[],rafOn=false;
    /* the pictures of the page, in the order they appear (each once): a swipe moves to the next or the previous one. Read when a picture
       is opened, not before: the big pictures are only put into their <img> when they come into view, so earlier the list would be short. */
    var lbOpeners=[],lbSrcs=[],lbLabels=[],lbAt=-1,thumbs=[];
    /* zs: the zoom state. zPts/zIds: the fingers (or the mouse) that are down. zPrev: where the first two were at the last move. */
    var zs={s:1,x:0,y:0},zPts={},zIds=[],zPrev=null,zPan=null,zDownAt=null,zLastTap=null,zNoDraw=false,zNoClick=false,zAnim=0;
    /* zRaw: where a one-finger pull on a zoomed picture would have put it with no limits at all; zBand: the rubber band shown beyond a limit (a third of the overshoot).
       zs itself is never out of range. lbPadT / lbPadB: the room kept free above (tools and strip) and below (the hint) the picture. */
    var zRaw=null,zBand={x:0,y:0},lbPadT=0,lbPadB=0,STRIP_H=70;
    /* the view the picture may move in is the lightbox minus that room, so the picture is never hidden behind the tools or the strip */
    function geom(){var r=stage.getBoundingClientRect(),L=lb.getBoundingClientRect();return {w:r.width,h:r.height,vw:L.width,vh:L.height-lbPadT-lbPadB,ox:r.left-L.left,oy:r.top-L.top-lbPadT,rl:r.left,rt:r.top};}
    /* put the zoom state on screen (after limiting it); anim = a short ease for buttons and double-tap, never for a live gesture */
    function zApply(anim){
      var g=geom();
      if(g.w>=1&&g.h>=1)zs=LZ.clampView(zs,g);
      clearTimeout(zAnim);
      if(anim){wrap.classList.add('anim');zAnim=setTimeout(function(){wrap.classList.remove('anim');},reduced?260:200);}else wrap.classList.remove('anim');
      wrap.style.transform='translate('+(zs.x+zBand.x)+'px,'+(zs.y+zBand.y)+'px) scale('+zs.s+')';
      lb.setAttribute('data-z',zs.s>1.001?'1':'0');
      bZoomIn.disabled=zs.s>=LZ.MAX_SCALE-0.001;bZoomOut.disabled=bFit.disabled=zs.s<=1.001;
    }
    function zFit(anim){zs={s:1,x:0,y:0};zApply(anim);}
    /* zoom by a factor around the middle of the screen (buttons and keys) */
    function zStep(f){var g=geom();if(g.w<1||g.h<1)return;zs=LZ.zoomAt(zs,zs.s*f,g.vw/2-g.ox,g.vh/2-g.oy);zApply(true);}
    /* a finger / the mouse -> a place on the picture, in canvas pixels */
    function pos(cx,cy){var g=geom(),p=LZ.toPicture(zs,cx-g.rl,cy-g.rt);return {x:p.x*ink.width/(g.w||1),y:p.y*ink.height/(g.h||1),inside:p.x>=0&&p.y>=0&&p.x<=g.w&&p.y<=g.h};}
    function hexA(hx,a){var n=parseInt(hx.slice(1),16);return 'rgba('+((n>>16)&255)+','+((n>>8)&255)+','+(n&255)+','+a+')';}
    function sizeCanvas(){var r=stage.getBoundingClientRect();[ink,laser].forEach(function(cv){cv.width=Math.max(1,Math.round(r.width));cv.height=Math.max(1,Math.round(r.height));});}
    function clearInk(){inkCtx.clearRect(0,0,ink.width,ink.height);undoStack=[];}
    function pushUndo(){try{undoStack.push(inkCtx.getImageData(0,0,ink.width,ink.height));if(undoStack.length>25)undoStack.shift();}catch(e){}}
    /* line widths are divided by the zoom, so a mark is as thick on screen as it was at fit size */
    function seg(x0,y0,x1,y1,e){inkCtx.lineCap='round';inkCtx.lineJoin='round';var k=1/zs.s;
      if(tool==='hi'){inkCtx.strokeStyle=hexA(color,.3);inkCtx.lineWidth=Math.max(.5,20*k);}
      else{var pr=(e&&e.pointerType==='pen'&&e.pressure)?e.pressure:0.5;inkCtx.strokeStyle=color;inkCtx.lineWidth=Math.max(.4,(2.4+pr*5)*k);}
      inkCtx.beginPath();inkCtx.moveTo(x0,y0);inkCtx.lineTo(x1,y1);inkCtx.stroke();}
    /* a second finger arrived: the stroke in progress was not meant, take it back */
    function setDrawing(v){drawing=!!v;if(v)lb.setAttribute('data-draw','1');else lb.removeAttribute('data-draw');}
    function cancelStroke(){if(drawing){setDrawing(false);if(undoStack.length){try{inkCtx.putImageData(undoStack.pop(),0,0);}catch(e){}}}}
    function laserLoop(){ if(!lb.classList.contains('on')){rafOn=false;return;}
      var now=performance.now(),k=1/zs.s;laserCtx.clearRect(0,0,laser.width,laser.height);
      laserPts=laserPts.filter(function(p){return now-p.t<650;});
      for(var i=0;i<laserPts.length;i++){var p=laserPts[i],a=1-(now-p.t)/650;laserCtx.beginPath();laserCtx.arc(p.x,p.y,3*k,0,6.29);laserCtx.fillStyle='rgba(255,40,40,'+(a*0.45)+')';laserCtx.fill();}
      if(laserPts.length){var L=laserPts[laserPts.length-1],g=laserCtx.createRadialGradient(L.x,L.y,0,L.x,L.y,18*k);g.addColorStop(0,'rgba(255,70,70,.95)');g.addColorStop(1,'rgba(255,0,0,0)');laserCtx.fillStyle=g;laserCtx.beginPath();laserCtx.arc(L.x,L.y,18*k,0,6.29);laserCtx.fill();}
      requestAnimationFrame(laserLoop);}
    function selTool(t){tool=t;lb.setAttribute('data-tool',t);[].slice.call(tools.querySelectorAll('[data-tool]')).forEach(function(x){var on=x.getAttribute('data-tool')===t;x.classList.toggle('on',on);x.setAttribute('aria-pressed',on?'true':'false');});}
    function zForget(){zPts={};zIds=[];zPrev=null;zPan=null;zDownAt=null;zLastTap=null;zNoDraw=false;setDrawing(false);zRaw=null;zBand={x:0,y:0};lb.classList.remove('grabbing');}
    /* the pictures in the viewer's order: sorted by data-lb (category by category, see viewerOrder.ts); an opener without one (an older page) keeps its place in the page, after the others */
    function readList(){
      var items=[];
      lbOpeners.forEach(function(c){var t=srcOf(c);if(!t)return;var nn=c.getAttribute('data-lb'),n=(nn!==null&&nn!==''&&!isNaN(+nn))?+nn:null,lab=c.getAttribute('data-lbc')||'';
        for(var k=0;k<items.length;k++){ if(items[k].src===t){ if(items[k].n===null&&n!==null){items[k].n=n;items[k].label=lab;} return; } }
        items.push({src:t,i:items.length,n:n,label:lab}); });
      items.sort(function(a,b){ if((a.n===null)!==(b.n===null))return a.n===null?1:-1; if(a.n!==b.n)return a.n-b.n; return a.i-b.i; });
      lbSrcs=items.map(function(x){return x.src;}); lbLabels=items.map(function(x){return x.label;});
    }
    /* the thumbnail strip: one real button per picture (the same data as the big one, so no extra bytes), a small chip before the first of each category */
    function buildStrip(){
      strip.innerHTML='';thumbs=[];
      if(lbSrcs.length<2)return;
      var prev=null;
      lbSrcs.forEach(function(s,i){
        var lab=lbLabels[i]||'';
        if(lab&&lab!==prev){var ch=doc.createElement('span');ch.className='lb-chip';ch.setAttribute('aria-hidden','true');ch.textContent=lab;strip.appendChild(ch);}
        prev=lab;
        var b=doc.createElement('button');b.type='button';b.className='lb-thumb';
        b.setAttribute('aria-label',(lab?lab+', ':'')+LBW.photoOf.replace('{{n}}',String(i+1)).replace('{{total}}',String(lbSrcs.length)));
        var im=doc.createElement('img');im.alt='';im.setAttribute('loading','lazy');im.setAttribute('decoding','async');im.draggable=false;im.src=s;
        b.appendChild(im);
        b.addEventListener('click',function(){ if(i!==lbAt)openLB(lbSrcs[i]); });
        strip.appendChild(b);thumbs.push(b);
      });
    }
    /* the current picture's thumbnail is outlined (aria-current) and kept in view */
    function markStrip(){
      for(var i=0;i<thumbs.length;i++){ if(i===lbAt)thumbs[i].setAttribute('aria-current','true'); else thumbs[i].removeAttribute('aria-current'); }
      var cur=thumbs[lbAt];
      if(cur&&cur.scrollIntoView){ try{ cur.scrollIntoView({inline:'center',block:'nearest',behavior:reduced?'auto':'smooth'}); }catch(e){ try{cur.scrollIntoView();}catch(e2){} } }
    }
    /* the strip sits directly under the tools, wherever they end (they wrap to two rows on a narrow screen) */
    function placeStrip(){ var tb=tools.getBoundingClientRect().bottom; strip.style.top=(tb>0?Math.round(tb+6):6)+'px'; }
    /* room for the tools and the strip above the picture, and for the hint below it: worked out here (the tools wrap, notches differ) and handed to the picture's
       largest height and to geom(). The tools are measured at their tallest (the pen shows its colours too) so choosing a tool never moves the picture. A screen
       shorter than 420 px has no strip. Not laid out yet (a zero-size tools box) = no room kept. */
    function layout(){
      var top=0,bot=0,mh='';
      try{
        var L=lb.getBoundingClientRect(),tb=tools.getBoundingClientRect().bottom;
        if(tb>0&&L.height>0){
          var cur=lb.getAttribute('data-tool');lb.setAttribute('data-tool','pen');
          var tmax=tools.getBoundingClientRect().bottom;lb.setAttribute('data-tool',cur);
          top=Math.ceil(Math.max(tb,tmax))+8;
          if(lbSrcs.length>1&&(window.innerHeight||L.height)>=420)top+=STRIP_H+6;
          var hb=hint2.getBoundingClientRect();
          if(hb.height>0)bot=Math.max(0,Math.ceil(L.bottom-hb.top)+4);
          mh=Math.max(120,Math.floor(L.height-top-bot-8))+'px';
        }
      }catch(e){}
      lbPadT=top;lbPadB=bot;
      lb.style.paddingTop=top?top+'px':'';lb.style.paddingBottom=bot?bot+'px':'';
      if(mh)lb.style.setProperty('--lb-maxh',mh);else lb.style.removeProperty('--lb-maxh');
      placeStrip();
    }
    /* while the viewer is open the page itself must not zoom: the viewport asks for a scale of 1 (put back exactly on close) */
    var vmeta=doc.querySelector('meta[name="viewport"]'),vmetaWas=null;
    function vpLock(){ if(!vmeta||vmetaWas!==null)return; vmetaWas=vmeta.getAttribute('content')||''; vmeta.setAttribute('content',vmetaWas+(vmetaWas?',':'')+'maximum-scale=1'); }
    function vpFree(){ if(!vmeta||vmetaWas===null)return; vmeta.setAttribute('content',vmetaWas); vmetaWas=null; }
    function openLB(src){ if(!lb.classList.contains('on')||lbSrcs.indexOf(src)<0){readList();buildStrip();} lbimg.src=src; lbAt=lbSrcs.indexOf(src); lb.classList.add('on'); vpLock(); laserPts=[]; zForget(); wrap.style.opacity=''; selTool('move'); layout(); markStrip(); zFit(false);
      var setup=function(){sizeCanvas();clearInk();zApply(false);};
      if(lbimg.complete&&lbimg.naturalWidth){setTimeout(setup,20);} else {lbimg.onload=function(){setTimeout(setup,10);};}
      if(!rafOn){rafOn=true;requestAnimationFrame(laserLoop);} }
    function closeLB(){ lb.classList.remove('on'); vpFree(); lbimg.removeAttribute('src'); clearInk(); laserCtx.clearRect(0,0,laser.width,laser.height); laserPts=[]; zForget(); wrap.style.opacity=''; zFit(false); }
    /* the next (+1) or previous (-1) picture of the page, round and round; marks belong to the picture they were drawn on and are not carried over */
    function goLB(d){ if(lbSrcs.length<2||lbAt<0)return; openLB(lbSrcs[(lbAt+d+lbSrcs.length)%lbSrcs.length]); }
    window.__lbGo=goLB; window.__lbList=function(){return {at:lbAt,srcs:lbSrcs.map(function(x){return x.slice(0,24);}),labels:lbLabels.slice(),openers:lbOpeners.length};};
    window.__lbClose=closeLB; window.__lbOpen=function(){return lb.classList.contains('on');};
    /* keys while the lightbox is open: + / - / 0 (and the arrows to move when zoomed in); Ctrl+key stays the browser's own page zoom */
    window.__lbKey=function(e){
      if(e.ctrlKey||e.metaKey||e.altKey)return;
      var k=e.key;
      if(k==='+'||k==='='||k==='Add')zStep(1.5);
      else if(k==='-'||k==='_'||k==='Subtract')zStep(1/1.5);
      else if(k==='0')zFit(true);
      else if(zs.s<=1.001&&k==='ArrowLeft')goLB(-1);
      else if(zs.s<=1.001&&k==='ArrowRight')goLB(1);
      else if(zs.s>1.001&&k==='ArrowLeft'){zs={s:zs.s,x:zs.x+60,y:zs.y};zApply(false);}
      else if(zs.s>1.001&&k==='ArrowRight'){zs={s:zs.s,x:zs.x-60,y:zs.y};zApply(false);}
      else if(zs.s>1.001&&k==='ArrowUp'){zs={s:zs.s,x:zs.x,y:zs.y+60};zApply(false);}
      else if(zs.s>1.001&&k==='ArrowDown'){zs={s:zs.s,x:zs.x,y:zs.y-60};zApply(false);}
      else return;
      e.preventDefault();
    };
    function srcOf(el){ var i2=el.tagName==='IMG'?el:el.querySelector('img'); return i2&&(i2.currentSrc||i2.getAttribute('src')); }
    [].slice.call(doc.querySelectorAll('.card,.hs,.hero-img img')).forEach(function(c){c.style.cursor='zoom-in';lbOpeners.push(c);c.addEventListener('click',function(){var s=srcOf(c);if(s)openLB(s);});});
    [].slice.call(tools.querySelectorAll('[data-tool]')).forEach(function(bn){bn.onclick=function(){selTool(bn.getAttribute('data-tool'));};});
    [].slice.call(tools.querySelectorAll('[data-col]')).forEach(function(bn){bn.onclick=function(){color=bn.getAttribute('data-col');[].slice.call(tools.querySelectorAll('[data-col]')).forEach(function(x){x.classList.toggle('on',x===bn);});};});
    bZoomIn.onclick=function(){zStep(1.5);};
    bZoomOut.onclick=function(){zStep(1/1.5);};
    bFit.onclick=function(){zFit(true);};
    doc.getElementById('lbUndo').onclick=function(){if(undoStack.length){inkCtx.putImageData(undoStack.pop(),0,0);}};
    doc.getElementById('lbClear').onclick=function(){clearInk();};
    doc.getElementById('lbClose').onclick=function(){closeLB();};
    /* a finger tap on a toolbar button acts on lifting the finger: right after a one-finger drag of the picture, Chrome on phones
       sends no click for the next tap, so the button would need a second tap. The native click that may still follow is ignored. */
    var tbAt=0;
    function tapGuard(box){
      var tbDown=null;
      box.addEventListener('pointerdown',function(e){tbDown=(e.pointerType==='touch'||e.pointerType==='pen')&&e.target.closest?{id:e.pointerId,b:e.target.closest('button'),x:e.clientX,y:e.clientY}:null;},true);
      box.addEventListener('pointerup',function(e){var d=tbDown;tbDown=null;if(!d||!d.b||d.id!==e.pointerId||d.b.disabled)return;
        var b2=e.target.closest&&e.target.closest('button');if(b2!==d.b||Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)>12)return;tbAt=Date.now();d.b.click();},true);
      box.addEventListener('click',function(e){if(e.isTrusted&&Date.now()-tbAt<700){e.stopPropagation();e.preventDefault();}},true);
    }
    tapGuard(tools);tapGuard(strip);
    /* a tap on the dark edge closes; not after a drag or a pinch, and not while zoomed in (there is hardly any edge left to aim at) */
    lb.addEventListener('click',function(e){if(e.target!==lb)return;if(zNoClick||zs.s>1.001){zNoClick=false;return;}closeLB();});
    lb.addEventListener('dragstart',function(e){e.preventDefault();});
    /* ---- gestures: one set of handlers for pointer events (fingers, mouse, stylus); touch + mouse events feed the same ones in old browsers ---- */
    function zDown(id,x,y,type,btn,e){
      if(!lb.classList.contains('on')||zPts[id])return;
      if(drawing&&drawType==='pen'&&type==='touch')return; /* a palm resting while the stylus draws */
      if(type==='mouse'&&btn>1)return;
      clearTimeout(zAnim);wrap.classList.remove('anim');
      zPts[id]={x:x,y:y};zIds.push(id);
      if(zIds.length===2){ /* two fingers: pinch (and drag) in every tool */
        cancelStroke();zPan=null;zDownAt=null;zLastTap=null;zNoClick=true;lb.classList.remove('grabbing');
        if(zRaw){zRaw=null;zBand={x:0,y:0};wrap.style.opacity='';} /* a pinch in the same gesture cancels a pull */
        zPrev=[{x:zPts[zIds[0]].x,y:zPts[zIds[0]].y},{x:zPts[zIds[1]].x,y:zPts[zIds[1]].y}];
        if(e&&e.cancelable)e.preventDefault();
        return;
      }
      if(zIds.length>2)return;
      zNoDraw=false;zNoClick=false;zRaw=null;zBand={x:0,y:0};zDownAt={x:x,y:y,t:Date.now(),moved:false};
      if(type==='mouse'&&btn===1){zPan={x:x,y:y};lb.classList.add('grabbing');if(e&&e.cancelable)e.preventDefault();return;} /* middle button drags in any tool */
      if(tool==='move'){zPan={x:x,y:y};if(zs.s>1.001)lb.classList.add('grabbing');return;}
      var p=pos(x,y);
      if(tool==='laser'){laserPts.push({x:p.x,y:p.y,t:performance.now()});return;}
      if(!p.inside)return;
      setDrawing(true);drawType=type;pushUndo();lx=p.x;ly=p.y;seg(p.x,p.y,p.x+0.01,p.y+0.01,e);if(e&&e.cancelable)e.preventDefault();
    }
    function zMove(id,x,y,e){
      var q=zPts[id];
      if(!q){ /* the mouse over the picture, no button down: the laser follows it */
        if(tool==='laser'&&zIds.length===0&&lb.classList.contains('on')){var h=pos(x,y);laserPts.push({x:h.x,y:h.y,t:performance.now()});}
        return;
      }
      q.x=x;q.y=y;
      if(zIds.length>=2&&zPrev){
        var g=geom(),A=zPts[zIds[0]],B=zPts[zIds[1]];
        zs=LZ.pinch(zs,{x:zPrev[0].x-g.rl,y:zPrev[0].y-g.rt},{x:zPrev[1].x-g.rl,y:zPrev[1].y-g.rt},{x:A.x-g.rl,y:A.y-g.rt},{x:B.x-g.rl,y:B.y-g.rt});
        zPrev=[{x:A.x,y:A.y},{x:B.x,y:B.y}];
        zApply(false);
        if(e&&e.cancelable)e.preventDefault();
        return;
      }
      if(zDownAt&&!zDownAt.moved&&Math.abs(x-zDownAt.x)+Math.abs(y-zDownAt.y)>10){zDownAt.moved=true;zNoClick=true;}
      if(zPan){
        if(zs.s<=1.001&&zDownAt&&tool==='move'){ /* at fit size the picture follows the finger: sideways towards the next picture, upwards towards closing */
          var fx=x-zDownAt.x,fy=y-zDownAt.y;clearTimeout(zAnim);wrap.classList.remove('anim');
          wrap.style.transform='translate('+fx+'px,'+fy+'px) scale(1)';wrap.style.opacity=fy<0?String(Math.max(.35,1+fy/400)):'';
          zPan={x:x,y:y};if(e&&e.cancelable)e.preventDefault();return;
        }
        var pdx=x-zPan.x,pdy=y-zPan.y;zPan={x:x,y:y};
        if(tool==='move'&&zDownAt&&zIds.length===1){ /* zoomed in, one finger: the picture moves freely; pulled on past a limit it follows a third of the pull (a rubber band) */
          var g3=geom();
          zRaw=zRaw||{s:zs.s,x:zs.x,y:zs.y};zRaw={s:zRaw.s,x:zRaw.x+pdx,y:zRaw.y+pdy};
          zs=LZ.clampView(zRaw,g3);
          var ov=LZ.overshoot(zRaw,g3);
          zBand={x:0.3*(ov.left-ov.right),y:0.3*(ov.top-ov.bottom)};
          wrap.style.opacity=ov.bottom>0?String(Math.max(.35,1-ov.bottom/400)):'';
          zApply(false);return;
        }
        zs={s:zs.s,x:zs.x+pdx,y:zs.y+pdy};zApply(false);return;}
      if(drawing){var p=pos(x,y);seg(lx,ly,p.x,p.y,e);lx=p.x;ly=p.y;if(e&&e.cancelable)e.preventDefault();return;}
      if(tool==='laser'&&!zNoDraw){var l2=pos(x,y);laserPts.push({x:l2.x,y:l2.y,t:performance.now()});}
    }
    function zUp(id){
      var q=zPts[id];
      if(!q)return;
      var was=zIds.length;
      zIds.splice(zIds.indexOf(id),1);delete zPts[id];
      if(was>=2){ /* a finger left the pinch */
        zDownAt=null;zLastTap=null;zNoDraw=true;
        if(zIds.length>=2){zPrev=[{x:zPts[zIds[0]].x,y:zPts[zIds[0]].y},{x:zPts[zIds[1]].x,y:zPts[zIds[1]].y}];return;}
        zPrev=null;
        if(zIds.length===1&&tool==='move'){var r=zPts[zIds[0]];zPan={x:r.x,y:r.y};if(zs.s>1.001)lb.classList.add('grabbing');}
        return;
      }
      var wasPan=!!zPan;
      setDrawing(false);zPan=null;zNoDraw=false;lb.classList.remove('grabbing');
      var d=zDownAt;zDownAt=null;
      /* zoomed in, Move tool, one finger and never a pinch (the pinch took zDownAt away): a pull past a limit. Up past the bottom closes, sideways turns the page, less springs back. */
      if(zRaw){
        var raw=zRaw,band=zBand;zRaw=null;zBand={x:0,y:0};
        if(wasPan&&d&&d.moved&&tool==='move'&&zs.s>1.001){
          var ov2=LZ.overshoot(raw,geom()),sideO=Math.max(ov2.left,ov2.right);wrap.style.opacity='';
          if(ov2.bottom>=80&&ov2.bottom>sideO*1.5){closeLB();return;}
          if(sideO>=70&&sideO>Math.max(ov2.bottom,ov2.top)*1.5&&lbSrcs.length>1){goLB(ov2.right>ov2.left?1:-1);return;}
          if(band.x||band.y)zApply(true);
          return;
        }
        wrap.style.opacity='';
      }
      /* a swipe at fit size (Move tool): sideways = the next or previous picture, upwards = close; anything shorter springs back */
      if(wasPan&&d&&d.moved&&zs.s<=1.001&&tool==='move'){
        var dx=q.x-d.x,dy=q.y-d.y;wrap.style.opacity='';
        if(dy<-80&&-dy>Math.abs(dx)*1.5){closeLB();return;}
        if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5){goLB(dx<0?1:-1);return;}
        zApply(true);return;
      }
      /* double-tap / double-click (Move tool): fit <-> 2.5x at that point */
      if(tool==='move'&&d&&!d.moved&&Date.now()-d.t<350){
        var now=Date.now();
        if(zLastTap&&now-zLastTap.t<350&&Math.abs(zLastTap.x-q.x)+Math.abs(zLastTap.y-q.y)<60){
          zLastTap=null;zNoClick=true;
          var g2=geom();
          zs=LZ.zoomAt(zs,LZ.doubleTarget(zs.s),q.x-g2.rl,q.y-g2.rt);
          zApply(true);
        } else zLastTap={t:now,x:q.x,y:q.y};
      }
    }
    function zSkip(t){return !!(t&&(tools.contains(t)||strip.contains(t)));}
    if(window.PointerEvent){
      lb.addEventListener('pointerdown',function(e){if(zSkip(e.target))return;zDown(e.pointerId,e.clientX,e.clientY,e.pointerType||'mouse',e.button,e);},{passive:false});
      lb.addEventListener('pointermove',function(e){if(!zIds.length&&zSkip(e.target))return;zMove(e.pointerId,e.clientX,e.clientY,e);},{passive:false});
      window.addEventListener('pointerup',function(e){zUp(e.pointerId);});
      window.addEventListener('pointercancel',function(e){zUp(e.pointerId);});
    } else {
      lb.addEventListener('mousedown',function(e){if(zSkip(e.target))return;zDown('m',e.clientX,e.clientY,'mouse',e.button,e);});
      window.addEventListener('mousemove',function(e){zMove('m',e.clientX,e.clientY,e);});
      window.addEventListener('mouseup',function(){zUp('m');});
      lb.addEventListener('touchstart',function(e){if(zSkip(e.target))return;for(var i=0;i<e.changedTouches.length;i++){var t=e.changedTouches[i];zDown('t'+t.identifier,t.clientX,t.clientY,'touch',0,e);}},{passive:false});
      lb.addEventListener('touchmove',function(e){if(e.cancelable)e.preventDefault();for(var i=0;i<e.changedTouches.length;i++){var t=e.changedTouches[i];zMove('t'+t.identifier,t.clientX,t.clientY,null);}},{passive:false});
      var tEnd=function(e){for(var i=0;i<e.changedTouches.length;i++)zUp('t'+e.changedTouches[i].identifier);};
      lb.addEventListener('touchend',tEnd);
      lb.addEventListener('touchcancel',tEnd);
    }
    /* while the viewer is open, two fingers (and Safari's pinch gestures) anywhere on the page belong to the viewer, never to the page: the same in both branches above */
    doc.addEventListener('touchmove',function(e){if(lb.classList.contains('on')&&e.touches&&e.touches.length>1&&e.cancelable)e.preventDefault();},{passive:false});
    ['gesturestart','gesturechange','gestureend'].forEach(function(n){doc.addEventListener(n,function(e){if(lb.classList.contains('on'))e.preventDefault();},{passive:false});});
    /* mouse wheel and trackpad pinch (a wheel with Ctrl): zoom around the pointer, and keep the page behind from scrolling or zooming */
    lb.addEventListener('wheel',function(e){
      if(!lb.classList.contains('on'))return;
      e.preventDefault();
      var g=geom();if(g.w<1||g.h<1)return;
      zs=LZ.zoomAt(zs,zs.s*LZ.wheelFactor(e.deltaY,e.deltaMode,e.ctrlKey,g.vh),e.clientX-g.rl,e.clientY-g.rt);
      zApply(false);
    },{passive:false});
    /* a resized window (a phone turned, the address bar sliding away): the pictures keep their marks and the picture stays in view */
    function relayout(){
      if(!lb.classList.contains('on'))return;
      layout();
      try{
        var r=stage.getBoundingClientRect(),nw=Math.max(1,Math.round(r.width)),nh=Math.max(1,Math.round(r.height));
        if(nw!==ink.width||nh!==ink.height){
          var snap=doc.createElement('canvas'),ow=ink.width,oh=ink.height;snap.width=ow;snap.height=oh;snap.getContext('2d').drawImage(ink,0,0);
          sizeCanvas();undoStack=[];inkCtx.drawImage(snap,0,0,ow,oh,0,0,ink.width,ink.height);
        }
      }catch(e){}
      zApply(false);
    }
    window.addEventListener('resize',relayout);
    if(window.ResizeObserver){ try{ new ResizeObserver(function(){ if(lb.classList.contains('on'))placeStrip(); }).observe(tools); }catch(e){} }
    /* before / after: left-to-right geometry in every language; vertical swipes still scroll the page, horizontal ones move the handle */
    [].forEach.call(doc.querySelectorAll('.ba-slider'),function(bs){
      var bw=bs.querySelector('.ba-before-wrap'),bimg=bs.querySelector('.ba-before'),h=bs.querySelector('.ba-handle');
      var pct=50;
      function syncW(){var r=bs.getBoundingClientRect();bimg.style.width=r.width+'px';bimg.style.height=r.height+'px';}
      function put(p){pct=Math.max(0,Math.min(100,p));bw.style.width=pct+'%';h.style.left=pct+'%';bs.setAttribute('aria-valuenow',String(Math.round(pct)));syncW();}
      function set(px){var r=bs.getBoundingClientRect();put(100*(px-r.left)/(r.width||1));}
      syncW();window.addEventListener('resize',syncW);
      [].forEach.call(bs.querySelectorAll('img'),function(im2){ if(im2.complete) syncW(); else im2.addEventListener('load',syncW); });
      var drag=false;
      if(window.PointerEvent){
        bs.addEventListener('pointerdown',function(e){drag=true;set(e.clientX);try{bs.setPointerCapture(e.pointerId);}catch(x){}});
        bs.addEventListener('pointermove',function(e){if(drag)set(e.clientX);});
        bs.addEventListener('pointerup',function(){drag=false;});
        bs.addEventListener('pointercancel',function(){drag=false;});
      } else {
        bs.addEventListener('mousedown',function(e){drag=true;set(e.clientX);});
        window.addEventListener('mousemove',function(e){if(drag)set(e.clientX);});
        window.addEventListener('mouseup',function(){drag=false;});
        var tx=0,ty=0,horiz=false;
        bs.addEventListener('touchstart',function(e){drag=true;horiz=false;tx=e.touches[0].clientX;ty=e.touches[0].clientY;set(tx);},{passive:false});
        bs.addEventListener('touchmove',function(e){ if(!drag)return; var x=e.touches[0].clientX,y=e.touches[0].clientY; if(!horiz&&Math.abs(x-tx)>Math.abs(y-ty))horiz=true; if(horiz){ if(e.cancelable)e.preventDefault(); set(x);} },{passive:false});
        bs.addEventListener('touchend',function(){drag=false;});
      }
      bs.addEventListener('keydown',function(e){ if(e.key==='ArrowLeft'){put(pct-5);e.preventDefault();} else if(e.key==='ArrowRight'){put(pct+5);e.preventDefault();} });
    });
  }
  try{ init(); }catch(err){ plain(); }
})();
<\/script>
</body></html>`;

  // Resolve the picture markers: the best-placed use of each picture carries its data, the others refer to it.
  const best=new Map(); // src -> index of the use that keeps the data
  uses.forEach((u,i)=>{ const b=best.get(u.src); if(b===undefined||u.prio<uses[b].prio) best.set(u.src,i); });
  const ids=new Map(); let nextId=0;
  best.forEach((_i,src)=>ids.set(src,nextId++));
  html=html.replace(/@@PH(\d+)@@/g,(_m,n)=>{
    const u=uses[+n]; const id=ids.get(u.src); const owner=best.get(u.src)===+n;
    return owner?`<img src="${u.src}" data-own="${id}" decoding="async" ${u.attrs}>`:`<img data-ref="${id}" decoding="async" ${u.attrs}>`;
  });
  html=html.replace(/@@PC([\d,]+)@@/g,(_m,list)=>list.split(',').some(n=>best.get(uses[+n].src)!==+n)?' js-only':'');
  return html;
}
