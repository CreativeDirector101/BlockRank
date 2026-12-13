"""Print a self-contained Keiki files build script. No keys or contact details."""
from pathlib import Path
import sys
def build():
    p=Path(__file__).parent
    modules=['grid_render','portfolio','dashboard','report_pdf','insights','rank_history','street_map']
    code=''.join((p/(m+'.py')).read_text()+'\n' for m in modules)
    driver=(p/'report_render.py').read_text().splitlines()
    code+="\nos.environ['BLOCKRANK_STREETS']='1'\n"
    code+='\n'.join(l for l in driver if not any(l.startswith('from '+m+' import') for m in modules))
    return """#!/bin/bash
set -euo pipefail
umask 077
root=/home/daytona/.blockrank-visual-v1
mkdir -p "$root"
tmp=$(mktemp "$root/renderer.XXXXXXXXXX")
trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<'BLOCKRANK_CODE'
#!/usr/bin/env -S python3 -I
"""+code+"""
BLOCKRANK_CODE
chmod 700 "$tmp"
"$tmp" check
mv -f "$tmp" "$root/blockrank-render-v1"
"""
if __name__=='__main__':
    print(build(),end='')
