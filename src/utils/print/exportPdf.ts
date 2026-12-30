import { PrintHtmlResult } from '../../types/electron';
import type { PrintDocumentFormat } from './shared';

export const printStandaloneHtml = async (
  html: string,
  title: string
): Promise<PrintHtmlResult> => {
  // Desktop Electron path: print via a dedicated hidden BrowserWindow
  if (typeof window !== 'undefined' && window.electronAPI?.printHtml) {
    return window.electronAPI.printHtml({ html, title });
  }

  // Web browser path: print via an isolated hidden iframe so the app UI is never printed
  return new Promise<PrintHtmlResult>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
    iframe.style.position = 'fixed';
    iframe.style.top = '-9999px';
    iframe.style.left = '-9999px';
    iframe.style.width = '210mm';
    iframe.style.height = '297mm';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1500);
    };

    const finish = (result: PrintHtmlResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    iframe.onload = () => {
      const frameWindow = iframe.contentWindow;
      if (!frameWindow) {
        finish({ ok: false, error: 'تعذّر إنشاء إطار الطباعة المعزول.' });
        return;
      }

      const triggerPrint = () => {
        try {
          frameWindow.addEventListener('afterprint', () => finish({ ok: true }), { once: true });
          frameWindow.focus();
          frameWindow.print();
          // Fallback resolve in browsers that skip afterprint inside iframes
          setTimeout(() => finish({ ok: true }), 1200);
        } catch (err) {
          finish({
            ok: false,
            error: err instanceof Error ? err.message : 'تعذّرت عملية الطباعة في المتصفح.',
          });
        }
      };

      const fontsReady = (frameWindow.document as Document & { fonts?: FontFaceSet }).fonts?.ready;
      if (fontsReady) {
        Promise.race([
          fontsReady,
          new Promise((r) => setTimeout(r, 800)),
        ]).then(triggerPrint);
      } else {
        setTimeout(triggerPrint, 200);
      }
    };

    iframe.onerror = () => {
      finish({ ok: false, error: 'حدث خطأ أثناء تحميل نموذج الطباعة.' });
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
};

const sanitizePdfFileName = (rawName: string): string => {
  const cleaned = (rawName || 'document')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  const base = cleaned || 'document';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
};

const waitForImages = (doc: Document, timeoutMs = 2500): Promise<void> => {
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return Promise.resolve();

  const loaders = imgs.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => resolve(), { once: true });
    });
  });

  return Promise.race([
    Promise.all(loaders).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
};

export const renderHtmlToPdfBlob = async (
  html: string,
  options?: { format?: PrintDocumentFormat }
): Promise<Blob> => {
  const format: PrintDocumentFormat = options?.format || 'a4';
  const isThermal = format === 'thermal80';
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const RENDER_WIDTH_PX = isThermal ? 302 : 794; // 80mm or 210mm @ 96dpi
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.top = '0';
  iframe.style.left = '-12000px';
  iframe.style.width = `${RENDER_WIDTH_PX}px`;
  iframe.style.height = isThermal ? '700px' : '1123px';
  iframe.style.border = '0';
  iframe.style.background = '#ffffff';
  iframe.style.pointerEvents = 'none';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('انتهت مهلة تحميل نموذج الفاتورة.')), 8000);
      iframe.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      iframe.onerror = () => {
        clearTimeout(timer);
        reject(new Error('تعذّر تحميل نموذج الفاتورة لتصدير PDF.'));
      };
      iframe.srcdoc = html;
      document.body.appendChild(iframe);
    });

    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin || !frameDoc.body) {
      throw new Error('تعذّر قراءة محتوى المستند لإنشاء PDF.');
    }

    const fontsReady = (frameDoc as Document & { fonts?: FontFaceSet }).fonts?.ready;
    if (fontsReady) {
      await Promise.race([fontsReady, new Promise((r) => setTimeout(r, 2000))]);
    }
    await waitForImages(frameDoc, 2500);
    // Allow final layout pass after Arabic font shaping
    await new Promise((r) => setTimeout(r, 150));

    const targetEl =
      (frameDoc.querySelector('.thermal-sheet, .inv-page, .sheet') as HTMLElement | null) ||
      frameDoc.body;
    const fullHeight = Math.max(
      targetEl.scrollHeight,
      frameDoc.documentElement.scrollHeight,
      isThermal ? 260 : 1000
    );
    iframe.style.height = `${fullHeight + 40}px`;

    const canvas = await html2canvas(targetEl, {
      scale: isThermal ? 3 : 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      width: RENDER_WIDTH_PX,
      windowWidth: RENDER_WIDTH_PX,
      logging: false,
    });

    if (isThermal) {
      const receiptWidthMm = 80;
      const receiptHeightMm = Math.max(60, (canvas.height * receiptWidthMm) / canvas.width);
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [receiptWidthMm, receiptHeightMm],
        compress: true,
      });
      pdf.addImage(
        canvas.toDataURL('image/png'),
        'PNG',
        0,
        0,
        receiptWidthMm,
        receiptHeightMm,
        undefined,
        'FAST'
      );
      return pdf.output('blob');
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageWidthMm = pdf.internal.pageSize.getWidth(); // 210mm
    const pageHeightMm = pdf.internal.pageSize.getHeight(); // 297mm
    const imgWidthMm = pageWidthMm;
    const imgHeightMm = (canvas.height * imgWidthMm) / canvas.width;

    // Slight tolerance (1.5mm) prevents spawning a blank trailing page from rounding
    if (imgHeightMm <= pageHeightMm + 1.5) {
      const imgData = canvas.toDataURL('image/png');
      pdf.addImage(imgData, 'PNG', 0, 0, imgWidthMm, Math.min(imgHeightMm, pageHeightMm), undefined, 'FAST');
    } else {
      const pxPerMm = canvas.width / pageWidthMm;
      const sliceHeightPx = Math.floor(pageHeightMm * pxPerMm);
      let yOffsetPx = 0;
      let pageIndex = 0;

      while (yOffsetPx < canvas.height) {
        const remainingPx = canvas.height - yOffsetPx;
        const currentSlicePx = Math.min(sliceHeightPx, remainingPx);
        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = currentSlicePx;
        const ctx = sliceCanvas.getContext('2d');
        if (!ctx) break;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(canvas, 0, yOffsetPx, canvas.width, currentSlicePx, 0, 0, canvas.width, currentSlicePx);

        const sliceHeightMm = (currentSlicePx * pageWidthMm) / canvas.width;
        if (pageIndex > 0) pdf.addPage();
        pdf.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidthMm, sliceHeightMm, undefined, 'FAST');

        yOffsetPx += currentSlicePx;
        pageIndex += 1;
      }
    }

    return pdf.output('blob');
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
};

