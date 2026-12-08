/* Extraits du lanceur d'origine (assets/index-ik7j_WkV.js) que web-patch.mjs modifie. */
let l,c,U;const k={env:{emscripten_notify_memory_growth:function(A){U=new Uint8Array(c.exports.memory.buffer)}}};
q("loading");await M.init();const[gA,BA]=await Promise.all([W("assets.tar.zst","assets").then(A=>M.decode(A)),W("blender.wasm.zst","wasm").then(A=>M.decode(A))]),RA=FA(lA(gA));s(`assets indexed zero-copy: ${gA.length/1048576|0} MB · wasm ${BA.length/1048576|0} MB`);
window.Module={arguments:["--factory-startup",...window.__BARGS||[]],canvas:D,instantiateWasm:(I,g)=>(WebAssembly.instantiate(BA,I).then(B=>g(B.instance,B.module)),{}),preRun:[]};
function MA(){return new Promise(A=>{const I=document.createElement("div");const g=document.createElement("div");g.id="localdir-dropzone";const B=g.querySelector("#dz-status");let Q=!1;const C=e=>{Q||(Q=!0,I.remove(),A(e))};g.querySelector("#dz-cancel").onclick=()=>C(null),I.addEventListener("click",e=>{e.target===I&&C(null)})})}
