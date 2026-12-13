"""Confirm the active service and provision the single, fixed EUR 59 catalog entry."""
from pathlib import Path
import os,json,subprocess,re,sys,fcntl
HERE=Path(__file__).resolve().parent/'deployments/sale59'
private=Path('/srv/marka-course-academy/private')
sys.path.insert(0,str(private/'safety15-a7d3fece8de9'))
import ops
from runtime import APP
from deploy import state,sql
def main():
 os.umask(0o077)
 with (private/'checkout-release.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  root=ops.inspect_current(APP)[0]
  st=json.loads(state())
  if not st['installed'] or st['exam']!=20:raise ValueError('course')
  print(sql("""SELECT 'DB '||proname||' '||length(prosrc)||' basic='||(prosrc LIKE '%11111111-1111-4111-8111-111111111111%')||' promo='||(prosrc like '%ROOFINGBETA10%')||' currency='||(prosrc like '%12000%') FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('mca_prepare_checkout','mca_apply_checkout_event','mca_ads_receipt','has_promo_course_access');
  SELECT 'AMOUNT '||price_cents||' '||currency FROM public.courses WHERE slug='bezpieczenstwo-na-dachu';"""))
  for f,terms in [('components/SafetyCourse.tsx',['{c.status}','{c.statusText}','{c.tax}','<aside','{!entry.allowed && <aside']),('lib/mca-checkout.server.ts',['body?.courseId === renovation','12000','proof.course !== renovation','STRIPE_PRICE_BASIC','STRIPE_PRICE_RENOVATION']),('lib/mca-webhook.server.ts',['12000','const paid = state === "paid"']),('components/CourseCheckout.tsx',['rememberOrder','isPlayPurchaseSurface','common.buy','120','59']),('lib/mca-ads.ts',['12000','120','mca_payment'])]:
   s=(root/'src'/f).read_text()
   print(f,[s.count(t) for t in terms])
  p=subprocess.run(['docker','exec','-i',APP,'node','--input-type=module','-'],input=(HERE/'catalog.mjs').read_text(),capture_output=True,text=True)
  for line in p.stdout.splitlines():
   if line.startswith(('CHECK','PRICE_LIST_RESTRICTED','PRICE_OK','CATALOG_STOP','ENDPOINT_','LIVE_')): print(line[:170])
  match=re.search(r'^PRICE_OK (price_[A-Za-z0-9]+)$',p.stdout,re.M)
  if p.returncode!=0 or not match or 'LIVE_5900_EUR_SESSION_EXPIRED_UNPAID' not in p.stdout:sys.exit('CATALOG_NOT_VERIFIED')
  (private/'mca-safety-price.json').write_text(json.dumps({'id':st['id'],'price':match[1],'amount':5900,'root':str(root)}))
if __name__=='__main__':main()
