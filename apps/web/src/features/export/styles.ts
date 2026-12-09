/* Style catalogs ported from the v1 prototype. */
export const MOTIONS: Record<string, { name: string; ic: string }> = {flow:{name:'Flow · scroll',ic:'↕'},slides:{name:'Slides · horizontal',ic:'↔'},cinematic:{name:'Cinematic · fade',ic:'◎'},kinetic:{name:'Kinetic · zoom',ic:'⤢'},parallax:{name:'Parallax · depth',ic:'≣'},reveal:{name:'Reveal · wipe',ic:'▚'},rise:{name:'Rise · lift up',ic:'⤒'},tilt:{name:'Tilt · 3D flip',ic:'◪'}};
export const FONT_NAMES: Record<string, string> = {auto:'Auto',bricol:'Bricolage',gloock:'Gloock',bigsh:'Big Shoulders',italiana:'Italiana',instrser:'Instrument',jura:'Jura',fraunces:'Fraunces',boldonse:'Boldonse',ericaone:'Erica One',crimson:'Crimson',jetmono:'JetBrains',arsenal:'Arsenal',lora:'Lora',poiret:'Poiret',young:'Young Serif',tektur:'Tektur',silkscreen:'Silkscreen',nothing:'Handwriting',libre:'Baskerville',outfit:'Outfit'};
export const ARRANGES: Record<string, { name: string; ic: string }> = {cards:{name:'Cards',ic:'▦'},editorial:{name:'Editorial',ic:'▤'},panel:{name:'Split panel',ic:'◧'},minimal:{name:'Minimal',ic:'▬'},compact:{name:'Compact',ic:'⊞'},spotlight:{name:'Spotlight',ic:'◉'},stack:{name:'Stack · bold rows',ic:'≡'},wide:{name:'Wide · full-bleed',ic:'▭'}};
export const BGFX: Record<string, { name: string }> = {plain:{name:'Plain'},dots:{name:'Dots'},grid:{name:'Grid'},diagonal:{name:'Diagonal'},mesh:{name:'Mesh'},vignette:{name:'Vignette'},glow:{name:'Glow'},rays:{name:'Rays'},carbon:{name:'Carbon'}};

