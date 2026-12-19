/**
 * Local PDF viewer (PDF.js, bundled, no remote code). OWNER: pdf agent.
 * CONTRACT (other features rely on these props; extend, do not break):
 */
export interface PdfViewerProps {
  /** The PDF bytes (from the library cache or a user-imported file). */
  data: Blob | ArrayBuffer;
  /** 1-based page to show initially (e.g. the remembered page). */
  initialPage?: number;
  /** Called when the visible page changes (debounced), so callers can remember it. */
  onPageChange?: (page: number, pageCount: number) => void;
  /** Called with the text the user selected in the PDF (for "quote this question"). */
  onSelectText?: (text: string, page: number) => void;
  /** Search term to highlight/jump to, e.g. from universal search. */
  searchQuery?: string;
  className?: string;
}

export default function PdfViewer({ className }: PdfViewerProps) {
  return <div className={className}>PDF viewer is being built.</div>;
}
