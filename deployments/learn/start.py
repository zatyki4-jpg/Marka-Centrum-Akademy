"""Add private bookmarks, gated feedback, and verification shortcuts for the safety course."""
from pathlib import Path
import os,sys,re,fcntl,json,shutil,tempfile,urllib.request
HERE=Path(__file__).resolve().parent
from patch import patch,check
from fixture import probe
def inspect(root,cid):
 for f in ['lib/mca-checkout.server.ts','lib/mca-webhook.server.ts','components/CourseCheckout.tsx','lib/mca-purchase-surface.ts','lib/promo/access.ts']:
  p=root/'src'/f
  if p.exists():
   source=p.read_text()
   print(f,'safety',any(t in source for t in (cid,'bezpieczenstwo-na-dachu','SAFETY')),'5900',source.count('5900'),'12000',source.count('12000'),'basic',source.count('STRIPE_PRICE_BASIC'),flush=True)
 from deploy import sql
 print(sql("""SELECT 'DB '||proname||' safety='||(prosrc ilike '%bezpieczenstwo-na-dachu%' OR prosrc like '%'||(SELECT id::text FROM public.courses WHERE slug='bezpieczenstwo-na-dachu')||'%')||' 59='||(prosrc like '%5900%')||' 120='||(prosrc like '%12000%') FROM pg_proc WHERE pronamespace='public'::regnamespace AND (proname like '%checkout%' OR proname like '%promo_course_access%' OR proname like '%promo%redeem%' OR proname LIKE '%stripe%') limit 12;"""),flush=True)
def deploy():
 private=Path('/srv/marka-course-academy/private')
 base=private/'safety15-a7d3fece8de9'
 sys.path.insert(0,str(base))
 import ops
 from runtime import APP,environment_fingerprint,prepare_runtime,run_compose,probe_image
 from deploy import live,sql,state
 os.umask(0o077)
 with (private/'checkout-release.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  root,project,service,directory,files,envs,previous=ops.inspect_current(APP)
  rollback=private/'safety15-learning-rollback.json'
  if sys.argv[1:]==['restore']:
   data=json.loads(rollback.read_text())
   check(data['target']==str(root) and data['fingerprint']==environment_fingerprint() and data['command'][:2]==['docker','compose'],'Review rollback')
   run_compose(data['command'],'RESTORE')
   return
  check(directory.is_relative_to(root) and (root/'src/components/SafetyLesson.tsx').read_bytes()==(base/'SafetyLesson.tsx').read_bytes(),'Verify base')
  cid=json.loads(state())['id']
  inspect(root,cid)
  if (root/'src/components/SafetyTools.tsx').exists():
   live();probe();print('LEARNING_ALREADY_ACTIVE');return
  ddl=(HERE/'learning.sql').read_text()
  if sql("select to_regclass('public.mca_safety_mark') is not null;")=='t':ddl=''
  probe(ddl)
  fingerprint=environment_fingerprint()
  target=Path(tempfile.mkdtemp(prefix='bhp-learning-',dir=ops.RELEASES))
  shutil.copytree(root,target,dirs_exist_ok=True,symlinks=True,ignore=shutil.ignore_patterns('node_modules','.git','.output','.tanstack','.vinxi','dist'))
  patch(target,cid)
  nd=ops.local_copy(root,target,directory)
  nf=[ops.local_copy(root,target,f) for f in files]
  ne=[ops.local_copy(root,target,f) for f in envs]
  override=nd/'safety-learning.compose.json'
  check(not override.exists() and not override.is_symlink(),'Review override')
  tag='mca-safety:'+target.name
  d={'services':{service:{'build':{'context':str(target)},'image':tag}}}
  override.write_text(json.dumps(d))
  cmd=ops.compose(project,nd,[*nf,override],ne)
  def conf(command):return json.loads(ops.run(*command,'config','--format','json',capture=True))['services'][service].get('environment')
  check(conf(cmd)==conf(previous),'Verify configuration')
  live()
  run_compose(cmd+['build',service],'BUILD')
  image=prepare_runtime(tag,tag+'-runtime')
  probe_image(image)
  d['services'][service]['image']=tag+'-runtime'
  override.write_text(json.dumps(d))
  check(ops.inspect_current(APP)[0]==root and environment_fingerprint()==fingerprint,'Deployment changed')
  up=['up','-d','--no-build','--no-deps','--wait',service]
  restore=previous+up
  rollback.write_text(json.dumps({'target':str(target),'command':restore,'fingerprint':fingerprint}))
  if ddl:sql('BEGIN;'+ddl+'COMMIT;')
  try:
   run_compose(cmd+up,'SWITCH')
   check(ops.run('docker','inspect','-f','{{.Image}}',APP,capture=True).strip()==image and environment_fingerprint()==fingerprint,'Verify image')
   live()
   for host in ['https://markacentrumacademy.eu','https://www.markacentrumacademy.eu']:
    with urllib.request.urlopen(host+'/kurs/bezpieczenstwo-na-dachu',timeout=18) as res:
     body=res.read().decode()
     check('Zapisy w przygotowaniu' in body and 'Dostęp administratora' not in body,'Check anonymous safety page')
  except BaseException:
   run_compose(restore,'RESTORE')
   raise
  print('MCA_LEARNING_ACTIVE GUEST_OK BOTH_HOSTS_OK',flush=True)
  probe()
if __name__=='__main__':
 try:deploy()
 except Exception as e:
  print('LEARNING_STOP',type(e).__name__,str(e)[:110] if isinstance(e,ValueError) else '')
  sys.exit(1)
