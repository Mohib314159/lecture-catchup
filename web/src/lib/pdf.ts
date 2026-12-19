/**
 * PDF helpers on top of PDF.js. OWNER: pdf agent.
 * CONTRACT: extractPdfText is used by universal search to index cached PDFs page by page.
 */
export interface PdfPageText {
  /** 1-based page number. */
  page: number;
  text: string;
}

/** Extract text per page. Scanned/handwritten pages return ''. Never evaluates PDF scripts. */
export async function extractPdfText(_data: Blob | ArrayBuffer): Promise<PdfPageText[]> {
  return [];
}

/** True if the bytes start with the %PDF- signature. */
export async function isPdf(data: Blob | ArrayBuffer): Promise<boolean> {
  const buf = data instanceof Blob ? await data.slice(0, 5).arrayBuffer() : data.slice(0, 5);
  return new TextDecoder().decode(buf) === '%PDF-';
}
