#!/usr/bin/env python3
"""Convert the supplied ES module to an ordered classic script for file:// use."""
from pathlib import Path
import re
root=Path(__file__).resolve().parents[1]
source=(root/'hardware-catalog.mjs').read_text()
assert 'export default hardwareCatalog;' in source
converted=re.sub(r'\bexport\s+(?=const\b)', '', source)
converted=converted.replace('export default hardwareCatalog;', '')
converted+='\n// Normalized extension entries are kept separately from the provided seed.\n'
converted+=(root/'hardware-catalog-extra.js').read_text()
(root/'hardware-catalog.js').write_text(converted)
print('Wrote hardware-catalog.js from hardware-catalog.mjs and hardware-catalog-extra.js')
