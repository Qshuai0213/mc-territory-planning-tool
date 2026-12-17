(function(){
  'use strict';
  var overlay=document.getElementById('territory3dOverlay');
  if(!overlay)return;
  var frame=document.getElementById('territory3dFrame');
  var closeBtn=document.getElementById('territory3dClose');
  var loaded=false;
  function openView(){
    if(!loaded&&frame){frame.src='territory-3d.html';loaded=true;}
    overlay.hidden=false;overlay.setAttribute('aria-hidden','false');
    document.body.classList.add('t3d-open');
    if(closeBtn)closeBtn.focus();
  }
  function closeView(){
    if(overlay.hidden)return;
    overlay.hidden=true;overlay.setAttribute('aria-hidden','true');
    document.body.classList.remove('t3d-open');
    var b=document.getElementById('btnTilt');if(b)b.focus();
  }
  window.openTerritory3D=openView; window.closeTerritory3D=closeView;
  if(closeBtn)closeBtn.addEventListener('click',closeView);
  window.addEventListener('keydown',function(e){if(e.key==='Escape'&&!overlay.hidden){e.preventDefault();e.stopImmediatePropagation();closeView();}},true);
})();