"""Download the open MIT course material the search test uses: python3 fetch.py <folder>. Nothing is redistributed here."""
import re, sys, os, html, concurrent.futures as cf, urllib.request, json
OUT = sys.argv[1]
BASE = 'https://ocw.mit.edu'
def get(u):
    for _ in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'course-search-test'}), timeout=40) as r: return r.read()
        except Exception as e: err = e
    print('FAILED', u, err); return b''
def links(page, pat): return sorted(set(re.findall(pat, get(BASE + page).decode('utf8', 'replace'))))
def pdfs(course, page, folder):
    os.makedirs(f'{OUT}/{folder}', exist_ok=True)
    res = [r for r in links(f'/courses/{course}/pages/{page}/', rf'/courses/{course}/resources/[a-z0-9_-]+/')]
    def one(r):
        m = re.search(r'href="([^"]+\.pdf)"', get(BASE + r).decode('utf8', 'replace'))
        if not m: return None
        u = m.group(1); u = u if u.startswith('http') else BASE + u
        b = get(u); f = f"{OUT}/{folder}/{r.strip('/').split('/')[-1]}.pdf"
        if b[:4] == b'%PDF': open(f, 'wb').write(b); return f
    with cf.ThreadPoolExecutor(8) as ex: got = [x for x in ex.map(one, res) if x]
    print(folder, len(got), 'pdfs')
def vtts(course, gallery, folder):
    os.makedirs(f'{OUT}/{folder}', exist_ok=True)
    res = links(f'/courses/{course}/video_galleries/{gallery}/', rf'/courses/{course}/resources/[a-z0-9_-]+/')
    def one(r):
        t = get(BASE + r).decode('utf8', 'replace')
        m = re.search(r'["\']([^"\']+\.(?:web)?vtt)["\']', t)
        if not m: return None
        u = m.group(1); u = u if u.startswith('http') else BASE + u
        b = get(u); f = f"{OUT}/{folder}/{r.strip('/').split('/')[-1]}.vtt"
        if b: open(f, 'wb').write(b); return f
    with cf.ThreadPoolExecutor(8) as ex: got = [x for x in ex.map(one, res) if x]
    print(folder, len(got), 'transcripts')
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    open(f'{OUT}/diffyqs.pdf', 'wb').write(get('https://www.jirka.org/diffyqs/diffyqs.pdf'))
    with cf.ThreadPoolExecutor(4) as ex:
        for f in [ex.submit(pdfs, '18-703-modern-algebra-spring-2013', 'lecture-notes', 'algebra-notes'),
                  ex.submit(pdfs, '18-100a-real-analysis-fall-2020', 'lecture-notes-and-readings', 'analysis-notes'),
                  ex.submit(vtts, '18-100a-real-analysis-fall-2020', 'video-lectures', 'analysis-transcripts'),
                  ex.submit(vtts, '18-06-linear-algebra-spring-2010', 'video-lectures', 'linear-transcripts')]: f.result()