export const THEMES: Record<string, DeckTheme> = {
  teal:  {name:'Clinical Teal', sw:'0EA5A4', accent:'0EA5A4',accentD:'0F766E',accent2:'9FE9E6',ink:'0F172A',dark:'0B1220',muted:'64748B',line:'E2E8F0',soft:'F1F5F9',red:'DC2626',white:'FFFFFF',headHi:'D7FBF8',headLo:'7FA6B0',chipText:'062B28',heroBox:'0F2231'},
  gold:  {name:'Midnight Gold', sw:'C9A24B', accent:'C9A24B',accentD:'A07C2C',accent2:'ECD9A6',ink:'22201A',dark:'12100C',muted:'6B6455',line:'E7DFCB',soft:'F7F3E9',red:'C0392B',white:'FFFFFF',headHi:'F3E9CF',headLo:'A99B78',chipText:'2A2308',heroBox:'2A2413'},
  slate: {name:'Minimal Slate', sw:'475569', accent:'475569',accentD:'334155',accent2:'CBD5E1',ink:'0F172A',dark:'1E293B',muted:'64748B',line:'E5E7EB',soft:'F8FAFC',red:'DC2626',white:'FFFFFF',headHi:'E2E8F0',headLo:'94A3B8',chipText:'FFFFFF',heroBox:'334155'},
  rose:  {name:'Bold Rose', sw:'F43F5E', accent:'F43F5E',accentD:'BE123C',accent2:'FDA4AF',ink:'1F1147',dark:'24184B',muted:'6B7280',line:'F1D6DC',soft:'FFF1F3',red:'DC2626',white:'FFFFFF',headHi:'FBE9EC',headLo:'B9A9CE',chipText:'FFFFFF',heroBox:'3B2D63'},
  ocean: {name:'Ocean Blue', sw:'0EA5E9', accent:'0EA5E9',accentD:'0369A1',accent2:'BAE6FD',ink:'0F172A',dark:'0C2A43',muted:'64748B',line:'DBEAFE',soft:'F0F9FF',red:'DC2626',white:'FFFFFF',headHi:'DFF3FF',headLo:'7CA7C4',chipText:'05263B',heroBox:'103049'},
  forest:{name:'Forest Green', sw:'10B981', accent:'10B981',accentD:'047857',accent2:'A7F3D0',ink:'0B1F17',dark:'06251B',muted:'5B7A6E',line:'D6E9E0',soft:'F0FAF5',red:'DC2626',white:'FFFFFF',headHi:'D9F5E9',headLo:'86B5A2',chipText:'04231A',heroBox:'0C3527'},
  plum:{name:'Royal Plum', sw:'7C3AED', accent:'7C3AED',accentD:'5B21B6',accent2:'DDD6FE',ink:'1E1436',dark:'241145',muted:'6B647C',line:'E6E0F5',soft:'F5F2FE',red:'DC2626',white:'FFFFFF',headHi:'ECE6FB',headLo:'A99DC6',chipText:'FFFFFF',heroBox:'2E1A57'},
  sunset:{name:'Sunset Coral', sw:'F97316', accent:'F97316',accentD:'C2410C',accent2:'FED7AA',ink:'2A1509',dark:'3A1D0B',muted:'7C6455',line:'F3DEC9',soft:'FFF6EE',red:'DC2626',white:'FFFFFF',headHi:'FCE7D3',headLo:'C39B7E',chipText:'FFFFFF',heroBox:'46220C'},
  charcoal:{name:'Charcoal Mono', sw:'3F3F46', accent:'3F3F46',accentD:'27272A',accent2:'D4D4D8',ink:'18181B',dark:'09090B',muted:'71717A',line:'E4E4E7',soft:'FAFAFA',red:'DC2626',white:'FFFFFF',headHi:'E4E4E7',headLo:'A1A1AA',chipText:'FFFFFF',heroBox:'27272A'}
};

export const DESIGNS: Record<string, DeckDesign> = {
  editorial:{name:'Editorial · minimal', bg:'FFFFFF', header:'rule', titleFS:26, thFill:'soft', thText:'accentD', line:'E9EEF4', lineW:1, zebra:false, soft:'F8FAFC'},
  cards:{name:'Soft · premium', bg:'F5F8FC', header:'band', titleFS:22, thFill:'accentD', thText:'FFFFFF', line:'E7EEF6', lineW:1, zebra:true, soft:'FFFFFF'},
  bold:{name:'Bold · clinical', bg:'FFFFFF', header:'bar', barH:1.05, titleFS:26, thFill:'dark', thText:'FFFFFF', line:'C7D2DE', lineW:1.25, zebra:true, soft:'soft'},
  classic:{name:'Classic', bg:'FFFFFF', header:'bar', barH:0.9, titleFS:22, thFill:'accent', thText:'FFFFFF', line:'line', lineW:1, zebra:true, soft:'soft'},
  magazine:{name:'Magazine · editorial', bg:'FFFFFF', header:'rule', titleFS:30, thFill:'dark', thText:'FFFFFF', line:'D7DEE8', lineW:1, zebra:false, soft:'F6F8FB'},
  luxe:{name:'Luxe · dark band', bg:'FBFAF7', header:'band', titleFS:24, thFill:'dark', thText:'accent2', line:'E7E2D6', lineW:1, zebra:true, soft:'FFFFFF'}
};

