#!/usr/bin/env python3
import hashlib, html, json, os, re, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OWNER = 'Nolan-0911'
REPO = 'lilite-plugins'
BRANCH = 'main'
BASE = os.environ.get('LILITE_BASE_URL', f'https://cdn.jsdelivr.net/gh/{OWNER}/{REPO}@{BRANCH}').rstrip('/')
RAW_BASE = f'https://raw.githubusercontent.com/{OWNER}/{REPO}/{BRANCH}'
CDN_BASE = f'https://cdn.jsdelivr.net/gh/{OWNER}/{REPO}@{BRANCH}'
PAGES_BASE = f'https://{OWNER}.github.io/{REPO}'
SOURCE_TITLE = '诺兰的轻哩插件源'
SOURCE_DESC = '轻哩 LiLite 自用插件合集，由诺兰Nolan维护，支持添加源检查更新'

def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 lilite-plugin-sync'})
    with urllib.request.urlopen(req, timeout=45) as r:
        return r.read()

def parse_header(text):
    m = re.search(r'//\s*==LiLite==(.*?)//\s*==/LiLite==', text, re.S)
    meta = {}
    if m:
        for line in m.group(1).splitlines():
            mm = re.match(r'\s*//\s*@(\w+)\s+(.+?)\s*$', line)
            if mm:
                meta[mm.group(1).lower()] = mm.group(2).strip()
    return meta

def fmt_size(n):
    if n < 1024: return f'{n} B'
    if n < 1024 * 1024: return f'{n / 1024:.1f} KB'
    return f'{n / 1024 / 1024:.2f} MB'

def esc(v):
    return html.escape(str(v or ''), quote=True)

