/* ================= PHONE FRAME (css/phone-frame.css) =================
 * On a phone the page is locked to the screen and only #main scrolls. The one thing CSS can't see is the
 * on-screen keyboard: iPhone Safari and Chrome lay it over the page and slide the page up under it. While
 * it is open the frame is made as tall as the space that is left, so nothing has to slide. */
(function(){
 const root=document.documentElement, vv=window.visualViewport;
 // Same query as css/phone-frame.css.
 const phone=window.matchMedia('screen and (max-width:820px), screen and (max-height:560px) and (pointer:coarse)');
 const KEYBOARD=120; // px: more than Safari's own bars ever take, less than any keyboard
 let open=false, queued=false;

 function isField(el){ return !!el&&(el.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); }
 // Someone who pinched in to read is looking around the page: never move their view.
 function zoomed(){ return vv.scale>1.01; }
 function release(){
  if(!open) return;
  open=false;
  root.classList.remove('kb-open');
  root.style.removeProperty('--app-h');
  if(!zoomed()) window.scrollTo(0,0);
 }
 function fit(){
  queued=false;
  if(!phone.matches){ release(); return; }
  if(root.clientHeight-vv.height*vv.scale<KEYBOARD||!isField(document.activeElement)){ release(); return; }
  if(zoomed()) return;
  const h=Math.round(vv.height)+'px';
  if(!open||root.style.getPropertyValue('--app-h')!==h){
   open=true;
   root.classList.add('kb-open');
   root.style.setProperty('--app-h', h);
   document.activeElement.scrollIntoView({block:'nearest'});
  }
  if(window.scrollY||vv.offsetTop) window.scrollTo(0,0); // Safari slid the page up to show the field: it already fits
 }
 function queue(){ if(!queued){ queued=true; requestAnimationFrame(fit); } }
 if(vv){
  vv.addEventListener('resize', queue);
  vv.addEventListener('scroll', queue);
  document.addEventListener('focusin', queue);
  phone.addEventListener&&phone.addEventListener('change', queue);
 }
})();