export const IF_SANS="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const IF_SERIF="Georgia,'Iowan Old Style','Times New Roman',serif";
export const IF_ROUND="'Trebuchet MS','Segoe UI',Verdana,sans-serif";
export const IF_SCRIPT="'Snell Roundhand','Segoe Script','Brush Script MT',cursive";
// Selectable interactive-deck styles (self-contained palettes / fonts / vibes).
export const ISTYLES: Record<string, WebStyle> = {
  aurora:{name:'Aurora', bg:'070B10', ink:'EAF1F8', mut:'8397AB', card:'rgba(255,255,255,.045)', line:'rgba(255,255,255,.09)', a:'14B8A6', ad:'0F766E', a2:'5EEAD4', gold:'C9A24B', nameFrom:'#ffffff', nameTo:'#9fb6c9', light:false, font:IF_SANS, script:IF_SCRIPT, align:'center', caps:false, tw:800, pre:'script', titleFont:'bricol'},
  onyx:{name:'Onyx · Gold', bg:'0A0A0B', ink:'F3ECDB', mut:'A79A7E', card:'rgba(255,255,255,.05)', line:'rgba(210,180,120,.16)', a:'C9A24B', ad:'9A7B2E', a2:'E8D6A6', gold:'E8D6A6', nameFrom:'#ffffff', nameTo:'#C9A24B', light:false, font:IF_SERIF, script:IF_SCRIPT, align:'center', caps:false, tw:300, pre:'label', titleFont:'gloock'},
  cobalt:{name:'Cobalt', bg:'060A16', ink:'E8EEFB', mut:'8896B4', card:'rgba(255,255,255,.045)', line:'rgba(120,150,255,.14)', a:'3B82F6', ad:'2563EB', a2:'93C5FD', gold:'A5B4FC', nameFrom:'#ffffff', nameTo:'#9db4e6', light:false, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:true, tw:800, pre:'label', titleFont:'bigsh'},
  ivory:{name:'Ivory · Light', bg:'F5F3EE', ink:'161A21', mut:'6B7280', card:'rgba(15,25,35,.035)', line:'rgba(15,25,35,.10)', a:'0F766E', ad:'0B5750', a2:'0F766E', gold:'B0842A', nameFrom:'#122d34', nameTo:'#0F766E', light:true, font:IF_SERIF, script:IF_SCRIPT, align:'center', caps:false, tw:400, pre:'italic', titleFont:'italiana'},
  noir:{name:'Noir', bg:'050506', ink:'F3F3F3', mut:'8A8A90', card:'rgba(255,255,255,.05)', line:'rgba(255,255,255,.12)', a:'C8CDD6', ad:'9AA0AB', a2:'E6E9EF', gold:'B8C0CC', nameFrom:'#ffffff', nameTo:'#c8cdd6', light:false, font:IF_SERIF, script:IF_SCRIPT, align:'left', caps:true, tw:300, pre:'label', titleFont:'instrser'},
  blush:{name:'Blush', bg:'150B12', ink:'F7EAF1', mut:'B79AAB', card:'rgba(255,255,255,.05)', line:'rgba(244,114,182,.18)', a:'F472B6', ad:'DB2777', a2:'FBCFE8', gold:'F9A8D4', nameFrom:'#ffffff', nameTo:'#f9a8d4', light:false, font:IF_ROUND, script:IF_SCRIPT, align:'center', caps:false, tw:800, pre:'script', titleFont:'fraunces'},
  emerald:{name:'Emerald', bg:'04120C', ink:'E7F5EE', mut:'8AA99B', card:'rgba(255,255,255,.045)', line:'rgba(16,185,129,.16)', a:'10B981', ad:'059669', a2:'6EE7B7', gold:'A7F3D0', nameFrom:'#ffffff', nameTo:'#8fe7c2', light:false, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:false, tw:800, pre:'label', titleFont:'bricol'},
  amber:{name:'Amber · Warm', bg:'120D07', ink:'F5EAD9', mut:'B09A7E', card:'rgba(255,255,255,.05)', line:'rgba(245,158,11,.18)', a:'F59E0B', ad:'B45309', a2:'FCD34D', gold:'FCD34D', nameFrom:'#ffffff', nameTo:'#fcd34d', light:false, font:IF_SERIF, script:IF_SCRIPT, align:'center', caps:false, tw:400, pre:'script', titleFont:'fraunces'},
  clinical:{name:'Clinical · Light', bg:'F4F8FD', ink:'0E1E30', mut:'5B7089', card:'rgba(15,30,50,.04)', line:'rgba(15,30,50,.10)', a:'2563EB', ad:'1D4ED8', a2:'2563EB', gold:'2563EB', nameFrom:'#0e1e30', nameTo:'#2563eb', light:true, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:true, tw:700, pre:'label', titleFont:'jura'},
  slate:{name:'Slate · Cyan', bg:'0B0F14', ink:'E6EDF3', mut:'8595A3', card:'rgba(255,255,255,.045)', line:'rgba(34,211,238,.15)', a:'22D3EE', ad:'0891B2', a2:'A5F3FC', gold:'67E8F9', nameFrom:'#ffffff', nameTo:'#93d8e6', light:false, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:true, tw:800, pre:'label', titleFont:'bigsh'},
  sunset:{name:'Sunset', bg:'1A0E0A', ink:'FBEFE6', mut:'C29A86', card:'rgba(255,255,255,.05)', line:'rgba(249,115,22,.18)', a:'F97316', ad:'C2410C', a2:'FDBA74', gold:'FCD34D', nameFrom:'#ffffff', nameTo:'#fdba74', light:false, font:IF_SERIF, script:IF_SCRIPT, align:'center', caps:false, tw:400, pre:'script', titleFont:'fraunces'},
  forest:{name:'Forest', bg:'071510', ink:'E6F3EC', mut:'8AA99B', card:'rgba(255,255,255,.045)', line:'rgba(52,211,153,.15)', a:'34D399', ad:'059669', a2:'A7F3D0', gold:'D9F99D', nameFrom:'#ffffff', nameTo:'#9df3c8', light:false, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:false, tw:800, pre:'label', titleFont:'young'},
  royal:{name:'Royal Violet', bg:'0E0820', ink:'EDE9FB', mut:'9B90C4', card:'rgba(255,255,255,.05)', line:'rgba(139,92,246,.18)', a:'8B5CF6', ad:'6D28D9', a2:'C4B5FD', gold:'E9D5FF', nameFrom:'#ffffff', nameTo:'#c4b5fd', light:false, font:IF_SERIF, script:IF_SCRIPT, align:'center', caps:false, tw:300, pre:'italic', titleFont:'gloock'},
  mono:{name:'Mono · Ink', bg:'FAFAF9', ink:'18181B', mut:'71717A', card:'rgba(0,0,0,.035)', line:'rgba(0,0,0,.12)', a:'18181B', ad:'000000', a2:'3F3F46', gold:'52525B', nameFrom:'#18181b', nameTo:'#52525b', light:true, font:IF_SANS, script:IF_SCRIPT, align:'left', caps:true, tw:800, pre:'label', titleFont:'tektur'},
  coral:{name:'Coral · Light', bg:'FFF5F3', ink:'2A0F0C', mut:'8A6157', card:'rgba(40,15,10,.04)', line:'rgba(244,63,94,.16)', a:'F43F5E', ad:'BE123C', a2:'FB7185', gold:'F59E0B', nameFrom:'#2a0f0c', nameTo:'#f43f5e', light:true, font:IF_ROUND, script:IF_SCRIPT, align:'center', caps:false, tw:800, pre:'script', titleFont:'fraunces'},
  arctic:{name:'Arctic', bg:'071019', ink:'E4F1FA', mut:'88A0B4', card:'rgba(255,255,255,.045)', line:'rgba(56,189,248,.16)', a:'38BDF8', ad:'0284C7', a2:'BAE6FD', gold:'A5F3FC', nameFrom:'#ffffff', nameTo:'#9fd8f2', light:false, font:IF_SANS, script:IF_SCRIPT, align:'center', caps:true, tw:800, pre:'label', titleFont:'bigsh'}
};

