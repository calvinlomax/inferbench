#!/usr/bin/env python3
"""Regenerate browser data and run catalog/engine checks in flag-free Chrome."""
from pathlib import Path
import subprocess
import sys
root=Path(__file__).resolve().parents[1]
subprocess.run([sys.executable,str(root/'scripts/build-hardware-catalog.py')],check=True,cwd=root)
subprocess.run([sys.executable,str(root/'tests/hardware-browser.py'),str(root/'index.html')],check=True,cwd=root)
