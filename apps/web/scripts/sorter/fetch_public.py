#!/usr/bin/env python3
"""
Download the PUBLIC, CC BY 4.0 picture sets the sorter's student learns from, and write manifest.json for measure.mjs.
Runs on GitHub's machines (the sorter-train job), never on a dentist's device. The pictures are used only to make numbers; they are never put in the app.

  python scripts/sorter/fetch_public.py --data /tmp/sorter-data --faces 900 --cephs 700

Sets (all CC BY 4.0; attribution in docs/sorter-training-sources.md):
  - MIO, My Intraoral Images (Zenodo 10.5281/zenodo.22047269): intraoral clinical photographs      -> label "intra"
  - Aariz (Figshare 10.6084/m9.figshare.27986417): lateral cephalograms                             -> label "ceph"
  - FairFace (github.com/joojs/fairface, HF HuggingFaceM4/FairFace): face photos, all ages and tones -> label "face"
"""
import argparse, io, json, os, random, sys, urllib.request, zipfile

IMG = ('.jpg', '.jpeg', '.png', '.bmp', '.webp')
UA = {'User-Agent': 'casecapture-sorter-training'}


def get(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    print(f'downloading {url}', flush=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req) as r, open(dest + '.part', 'wb') as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    os.replace(dest + '.part', dest)
    return dest


def unzip(path, into):
    if os.path.isdir(into) and any(os.scandir(into)):
        return
    os.makedirs(into, exist_ok=True)
    with zipfile.ZipFile(path) as z:
        z.extractall(into)


def images_under(root):
    for d, _, files in os.walk(root):
        for f in files:
            if f.lower().endswith(IMG) and not f.startswith('._'):
                yield os.path.join(d, f)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True)
    ap.add_argument('--faces', type=int, default=900)
    ap.add_argument('--cephs', type=int, default=700)
    ap.add_argument('--out', default='manifest.json')
    a = ap.parse_args()
    os.makedirs(a.data, exist_ok=True)
    random.seed(20261126)
    items = []

    # MIO intraoral photographs: every picture, one group per file (the set has no patient ids we can rely on)
    for name in ('SANO.zip', 'GINGIVITIS.zip', 'PERIODONTITIS.zip'):
        z = get(f'https://zenodo.org/records/22047269/files/{name}?download=1', os.path.join(a.data, name))
        unzip(z, os.path.join(a.data, 'mio', name[:-4]))
    for p in images_under(os.path.join(a.data, 'mio')):
        items.append({'path': p, 'label': 'intra', 'group': 'mio-' + os.path.splitext(os.path.basename(p))[0]})

    # Aariz lateral cephalograms
    z = get('https://ndownloader.figshare.com/files/51041642', os.path.join(a.data, 'Aariz.zip'))
    unzip(z, os.path.join(a.data, 'aariz'))
    cephs = sorted(images_under(os.path.join(a.data, 'aariz')))
    random.shuffle(cephs)
    for p in cephs[: a.cephs]:
        items.append({'path': p, 'label': 'ceph', 'group': 'aariz-' + os.path.splitext(os.path.basename(p))[0]})

    # FairFace faces: the smallest parquet shard of the 0.25-padding version
    tree = json.load(urllib.request.urlopen(urllib.request.Request('https://huggingface.co/api/datasets/HuggingFaceM4/FairFace/tree/main/0.25', headers=UA)))
    shard = min((t for t in tree if t['path'].endswith('.parquet')), key=lambda t: t['size'])
    pq = get('https://huggingface.co/datasets/HuggingFaceM4/FairFace/resolve/main/' + shard['path'], os.path.join(a.data, 'fairface.parquet'))
    import pyarrow.parquet as papq  # only needed here

    table = papq.read_table(pq)
    col = table.column('image').to_pylist()
    fdir = os.path.join(a.data, 'fairface')
    os.makedirs(fdir, exist_ok=True)
    picks = list(range(len(col)))
    random.shuffle(picks)
    for i in picks[: a.faces]:
        img = col[i]
        data = img.get('bytes') if isinstance(img, dict) else img
        if not data:
            continue
        p = os.path.join(fdir, f'{i}.jpg')
        if not os.path.exists(p):
            with open(p, 'wb') as f:
                f.write(data)
        items.append({'path': p, 'label': 'face', 'group': f'fairface-{i}'})

    with open(a.out, 'w') as f:
        json.dump(items, f)
    counts = {}
    for it in items:
        counts[it['label']] = counts.get(it['label'], 0) + 1
    print(f'manifest: {len(items)} pictures {counts} -> {a.out}')


if __name__ == '__main__':
    sys.exit(main())
