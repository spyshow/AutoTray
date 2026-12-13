/**
 * Client-side PDF rendering utility using pdfjs-dist.
 * Always run in browser context only.
 */

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfJs() {
  if (typeof window === 'undefined') {
    throw new Error('PDF rendering is only supported in browser environments.');
  }

  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist')
      .then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        return pdfjs;
      })
      .catch((err) => {
        pdfjsPromise = null;
        throw err;
      });
  }

  return pdfjsPromise;
}

export interface PdfDocumentInfo {
  numPages: number;
}

export interface RenderedPageDimensions {
  width: number;
  height: number;
}

export async function getPdfDocumentInfo(data: ArrayBuffer): Promise<PdfDocumentInfo> {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: data.slice(0) });
  let pdfDoc: any = null;
  try {
    pdfDoc = await loadingTask.promise;
    return {
      numPages: pdfDoc.numPages,
    };
  } finally {
    try { await pdfDoc?.destroy(); } catch {}
    try { await loadingTask?.destroy(); } catch {}
  }
}

export async function getPdfPageDimensions(
  data: ArrayBuffer,
  pageNumber: number,
  scale: number = 1.2
): Promise<RenderedPageDimensions> {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: data.slice(0) });
  let pdfDoc: any = null;
  let page: any = null;
  try {
    pdfDoc = await loadingTask.promise;
    page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    return {
      width: Math.round(viewport.width),
      height: Math.round(viewport.height),
    };
  } finally {
    try { page?.cleanup(); } catch {}
    try { await pdfDoc?.destroy(); } catch {}
    try { await loadingTask?.destroy(); } catch {}
  }
}

export async function renderPdfPageToCanvas(
  data: ArrayBuffer,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale: number = 1.2,
  onRenderTask?: (task: any) => void
): Promise<RenderedPageDimensions> {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: data.slice(0) });
  let pdfDoc: any = null;
  let page: any = null;
  try {
    pdfDoc = await loadingTask.promise;
    page = await pdfDoc.getPage(pageNumber);

    const viewport = page.getViewport({ scale });
    const targetW = Math.round(viewport.width);
    const targetH = Math.round(viewport.height);

    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not get 2D rendering context from canvas.');

    // Render PDF page into canvas context
    const renderContext = {
      canvasContext: ctx,
      viewport: viewport,
      canvas: canvas,
    };

    const renderTask = page.render(renderContext);
    if (onRenderTask) {
      onRenderTask(renderTask);
    }

    await renderTask.promise;

    return {
      width: targetW,
      height: targetH,
    };
  } finally {
    try { page?.cleanup(); } catch {}
    try { await pdfDoc?.destroy(); } catch {}
    try { await loadingTask?.destroy(); } catch {}
  }
}

export interface PageThumbnail {
  pageNumber: number;
  dataUrl: string;
}

export async function generatePdfThumbnails(
  data: ArrayBuffer,
  maxPages: number = 30
): Promise<PageThumbnail[]> {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: data.slice(0) });
  let pdfDoc: any = null;
  try {
    pdfDoc = await loadingTask.promise;
    const total = Math.min(pdfDoc.numPages, maxPages);
    const thumbnails: PageThumbnail[] = [];

    for (let i = 1; i <= total; i++) {
      let page: any = null;
      try {
        page = await pdfDoc.getPage(i);
        const viewport = page.getViewport({ scale: 0.2 }); // Small thumbnail
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = viewport.width;
        thumbCanvas.height = viewport.height;
        const ctx = thumbCanvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas: thumbCanvas }).promise;
          thumbnails.push({
            pageNumber: i,
            dataUrl: thumbCanvas.toDataURL('image/jpeg', 0.8),
          });
        }
      } finally {
        try { page?.cleanup(); } catch {}
      }
    }

    return thumbnails;
  } finally {
    try { await pdfDoc?.destroy(); } catch {}
    try { await loadingTask?.destroy(); } catch {}
  }
}
