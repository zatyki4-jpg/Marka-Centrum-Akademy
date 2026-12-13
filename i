"""Show aggregate deployment prerequisites and delivery public key only."""
from pathlib import Path
import subprocess as sp, runpy,sys,hashlib,os,json,re
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding,PublicFormat
os.umask(0o077)
def run(*a,stdin=None):return sp.run(a,input=stdin,check=True,text=True,capture_output=True).stdout.strip()
def sql(s):
 return run('docker','exec','-i','mca-sb-db','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres',stdin="BEGIN READ ONLY;"+s+";COMMIT;")
print(sql("""select 'EXAM DEFAULT '||column_name||' '||column_default from information_schema.columns where table_schema='public' and table_name='final_exams' and column_name in ('max_attempts','duration_minutes');
select 'COURSE price='||price_cents||' published='||is_published from public.courses where slug='bezpieczenstwo-na-dachu';
select 'DB '||table_name||' '||string_agg(column_name,',') from information_schema.columns where table_schema='public' and table_name in ('quizzes','quiz_questions','quiz_options','quiz_answer_keys','quiz_question_translations','quiz_option_translations') group by table_name;
select 'CHECK '||proname||' progress='||(prosrc ilike '%lesson_progress%')||' pool='||(prosrc ilike '%is_exam_pool%')||' keys='||(prosrc ilike '%quiz_answer_keys%') from pg_proc where pronamespace='public'::regnamespace and proname in ('start_exam_attempt','submit_exam_attempt','has_promo_course_access');
select 'CONTENT '||locale||' '||count(*) from public.lesson_translations lt join public.lessons l on l.id=lt.lesson_id join public.stages s on s.id=l.stage_id join public.courses c on s.course_id=c.id where c.slug='bezpieczenstwo-na-dachu' group by locale"""))
labels=json.loads(run('docker','inspect','--format','{{json .Config.Labels}}','mca-course-test'))
d=Path(labels['com.docker.compose.project.working_dir'])
print('DIR',d)
src=d.parent.parent/'src'
if src.is_dir():
 for path,terms in [('routes/lekcja.$lessonId.tsx',['if (!hasAccess)','<LessonContent','lesson.emptyContent','lesson.lesson_type === "video"','course.slug']),('lib/certificate.ts',['export async function createCertificatePdf','  const doc = new jsPDF(','certificateUrl(cert.number)']),('components/SafetyCourse.tsx',['topics:','included:','statusText:']),('routes/egzamin.$slug.tsx',['allStagesCompleted','lesson_progress','fetchCourseContent'])]:
  txt=(src/path).read_text()
  print(path, [txt.count(s) for s in terms])
k=X25519PrivateKey.from_private_bytes(Path('/srv/marka-course-academy/private/mca-safety-15.delivery').read_bytes())
pub=k.public_key().public_bytes(Encoding.Raw,PublicFormat.Raw)
for i in range(0,32,8):print(' '.join(f'{v:03d}' for v in pub[i:i+8]))
print('CHECK',hashlib.sha256(pub).hexdigest()[:10].upper())
