export function createPdfPreview(blob,root){
 let closed=false,documentTask=null,pdf=null,renderTask=null,pageNo=1,working=false;
 const canvas=root.querySelector("canvas"),status=root.querySelector("[data-pdf-status]"),prev=root.querySelector("[data-pdf-prev]"),next=root.querySelector("[data-pdf-next]"),counter=root.querySelector("[data-pdf-count]");
 function setBusy(on){working=on;prev.disabled=on||pageNo<=1;next.disabled=on||!pdf||pageNo>=pdf.numPages}
 function fail(message){if(closed)return;status.hidden=false;status.textContent=message;canvas.hidden=true;setBusy(false)}
 async function draw(){
  if(closed||!pdf||working)return;
  setBusy(true);status.hidden=false;status.textContent="Carregando página…";canvas.hidden=true;
  let page;
  try{
   page=await pdf.getPage(pageNo);if(closed)return;
   const viewport1=page.getViewport({scale:1}),width=Math.min(Math.max(root.clientWidth-16,280),1100);
   const cssScale=Math.min(width/viewport1.width,1000/viewport1.height,2);
   const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(9000000/(viewport1.width*viewport1.height*cssScale*cssScale)));
   const viewport=page.getViewport({scale:cssScale*ratio});
   canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
   canvas.style.width=Math.ceil(viewport1.width*cssScale)+"px";
   renderTask=page.render({canvasContext:canvas.getContext("2d",{alpha:false}),viewport});
   await renderTask.promise;if(closed)return;
   canvas.hidden=false;status.hidden=true;counter.textContent=pageNo+" / "+pdf.numPages;
  }catch(e){if(!closed)fail("Não foi possível mostrar esta página. Baixe o arquivo original.")}
  finally{renderTask=null;page?.cleanup();if(!closed)setBusy(false)}
 }
 prev.addEventListener("click",()=>{if(!working&&pageNo>1){pageNo--;draw()}});
 next.addEventListener("click",()=>{if(!working&&pdf&&pageNo<pdf.numPages){pageNo++;draw()}});
 (async()=>{
  setBusy(true);
  try{
   const lib=await import("../vendor/pdfjs/pdf.min.mjs");if(closed)return;
   lib.GlobalWorkerOptions.workerSrc=new URL("../vendor/pdfjs/pdf.worker.min.mjs",import.meta.url).href;
   const data=new Uint8Array(await blob.arrayBuffer());if(closed)return;
   // Canvas-only API: do not load the generic scripting viewer. Keep the CSP
   // without unsafe-eval/inline scripts and explicitly disable executable content.
   documentTask=lib.getDocument({data,cMapUrl:new URL("../vendor/pdfjs/cmaps/",import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL("../vendor/pdfjs/standard_fonts/",import.meta.url).href,wasmUrl:new URL("../vendor/pdfjs/wasm/",import.meta.url).href,isEvalSupported:false,enableScripting:false,enableXfa:false,useWasm:false,disableFontFace:true,isOffscreenCanvasSupported:false,isImageDecoderSupported:false,maxImageSize:16000000,canvasMaxAreaInBytes:64000000});
   pdf=await documentTask.promise;if(closed)return;
   counter.textContent="1 / "+pdf.numPages;setBusy(false);draw();
  }catch(e){if(!closed)fail("Prévia indisponível. Baixe o arquivo original.")}
 })();
 return {destroy(){closed=true;try{renderTask?.cancel()}catch{};try{documentTask?.destroy()?.catch(()=>{})}catch{}}};
}
