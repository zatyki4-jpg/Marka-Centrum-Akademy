"""Verify the server's checkout product without a card or a customer."""
from pathlib import Path
import os,json,subprocess,re,sys,fcntl
HERE=Path(__file__).resolve().parent/'deployments/sale59'
private=Path('/srv/marka-course-academy/private')
sys.path.insert(0,str(private/'safety15-a7d3fece8de9'))
import ops
from runtime import APP
from deploy import state,sql
def verify(product):
 root=ops.inspect_current(APP)[0]
 st=json.loads(state())
 if not st['installed'] or st['exam']!=20:raise ValueError('course')
 print(sql("""SELECT 'PROMO '||left(replace(prosrc,chr(10),' '),375) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='has_promo_course_access';"""),flush=True)
 cfg=private/'mca-safety-price.json'
 recovery=private/'safety-catalog-product'
 if product=='inline' and recovery.exists():product=recovery.read_text().strip()
 if not re.fullmatch('(?:prod|price)_[A-Za-z0-9]+|inline',product):sys.exit('invalid catalog reference')
 p=subprocess.run(['docker','exec','-i',APP,'node','--input-type=module','-',product],input=(HERE/'check.mjs').read_text(),capture_output=True,text=True)
 for line in p.stdout.splitlines():
  if line.startswith(('PRODUCT','SESSION_STOP','CONFIG_OK','ENDPOINT_','CHECKOUT_OK')): print(line[:170])
 existing=re.search(r'^PRODUCT (prod_[A-Za-z0-9]+)$',p.stdout,re.M)
 if product=='inline' and existing:recovery.write_text(existing[1])
 match=re.search(r'^CONFIG_OK ((?:price|prod)_[A-Za-z0-9]+)$',p.stdout,re.M)
 if p.returncode!=0 or not match or 'CHECKOUT_OK_5900_EUR_EXPIRED_UNPAID' not in p.stdout:sys.exit('SESSION_NOT_VERIFIED')
 cfg.write_text(json.dumps({'id':st['id'],'price':match[1],'amount':5900,'root':str(root)}))
if __name__=='__main__':
 os.umask(0o077)
 with (private/'checkout-release.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  verify(sys.argv[1] if len(sys.argv)>1 else 'inline')
