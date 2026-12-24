"""Download the final exams MIT publishes for 18.06 Linear Algebra: python3 fetch.py <folder>. Nothing is redistributed here."""
import concurrent.futures as cf, json, os, re, sys, urllib.parse, urllib.request

BASE = 'https://web.mit.edu/18.06/www/'
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)


def get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(urllib.parse.quote(url, safe=':/%'), headers={'User-Agent': 'exam-topic-study'}), timeout=40) as r:
            return r.read()
    except Exception as e:
        print('missing:', url, e)
        return b''


wanted = {p['term'] for p in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'papers.json')))['papers']}
pages = sorted(set(re.findall(r'href="((?:Fall|Spring)\d\d/[^"]+)"', get(BASE + 'old.shtml').decode('latin1'))))
found = {}
for page in pages:
    term = page.split('/')[0]
    if term not in wanted:
        continue
    for link in re.findall(r'(?i)href="([^"]*final[^"]*\.pdf|[^"]*Examfblank\.pdf)"', get(BASE + page).decode('latin1')):
        if 'practice' not in link.lower():
            kind = 'sol' if re.search(r'sol|answer', link, re.I) else 'paper'
            found.setdefault((term, kind), urllib.parse.urljoin(BASE + page, link))
with cf.ThreadPoolExecutor(6) as pool:
    for (name, _), data in zip(found.items(), pool.map(get, found.values())):
        if data[:4] == b'%PDF':
            open(f'{OUT}/{name[0]}-{name[1]}.pdf', 'wb').write(data)
print(len(os.listdir(OUT)), 'files')
