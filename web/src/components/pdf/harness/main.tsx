// Dev/test harness for PdfViewer. Not part of the app bundle (own Vite config, see ./vite.config.ts).
import { createRoot } from 'react-dom/client';
import '../../../styles/index.css';
import PdfViewer from '../PdfViewer';
import { extractPdfText } from '../../../lib/pdf';

const w = window as any;
w.__lc = { pageChanges: [] as [number, number][], selections: [] as [string, number][], extractPdfText };

const params = new URLSearchParams(location.search);
const src = params.get('src') || 'sample.pdf';
const query = params.get('q') || undefined;
const initialPage = Number(params.get('page')) || 1;

fetch(src)
  .then((r) => r.blob())
  .then((blob) => {
    w.__lc.blob = blob;
    createRoot(document.getElementById('root')!).render(
      <PdfViewer
        data={blob}
        initialPage={initialPage}
        searchQuery={query}
        className="h-full"
        onPageChange={(p, n) => w.__lc.pageChanges.push([p, n])}
        onSelectText={(t, p) => w.__lc.selections.push([t, p])}
      />,
    );
  });