export interface DeckTheme {
  name: string; sw: string; accent: string; accentD: string; accent2: string; ink: string; dark: string;
  muted: string; line: string; soft: string; red: string; white: string; headHi: string; headLo: string;
  chipText: string; heroBox: string;
  /**
   * Optional tokens for looks that are not the classic light slide (dark studio, brand, journal...). Every one has a default that
   * reproduces the classic look exactly, so the nine built-in themes do not need them (see `tokens` in pptx/deck.ts).
   */
  /** Body text colour on the slide (classic 334155). */
  body?: string;
  /** Fill of the plain table cells and the light half of zebra rows (classic FFFFFF). */
  page?: string;
  /** Key-finding pill: fill, outline and text (classic teal tints). */
  pill?: string; pillLine?: string; pillText?: string;
  /** Dashed placeholder frame outline and its label (classic 9FB3C8 / 475569). */
  dash?: string; dashText?: string;
  /** Fills of the three treatment-phase cells and the text colour on them (classic accentD, accent, accent2 with white). */
  phase?: [string, string, string]; onPhase?: string;
  /** Header row of the clinical-records tables and the text on it (classic accentD / white). */
  th?: string; onTh?: string;
}
export interface DeckDesign {
  name: string; bg: string; header: 'rule' | 'band' | 'bar'; barH?: number; titleFS: number; thFill: string;
  thText: string; line: string; lineW: number; zebra: boolean; soft: string;
  /** Photo frames: outline colour (a theme token or hex), its width in points, and the room kept around a picture (inches). */
  frame?: string; frameW?: number; inset?: number;
}
export interface WebStyle {
  name: string; bg: string; ink: string; mut: string; card: string; line: string; a: string; ad: string; a2: string;
  gold: string; nameFrom: string; nameTo: string; light: boolean; font: string; script: string; align: string;
  caps: boolean; tw: number; pre: string; titleFont: string;
  /** Text colour on accent fills (step numbers, the "after" tag); white when missing. */
  ona?: string;
}