def main():
    sources = json.loads((ROOT / 'sources.json').read_text(encoding='utf-8'))
    plugins_dir = ROOT / 'plugins'
    plugins_dir.mkdir(exist_ok=True)
    old_manifest = {}
    try:
        old_manifest = json.loads((ROOT / 'plugins.json').read_text(encoding='utf-8'))
    except Exception:
        pass
    old_by_id = {p.get('id'): p for p in old_manifest.get('plugins', []) if isinstance(p, dict)}
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')
    entries = []
    changed = False
    for idx, src in enumerate(sources):
        slug = src['slug']
        data = fetch(src['source'])
        text = data.decode('utf-8')
        if '// ==LiLite==' not in text or '// ==/LiLite==' not in text:
            raise SystemExit(f'{slug}: 不是有效的轻哩插件')
        meta = parse_header(text)
        if not meta.get('name'):
            raise SystemExit(f'{slug}: 缺少 @name')
        out = plugins_dir / f'{slug}.js'
        old_bytes = out.read_bytes() if out.exists() else b''
        if old_bytes != data:
            changed = True
            out.write_bytes(data)
        sha = hashlib.sha256(data).hexdigest()
        prev = old_by_id.get(slug, {})
        updated = prev.get('updatedAt') if prev.get('sha256') == sha and prev.get('updatedAt') else now
        if updated == now:
            changed = True
        rel = f'plugins/{slug}.js'
        entry = {
            'id': slug, 'slug': slug,
            'name': meta.get('name', slug), 'title': meta.get('name', slug),
            'version': meta.get('version', '1.0'),
            'description': meta.get('description', ''),
            'author': meta.get('author', '诺兰Nolan'),
            'icon': meta.get('icon', 'puzzlepiece.extension'),
            'fileName': f'{slug}.js', 'filename': f'{slug}.js',
            'file': rel, 'path': rel,
            'url': f'{BASE}/{rel}', 'downloadUrl': f'{BASE}/{rel}', 'scriptUrl': f'{BASE}/{rel}',
            'rawUrl': f'{RAW_BASE}/{rel}', 'cdnUrl': f'{CDN_BASE}/{rel}', 'pageUrl': f'{PAGES_BASE}/{rel}',
            'sha256': sha, 'size': len(data), 'updatedAt': updated, 'order': idx,
        }
        entries.append(entry)
    entries.sort(key=lambda x: x['order'])
    if not old_manifest:
        changed = True
    manifest = {
        'format': 'lilite-plugin-source', 'id': 'liuying-lilite-plugins',
        'name': SOURCE_TITLE, 'title': SOURCE_TITLE, 'description': SOURCE_DESC,
        'version': 1, 'updatedAt': now if changed else old_manifest.get('updatedAt', now),
        'count': len(entries), 'sourceUrl': f'{BASE}/plugins.json',
        'plugins': entries, 'items': entries,
    }
    (ROOT / 'plugins.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (ROOT / 'source.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (ROOT / 'index.json').write_text(json.dumps(entries, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    lines = [f'# {SOURCE_TITLE}', '', SOURCE_DESC, '',
             f'**插件源地址**：`{BASE}/plugins.json`', '',
             '| 插件 | 版本 | 说明 | 直链 |', '| --- | --- | --- | --- |']
    for e in entries:
        lines.append(f"| {e['name']} | {e['version']} | {e['description']} | [{e['fileName']}]({e['url']}) |")
    lines += ['', '## 更新方式', '', '在轻哩「设置 › 插件」添加上面的插件源地址；以后更新仓库里的 `plugins/*.js`，版本号递增后即可在源里检查更新。', '']
    (ROOT / 'README.md').write_text('\n'.join(lines), encoding='utf-8')

    cards = []
    for e in entries:
        cards.append(f'''<article class="card">
  <div class="card-head"><div><h2>{esc(e['name'])}</h2><div class="meta"><span class="ver">v{esc(e['version'])}</span><span>{esc(e['author'])}</span><span>{fmt_size(e['size'])}</span></div></div><span class="dot"></span></div>
  <p>{esc(e['description'])}</p>
  <div class="link-row"><code>{esc(e['fileName'])}</code><button class="copy" data-copy="{esc(e['url'])}">复制直链</button></div>
  <div class="actions"><a class="btn primary" href="{esc(e['url'])}" download="{esc(e['fileName'])}">下载插件</a><a class="btn" href="{esc(e['rawUrl'])}" target="_blank" rel="noopener">备用地址</a></div>
</article>''')
    page = f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{esc(SOURCE_TITLE)}</title>
<style>
:root{{--bg:#f2f3f7;--card:#fff;--text:#17181c;--sub:#7b7e87;--line:#e8e9ef;--accent:#e6436d;--accent2:#fbebf0}}
@media(prefers-color-scheme:dark){{:root{{--bg:#0f1013;--card:#1c1d22;--text:#f3f4f6;--sub:#9a9da6;--line:#2b2d35;--accent:#ff6b91;--accent2:#351c27}}}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif}}
.wrap{{max-width:860px;margin:0 auto;padding:28px 16px 48px}}header{{margin-bottom:18px}}h1{{font-size:26px;margin:0 0 6px;letter-spacing:-.02em}}.lead{{color:var(--sub);margin:0}}
.source{{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;margin-top:18px}}.source-title{{font-weight:700;margin-bottom:10px}}
.source-row{{display:flex;gap:8px;align-items:center;background:var(--accent2);border-radius:12px;padding:10px 12px}}
.source-row code{{flex:1;min-width:0;overflow-wrap:anywhere;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text)}}
button{{border:0;background:var(--accent);color:#fff;border-radius:10px;padding:8px 12px;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}}button:active{{opacity:.75}}
.grid{{display:grid;gap:12px;margin-top:16px}}@media(min-width:680px){{.grid{{grid-template-columns:1fr 1fr}}}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;display:flex;flex-direction:column;gap:10px}}
.card-head{{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}}h2{{font-size:18px;margin:0 0 4px}}.meta{{display:flex;flex-wrap:wrap;gap:8px;color:var(--sub);font-size:12px}}.ver{{color:var(--accent);font-weight:700}}
.dot{{width:10px;height:10px;border-radius:50%;background:var(--accent);margin-top:7px;flex:none}}.card p{{margin:0;color:var(--sub);font-size:13.5px;line-height:1.65;flex:1}}
.link-row{{display:flex;gap:8px;align-items:center;background:var(--bg);border-radius:10px;padding:8px 10px}}.link-row code{{flex:1;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--sub);overflow-wrap:anywhere}}
.actions{{display:flex;gap:8px}}.btn{{flex:1;text-align:center;text-decoration:none;border:1px solid var(--line);color:var(--text);border-radius:12px;padding:10px 12px;font-weight:600;font-size:14px}}.btn.primary{{background:var(--accent);border-color:var(--accent);color:#fff}}
.note{{color:var(--sub);font-size:12.5px;margin:10px 0 0}}.note b{{color:var(--text)}}
</style>
</head>
<body>
<div class="wrap">
<header><h1>{esc(SOURCE_TITLE)}</h1><p class="lead">轻哩 LiLite 自用插件源 · {len(entries)} 个插件</p></header>
<section class="source">
  <div class="source-title">添加源地址</div>
  <div class="source-row"><code id="src">{esc(BASE)}/plugins.json</code><button class="copy" data-copy="{esc(BASE)}/plugins.json">复制源地址</button></div>
  <p class="note">在轻哩「设置 › 插件」里添加源；以后插件升级后直接在这里检查更新即可。也可以复制下方单个插件的直链，用「从网址安装」。</p>
</section>
<div class="grid">{''.join(cards)}</div>
</div>
<script>
document.querySelectorAll('.copy').forEach(function(b){{b.addEventListener('click',function(){{var t=b.getAttribute('data-copy');var done=function(){{var old=b.textContent;b.textContent='已复制';setTimeout(function(){{b.textContent=old}},1200)}};if(navigator.clipboard&&window.isSecureContext){{navigator.clipboard.writeText(t).then(done).catch(function(){{}})}}else{{var ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{{document.execCommand('copy');done()}}catch(e){{}}document.body.removeChild(ta)}}}})}})
</script>
</body>
</html>'''
    (ROOT / 'index.html').write_text(page, encoding='utf-8')
    print(f'synced {len(entries)} plugins, changed={changed}, base={BASE}')

if __name__ == '__main__':
    main()
