"""Verify the host-specific package before running the preflight or release."""
from pathlib import Path
import sys,os,subprocess,base64,hashlib
os.umask(0o077)
here=Path(__file__).parent.resolve()
os.chdir(here)
digest='a7d3fece8de9808f6dbe1903b75a85864ef182555df7308c965c244a070dc69f'
h=hashlib.sha256()
for path in sorted((here/'deployments/safety15').glob('*.box')):
 h.update(base64.b64decode(path.read_bytes(),validate=True))
if h.hexdigest()!=digest:sys.exit('Wrong package')
private=Path('/srv/marka-course-academy/private')
target=private/('safety15-'+digest[:12])
mode={'a':'apply','r':'rollback','s':'inspect','c':'check'}[sys.argv[1] if len(sys.argv)>1 else 'c']
if not target.exists():
 subprocess.run(['python3','m',digest],check=True)
 if mode=='check':sys.exit(0)
os.chdir(target)
os.execvp('python3',['python3','deploy.py',mode])
