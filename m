"""MCA 1.5. Inspect the active release and unpack its host-encrypted materials."""
from pathlib import Path
import os, sys, json, subprocess, hashlib, lzma, base64, tempfile, shutil
os.umask(0o077)
here=Path(__file__).resolve().parent
os.chdir(here)
base=Path('/srv/marka-course-academy')
private=base/'private'
if not private.is_dir() or os.geteuid()!=0:sys.exit('Use Academy host')
key=private/'mca-safety-15.delivery'
def output(*args,input=None):
 return subprocess.run(args,capture_output=True,check=True,input=input,text=True).stdout.strip()
def sql(s):
 return output('docker','exec','-i','mca-sb-db','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres',input="BEGIN READ ONLY;"+s+";COMMIT;")
def inspect():
 print('MCA',output('docker','inspect','-f','{{.Config.Image}} {{.State.Status}}','mca-course-test'))
 print('STORAGE',shutil.disk_usage(private).free//2**20,'MiB')
 print(sql("""SELECT 'MODULE '||s.position||' LESSON '||l.position||' '||l.lesson_type::text||' preview='||l.is_free_preview||' '||left(l.title,58) FROM public.courses c JOIN public.stages s ON s.course_id=c.id JOIN public.lessons l ON l.stage_id=s.id WHERE c.slug='bezpieczenstwo-na-dachu' ORDER BY s.position,l.position;
 SELECT 'EXAM '||question_count||' threshold='||pass_threshold||' attempts='||(select count(*) from public.final_exam_attempts a where a.exam_id=f.id) FROM public.final_exams f JOIN public.courses c ON f.course_id=c.id WHERE c.slug='bezpieczenstwo-na-dachu';
 SELECT 'POOL '||z.is_exam_pool||' questions='||count(q.id)||' options='||sum((select count(*) from public.quiz_options o where o.question_id=q.id)) FROM public.quizzes z JOIN public.stages s ON s.id=z.stage_id JOIN public.courses c ON c.id=s.course_id LEFT JOIN public.quiz_questions q ON q.quiz_id=z.id WHERE c.slug='bezpieczenstwo-na-dachu' GROUP BY z.is_exam_pool;
 SELECT 'PREVIOUS ACCESS '||count(*) FROM public.enrollments e JOIN public.courses c ON c.id=e.course_id WHERE c.slug='bezpieczenstwo-na-dachu'"""))
def exchange():
 from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey,X25519PublicKey
 from cryptography.hazmat.primitives.serialization import Encoding,PublicFormat
 from cryptography.hazmat.primitives.ciphers.aead import AESGCM
 if not key.exists():
  with key.open('xb') as f:f.write(os.urandom(32))
 priv=X25519PrivateKey.from_private_bytes(key.read_bytes())
 pub=priv.public_key().public_bytes(Encoding.Raw,PublicFormat.Raw)
 if len(sys.argv)==1:
  print('DELIVERY PUBLIC ID')
  for i in range(0,32,8):print(' '.join(pub[i:i+8].hex()[n:n+4] for n in range(0,16,4)))
  print('CHECK',hashlib.sha256(pub).hexdigest()[:10]);return
 src=here/'deployments'/'safety15'
 digest=hashlib.sha256()
 parts=[]
 for name in sorted(src.glob('*.box')):
  part=base64.b64decode(name.read_bytes(),validate=True)
  parts.append(part);digest.update(part)
 token=digest.hexdigest()
 if len(sys.argv[1])<12 or not token.startswith(sys.argv[1]):sys.exit('Verify delivery fingerprint '+token[:16])
 box=b''.join(parts)
 k=hashlib.sha256(b'MCA15'+priv.exchange(X25519PublicKey.from_public_bytes(box[:32]))).digest()
 files=json.loads(lzma.decompress(AESGCM(k).decrypt(box[32:44],box[44:],b'MCA15')))
 target=private/('safety15-'+token[:12])
 if not target.exists():
  temp=Path(tempfile.mkdtemp(dir=private))
  for name,data in files.items():
   if '/' in name or name.startswith('.'):raise ValueError('Unexpected file')
   (temp/name).write_bytes(base64.b64decode(data))
  temp.rename(target)
 print('MCA15 unpacked',target.name,flush=True)
 subprocess.run(['python3','deploy.py','check'],cwd=target,check=True)
if len(sys.argv)==1:inspect()
exchange()
