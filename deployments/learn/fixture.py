"""Simulate one course in a transaction. No customer accounts or credentials are read."""
from pathlib import Path
import sys,subprocess,json
here=Path(__file__).resolve().parent
def probe(ddl=''):
 src=(here.parent.parent/'v').read_text()
 def add(marker,after):
  nonlocal src
  if src.count(marker)!=1:raise ValueError('Test version changed')
  src=src.replace(marker,marker+after,1)
 add('check("""\n',ddl+'\n')
 add('RESET ROLE;\nDO $guard$',"")
 add("SELECT 'UNENROLLED '||count(*) FROM public.mca_safety_lesson_v15;", """
DO $deny$ BEGIN
 BEGIN PERFORM public.mca_safety_review(5,'test'); RAISE EXCEPTION 'Ungated review'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.mca_safety_report(0); RAISE EXCEPTION 'Ungated report'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $deny$;
""")
 add("SELECT 'ENROLLED '||count(*) FROM public.mca_safety_lesson_v15;", """
DO $place$ DECLARE lid uuid; BEGIN
 SELECT lesson_id INTO STRICT lid FROM public.mca_safety_lesson_v15 WHERE locale='pl' LIMIT 1;
 PERFORM public.mca_save_place(lid,1); PERFORM public.mca_save_place(lid,2);
 IF NOT EXISTS(SELECT 1 FROM public.mca_safety_mark WHERE user_id=auth.uid() AND lesson_id=lid AND page_no=2) THEN RAISE EXCEPTION 'Bookmark not saved'; END IF;
 BEGIN PERFORM public.mca_safety_review(3,''); RAISE EXCEPTION 'Survey before exam'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $place$;
select 'BOOKMARK OK AND GATES OK';
""")
 add("select 'PASS AT 16 OF 20 AND CERTIFICATE OK';", """
DO $survey$ BEGIN
 PERFORM public.mca_safety_review(4,'test');
 PERFORM public.mca_safety_review(5,'update');
 IF public.mca_safety_review()->>'rating' IS DISTINCT FROM '5' THEN RAISE EXCEPTION 'Review persistence';END IF;
 BEGIN PERFORM public.mca_safety_review(6,''); RAISE EXCEPTION 'Survey validation'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $survey$;
select 'REVIEW OK';
RESET ROLE;
SELECT number as fixture_number FROM public.certificates WHERE user_id='@uid@' \\gset
SET LOCAL ROLE anon;
SELECT 'PUBLIC VERIFY '||count(*) FROM public.verify_certificate_localized(:'fixture_number','pl') WHERE is_valid;
RESET ROLE;
UPDATE public.certificates SET is_valid=false WHERE user_id='@uid@';
SET LOCAL ROLE anon;
SELECT 'REVOKED VALID '||count(*) FROM public.verify_certificate_localized(:'fixture_number','pl') WHERE is_valid;
RESET ROLE;
SET LOCAL request.jwt.claim.sub='00000000-0000-4000-8000-000000000000';
SET LOCAL ROLE authenticated;
SELECT 'OTHER BOOKMARKS '||count(*) FROM public.mca_safety_mark;
""")
 src=src.replace('\\gset','\\\\gset')
 exec(compile(src,'qa','exec'),{})
if __name__=='__main__':
 root=Path('/srv/marka-course-academy/private/safety15-a7d3fece8de9')
 sys.path.insert(0,str(root))
 import ops
 app='mca-course-test'
 src=ops.inspect_current(app)[0]/'src'
 for f,terms in [('routes/_authenticated/panel.certyfikaty.tsx',['{cert.number}','cert.is_valid','</CardContent>']),('routes/egzamin.$slug.tsx',['{!session && !result && (','result.passed','course.slug']),('routes/_authenticated/panel.kurs.$slug.tsx',['{enrollment && (','examPassed','lessons, enrollment']),('routes/certificate.$number.tsx',['verify_certificate_localized']),('lib/safetyPdf.js',['const Q=qrMatrix','line(57,515'])]:
  print(f,[ (src/f).read_text().count(t) for t in terms],flush=True)
 cfg=json.loads(ops.run('docker','inspect',app,capture=True))[0]['Config']['Env']
 print('SAFETY SPECIFIC PRICE CONFIG',any(('SAFETY' in x.split('=')[0] or 'BHP' in x.split('=')[0]) and 'PRICE' in x.split('=')[0] and x.partition('=')[2] for x in cfg),flush=True)
 probe((here/'learning.sql').read_text())
