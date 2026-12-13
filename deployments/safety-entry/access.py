"""Navigation for authenticated Academy users. No enrollment, pricing, progress, lesson or permission writes."""
from pathlib import Path
import os,sys,re,fcntl,json,shutil,tempfile,urllib.request
HERE=Path(__file__).resolve().parent
def check(ok,why):
 if not ok:raise ValueError(why)
def once(s,find,new):
 check(s.count(find)==1,'Expected one source match: '+find[:40])
 return s.replace(find,new,1)
def patch(root):
 src=root/'src'
 panel=src/'routes/_authenticated/panel.kurs.$slug.tsx'
 card=src/'components/SafetyCourse.tsx'
 helper=src/'components/SafetyEntry.tsx'
 check(not helper.exists() and not helper.is_symlink(),'Already patched')
 home=[]
 for f in (src/'routes/_authenticated').glob('panel*.tsx'):
  s=f.read_text()
  if re.search(r"""createFileRoute\(["']/\_authenticated/panel/?["']\)""",s):
   print('PANEL',f.name,'main',s.count('<main'),'title',s.count('<h1'),flush=True)
   if '<main' in s or '<h1' in s:home.append(f)
 check(len(home)==1,'Review student home route')
 dash=home[0]
 for f in [panel,card,helper,dash]:check(f.resolve()==f,'Refuse symlink')
 s=dash.read_text()
 pos=s.rfind('</main>')
 check(pos>0,'Missing panel main')
 opening=s.rfind('<main',0,pos)
 check(opening>=0,'Check student main')
 insert=s.index('>',opening,pos)+1
 s=s[:insert]+'\n<SafetyPanelEntry />\n'+s[insert:]
 dash.write_text('import { SafetyPanelEntry } from "@/components/SafetyEntry";\n'+s)
 s=panel.read_text()
 check('isAdmin ||' in s and 'course.slug' in s,'Check admin gate')
 s=once(s,'{t(`access.${status}`)}','{isAdmin && course.slug === "bezpieczenstwo-na-dachu" ? safetyAdminLabel(lang) : t(`access.${status}`)}')
 panel.write_text('import { safetyAdminLabel } from "@/components/SafetyEntry";\n'+s)
 s=card.read_text()
 s=once(s,'export function SafetyCoursePublicPage() {','export function SafetyCoursePublicPage() {\n  const entry = useSafetyEntry();')
 s=once(s,'</h1>','</h1>{entry.allowed && <div className="flex flex-wrap items-center gap-3">{entry.link}{entry.admin && <span className="text-sm font-semibold text-gold">{entry.labels[0]}</span>}</div>}')
 s=once(s,'<aside ','{!entry.allowed && <aside ')
 s=once(s,'</aside>','</aside>}{entry.allowed && <aside className="h-fit rounded-xl border border-gold/30 p-5">{entry.link}</aside>}')
 s=once(s,'export function SafetyCourseCard({ course }: { course: Course }) {','export function SafetyCourseCard({ course }: { course: Course }) {\n  const entry = useSafetyEntry();')
 s=once(s,'<div className="mt-auto flex items-end justify-between gap-3 pt-4">','{entry.allowed ? <div className="mt-auto pt-4">{entry.link}</div> : <div className="mt-auto flex items-end justify-between gap-3 pt-4">')
 s=once(s,'{c.details}</Link>\n      </div>','{c.details}</Link>\n      </div>}')
 card.write_text('import { useSafetyEntry } from "@/components/SafetyEntry";\n'+s)
 shutil.copyfile(HERE/'SafetyEntry.tsx',helper)
 print('ENTRY_PATCH_OK',flush=True)

def deploy():
 private=Path('/srv/marka-course-academy/private')
 base=private/'safety15-a7d3fece8de9'
 sys.path.insert(0,str(base))
 import ops
 from runtime import APP,environment_fingerprint,prepare_runtime,run_compose,probe_image
 from deploy import live
 os.umask(0o077)
 with (private/'checkout-release.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  root,project,service,directory,files,envs,previous=ops.inspect_current(APP)
  rollback=private/'safety15-entry-rollback.json'
  if sys.argv[1:]==['restore']:
   data=json.loads(rollback.read_text())
   check(data['target']==str(root) and data['fingerprint']==environment_fingerprint() and data['command'][:2]==['docker','compose'],'Review rollback')
   run_compose(data['command'],'RESTORE')
   return
  check(directory.is_relative_to(root) and (root/'src/components/SafetyLesson.tsx').read_bytes()==(base/'SafetyLesson.tsx').read_bytes(),'Verify base')
  if (root/'src/components/SafetyEntry.tsx').exists():
   live();print('ENTRY_ALREADY_ACTIVE');return
  fingerprint=environment_fingerprint()
  target=Path(tempfile.mkdtemp(prefix='bhp-entry-',dir=ops.RELEASES))
  shutil.copytree(root,target,dirs_exist_ok=True,symlinks=True,ignore=shutil.ignore_patterns('node_modules','.git','.output','.tanstack','.vinxi','dist'))
  patch(target)
  nd=ops.local_copy(root,target,directory)
  nf=[ops.local_copy(root,target,f) for f in files]
  ne=[ops.local_copy(root,target,f) for f in envs]
  override=nd/'safety-entry.compose.json'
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
  print('MCA_ENTRY_ACTIVE GUEST_OK BOTH_HOSTS_OK')
if __name__=='__main__':
 try:deploy()
 except Exception as e:
  print('ENTRY_STOP',type(e).__name__,str(e)[:110] if isinstance(e,ValueError) else '')
  sys.exit(1)
