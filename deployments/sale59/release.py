"""Release safety checkout with database and service guards."""
from pathlib import Path
import os,sys,re,fcntl,json,shutil,tempfile,urllib.request,urllib.error,subprocess
HERE=Path(__file__).resolve().parent
from install59 import patch,check,migrate
def functions(sql):
 defs=[]
 for identity in ["mca_prepare_checkout(uuid,uuid,boolean)","mca_apply_checkout_event(uuid,uuid,uuid,text,boolean,text,text,integer,text,timestamp with time zone)"]:
  defs.append(sql("select pg_get_functiondef('public."+identity+"'::regprocedure)"))
 return defs
def probe(sql,cid,ddl=''):
 sql("BEGIN;SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s';"+ddl+(HERE/'test.sql').read_text().replace('@course@',cid)+'ROLLBACK;')
 print('DB_OK 5900 UNPAID_DENIED RETRY_OK DUPLICATE_OK LIFETIME_40',flush=True)
def web(cid):
 for host in ['https://markacentrumacademy.eu','https://www.markacentrumacademy.eu']:
  with urllib.request.urlopen(host+'/kurs/bezpieczenstwo-na-dachu',timeout=18) as res:
   body=res.read().decode()
   check('Zapisy w przygotowaniu' not in body and 'Dostęp administratora' not in body and 'data-mca-sale="safety-59"' in body and '59 €' in body,'Check anonymous safety page')
  req=urllib.request.Request(host+'/api/academy/checkout',data=json.dumps({'courseId':cid}).encode(),headers={'Origin':host,'Content-Type':'application/json'})
  try:urllib.request.urlopen(req,timeout=18).close()
  except urllib.error.HTTPError as e:
   if e.code==401 and json.load(e).get('error')=='sign_in_required':continue
   raise ValueError('New checkout route status '+str(e.code))
  raise ValueError('Authentication check')
 print('BOTH_ORIGINS_SALE_OK CHECKOUT_LOGIN_GUARD_OK',flush=True)
def events():
 import datetime
 counts={}
 now=datetime.datetime.now().astimezone()
 for f in Path('/var/log/nginx').glob('*access*.log'):
  if f.is_symlink() or not f.is_file():continue
  with f.open('rb') as log:
   log.seek(max(0,f.stat().st_size-2000000))
   for line in log:
    m=re.search(rb'\[([^\]]+)\] "POST /api/stripe/webhook HTTP/[^"]+" (\d+)',line)
    if m:
     try:t=datetime.datetime.strptime(m[1].decode(),'%d/%b/%Y:%H:%M:%S %z')
     except ValueError:continue
     if 0<(now-t).total_seconds()<3600:counts[int(m[2])]=counts.get(int(m[2]),0)+1
 print('RECENT_WEBHOOK_HTTP',counts,flush=True)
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
  rollback=private/'safety59-sale-rollback.json'
  if sys.argv[1:]==['restore']:
   data=json.loads(rollback.read_text())
   check(data['target']==str(root) and data['fingerprint']==environment_fingerprint() and data['command'][:2]==['docker','compose'],'Review rollback')
   run_compose(data['command'],'RESTORE')
   return
  check(directory.is_relative_to(root) and (root/'src/components/SafetyTools.tsx').is_file(),'Verify base')
  cid=json.loads(state())['id']
  events()
  cfg=json.loads((private/'mca-safety-price.json').read_text())
  check(cfg['id']==cid and cfg['amount']==5900,'Safety price')
  if 'data-mca-sale="safety-59"' in (root/'src/components/SafetyCourse.tsx').read_text():
   live();web(cid);probe(sql,cid);print('MCA_SALE_ALREADY_LIVE');return
  check(cfg['root']==str(root),'Base changed')
  original=functions(sql)
  ddl='' if cid in original[0] and cid in original[1] else migrate(original,cid)
  probe(sql,cid,ddl)
  fingerprint=environment_fingerprint()
  target=Path(tempfile.mkdtemp(prefix='bhp-sale-',dir=ops.RELEASES))
  shutil.copytree(root,target,dirs_exist_ok=True,symlinks=True,ignore=shutil.ignore_patterns('node_modules','.git','.output','.tanstack','.vinxi','dist'))
  patch(target,cid,cfg["price"])
  nd=ops.local_copy(root,target,directory)
  nf=[ops.local_copy(root,target,f) for f in files]
  ne=[ops.local_copy(root,target,f) for f in envs]
  override=nd/'safety59.compose.json'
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
  check(functions(sql)==original,'Database changed')
  if ddl:
   (private/(target.name+'-functions-before.sql')).write_text(';\n'.join(original)+';\n')
   sql("BEGIN;SET LOCAL lock_timeout='4s';"+ddl+'COMMIT;')
  try:
   run_compose(cmd+up,'SWITCH')
   check(ops.run('docker','inspect','-f','{{.Image}}',APP,capture=True).strip()==image and environment_fingerprint()==fingerprint,'Verify image')
   live()
   web(cid)
   probe(sql,cid)
  except BaseException:
   run_compose(restore,'RESTORE')
   raise
  print('MCA_SAFETY_59_LIVE',flush=True)
if __name__=='__main__':
 try:deploy()
 except Exception as e:
  print('SALE_STOP',type(e).__name__,str(e)[:110] if isinstance(e,ValueError) else '')
  sys.exit(1)
