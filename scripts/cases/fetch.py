import sys, os, json, urllib.request, concurrent.futures as cf
uuid, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
items=[]; tok=None
while True:
    u=f"https://storage.googleapis.com/storage/v1/b/idc-open-data/o?prefix={uuid}/&fields=items(name,size),nextPageToken&maxResults=1000"+(f"&pageToken={tok}" if tok else "")
    j=json.load(urllib.request.urlopen(u)); items+=j.get('items',[]); tok=j.get('nextPageToken')
    if not tok: break
def get(it):
    p=os.path.join(out, os.path.basename(it['name']))
    if os.path.exists(p) and os.path.getsize(p)==int(it['size']): return
    for a in range(4):
        try: urllib.request.urlretrieve("https://storage.googleapis.com/idc-open-data/"+it['name'], p); return
        except Exception as e: err=e
    raise err
with cf.ThreadPoolExecutor(16) as ex: list(ex.map(get, items))
print(uuid, len(items), 'files')
