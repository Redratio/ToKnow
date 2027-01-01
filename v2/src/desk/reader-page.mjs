import {fileURLToPath} from 'node:url'

// Render only the requested physical page. The source stays in the read worker.
export async function renderLocalPage(bytes,number){
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const assets=name=>fileURLToPath(new URL('../../node_modules/pdfjs-dist/'+name+'/',import.meta.url)).replaceAll('\\','/')
  const task=getDocument({data:Uint8Array.from(bytes),isEvalSupported:false,useWasm:false,verbosity:0,
    cMapUrl:assets('cmaps'),cMapPacked:true,standardFontDataUrl:assets('standard_fonts'),maxImageSize:24000000})
  try{
    const doc=await task.promise
    const page=await doc.getPage(number)
    const {width,height}=page.getViewport({scale:1})
    const viewport=page.getViewport({scale:1440/Math.max(width,height)})
    const surface=doc.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height))
    try{
      await page.render({canvasContext:surface.context,viewport}).promise
      return surface.canvas.toBuffer('image/png')
    }finally{doc.canvasFactory.destroy(surface)}
  }finally{await task.destroy()}
}
