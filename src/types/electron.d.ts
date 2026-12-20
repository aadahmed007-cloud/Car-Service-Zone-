export interface PrintHtmlPayload {
  html: string;
  title?: string;
}

export interface SavePdfPayload {
  html: string;
  title?: string;
  fileName?: string;
}

export interface PrintHtmlResult {
  ok: boolean;
  cancelled?: boolean;
  filePath?: string;
  error?: string;
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron?: boolean;
      printHtml: (payload: PrintHtmlPayload) => Promise<PrintHtmlResult>;
      savePdf: (payload: SavePdfPayload) => Promise<PrintHtmlResult>;
      retryConnect?: () => Promise<{ ok: boolean }>;
    };
  }
}

export {};