const triggerBlobDownload = (blob: Blob, safeFileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

export const exportStandalonePdf = async (
  html: string,
  title: string,
  fileName: string,
  format: PrintDocumentFormat = 'a4'
): Promise<PrintHtmlResult> => {
  const safeFileName = sanitizePdfFileName(fileName);

  // Desktop Electron path: generates a real binary vector A4 PDF file (mPDF equivalent)
  if (format === 'a4' && typeof window !== 'undefined' && window.electronAPI?.savePdf) {
    return window.electronAPI.savePdf({ html, title, fileName: safeFileName });
  }

  // Web browser path: render isolated Arabic RTL HTML to a real downloadable PDF file
  try {
    const blob = await renderHtmlToPdfBlob(html, { format });
    triggerBlobDownload(blob, safeFileName);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذّر إنشاء وتنزيل ملف PDF.',
    };
  }
};

export const shareStandalonePdf = async (
  html: string,
  title: string,
  fileName: string,
  shareText?: string,
  format: PrintDocumentFormat = 'a4'
): Promise<{ ok: boolean; shared?: boolean; cancelled?: boolean; error?: string }> => {
  const safeFileName = sanitizePdfFileName(fileName);

  try {
    const blob = await renderHtmlToPdfBlob(html, { format });
    const pdfFile = new File([blob], safeFileName, { type: 'application/pdf' });

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [pdfFile] })
    ) {
      try {
        await navigator.share({
          title,
          text: shareText || title,
          files: [pdfFile],
        });
        return { ok: true, shared: true };
      } catch (shareErr) {
        if (shareErr instanceof Error && shareErr.name === 'AbortError') {
          return { ok: true, cancelled: true };
        }
        // Fallback to direct download if native share sheet fails
      }
    }

    triggerBlobDownload(blob, safeFileName);
    return { ok: true, shared: false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذّر تجهيز ملف PDF للمشاركة.',
    };
  }
};