/** Heading fonts for the interactive page. Files live in /public/fonts; `fb` is the CSS fallback family. */
export const WEB_FONTS: Record<string, { file: string; fmt: 'truetype' | 'woff2'; fb: string }> = {
  bricol: { file: 'bricol.ttf', fmt: 'truetype', fb: 'sans-serif' },
  gloock: { file: 'gloock.ttf', fmt: 'truetype', fb: 'serif' },
  bigsh: { file: 'bigsh.ttf', fmt: 'truetype', fb: 'sans-serif' },
  italiana: { file: 'italiana.ttf', fmt: 'truetype', fb: 'serif' },
  instrser: { file: 'instrser.ttf', fmt: 'truetype', fb: 'serif' },
  jura: { file: 'jura.ttf', fmt: 'truetype', fb: 'sans-serif' },
  fraunces: { file: 'fraunces.woff2', fmt: 'woff2', fb: 'serif' },
  boldonse: { file: 'boldonse.ttf', fmt: 'truetype', fb: 'sans-serif' },
  ericaone: { file: 'ericaone.ttf', fmt: 'truetype', fb: 'sans-serif' },
  crimson: { file: 'crimson.ttf', fmt: 'truetype', fb: 'serif' },
  jetmono: { file: 'jetmono.ttf', fmt: 'truetype', fb: 'monospace' },
  arsenal: { file: 'arsenal.ttf', fmt: 'truetype', fb: 'serif' },
  lora: { file: 'lora.ttf', fmt: 'truetype', fb: 'serif' },
  poiret: { file: 'poiret.ttf', fmt: 'truetype', fb: 'sans-serif' },
  young: { file: 'young.ttf', fmt: 'truetype', fb: 'serif' },
  tektur: { file: 'tektur.ttf', fmt: 'truetype', fb: 'sans-serif' },
  silkscreen: { file: 'silkscreen.ttf', fmt: 'truetype', fb: 'monospace' },
  nothing: { file: 'nothing.ttf', fmt: 'truetype', fb: 'cursive' },
  libre: { file: 'libre.ttf', fmt: 'truetype', fb: 'serif' },
  outfit: { file: 'outfit.ttf', fmt: 'truetype', fb: 'sans-serif' },
};

export const TRANSITIONS: Record<string, string> = {
  '': 'None', fade: 'Fade', push: 'Push', wipe: 'Wipe', cover: 'Cover', split: 'Split',
  wheel: 'Wheel', dissolve: 'Dissolve', random: 'Random',
};
