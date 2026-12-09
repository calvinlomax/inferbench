#!/usr/bin/env python3
"""Check that the static GitHub Pages entry point references committed assets."""
from html.parser import HTMLParser
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
html = (root / 'index.html').read_text(encoding='utf-8')

class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = []
        self.ids = set()
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if 'id' in values:
            self.ids.add(values['id'])
        for key in ('src', 'href'):
            value = values.get(key, '')
            if value.startswith('./'):
                self.assets.append(value[2:])

page = Page()
page.feed(html)
assert page.assets, 'No local assets found in index.html'
for asset in page.assets:
    target = root / asset
    assert target.is_file(), f'Missing GitHub Pages asset: {asset}'
for element_id in re.findall(r"\$\('([^']+)'\)", (root / 'index.js').read_text(encoding='utf-8')):
    assert element_id in page.ids, f'Missing DOM id used by index.js: {element_id}'
for element_id in re.findall(r"\$\('([^']+)'\)", (root / 'hardware-ui.js').read_text(encoding='utf-8')):
    assert element_id in page.ids, f'Missing DOM id used by hardware-ui.js: {element_id}'
print(f'GitHub Pages assets OK: {len(page.assets)} local files, {len(page.ids)} DOM ids')
