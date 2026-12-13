/**
 * THE ONE SCRIPT THE PATIENT PAGE'S PARENT ADDS to the page it shows (the page itself has no script). It runs in a frame that can neither reach the app (the sandbox has `allow-scripts` and NOT
 * `allow-same-origin`) nor read anything but its own page, and it does only two things:
 *  - a tap on something with `data-a` (a card button) is REPORTED to the parent with `postMessage` ({cc:1, act, card, v, note?, share?}), and the card shows the pane named by `data-to` at once;
 *  - the parent can set a card's pane afterwards ({cc:2, card, s}), only from the parent window itself.
 * Stars set `data-r` (how many are lit) and go to the "good" or "low" pane; "pick" only remembers the choice on the card (`data-pick`). Written in plain ES5, as one string.
 *
 * It also lets the parent swap a NEWER copy of the page in without the patient losing their place (the page keeps itself up to date while it is open): it tells the parent how far the page is
 * scrolled and which language is shown ({cc:3, y, lg}), and, when the new copy has loaded, the parent sends {cc:4, y} and the page scrolls back to where it was.
 */
export const FRAME_SCRIPT = [
  '(function(){var P=window.parent;if(!P||P===window)return;',
  'function all(n){return document.querySelectorAll(\'[data-cc="\'+n+\'"]\')}',
  'function put(n,k,v){var c=all(n);for(var i=0;i<c.length;i++)c[i].setAttribute(k,v)}',
  'document.addEventListener("click",function(ev){var t=ev.target;if(!t||!t.closest)return;var b=t.closest("[data-a]");if(!b)return;',
  'var c=b.closest("[data-cc]");var card=c?c.getAttribute("data-cc"):"";var act=b.getAttribute("data-a")||"";var v=b.getAttribute("data-v")||"";',
  'var m={cc:1,act:act,card:card,v:v};',
  'if(act==="note"&&c){var pn=b.closest("[data-p]")||c;var n=pn.querySelector("textarea");m.note=n?String(n.value).slice(0,400):"";var k=pn.querySelector("input[type=checkbox]");m.share=!!(k&&k.checked)}',
  'if(c){if(act==="pick"){put(card,"data-pick",v)}',
  'else if(act==="rate"){put(card,"data-r",v);put(card,"data-s",Number(v)>=4?"good":"low")}',
  'else{var to=b.getAttribute("data-to");if(to)put(card,"data-s",to)}}',
  'try{P.postMessage(m,"*")}catch(e){}},false);',
  'window.addEventListener("message",function(ev){if(ev.source!==P)return;var d=ev.data;if(!d||d.cc!==2||typeof d.card!=="string"||typeof d.s!=="string")return;put(d.card,"data-s",d.s)},false);',
  'var tm=0;function el(){return document.scrollingElement||document.documentElement}',
  'function say(){try{var a=document.getElementById("lg-ar");P.postMessage({cc:3,y:Math.round(el().scrollTop),lg:a&&a.checked?"ar":"en"},"*")}catch(e){}}',
  'window.addEventListener("scroll",function(){clearTimeout(tm);tm=setTimeout(say,200)},true);',
  'document.addEventListener("change",function(){setTimeout(say,0)},true);',
  'window.addEventListener("message",function(ev){if(ev.source!==P)return;var d=ev.data;if(!d||d.cc!==4||typeof d.y!=="number")return;var y=d.y;function go(){el().scrollTop=y}go();setTimeout(go,120);setTimeout(go,500)},false)',
  '})();',
].join('');
