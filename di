from pathlib import Path
import gzip,sys,json,hashlib,re
base=Path('/srv/marka-course-academy/private/safety15-a7d3fece8de9')
sys.path.insert(0,str(base))
import ops
from deploy import sql,APP,state
root=ops.inspect_current(APP)[0]/'src'
print('BASE',root.parent.name)
rows=json.load(gzip.open(base/'lessons.json.gz','rt'))
print('ARCHIVE',len(rows))
for n in ['components/SafetyCourse.tsx','components/SafetyLesson.tsx','lib/safetyPdf.js']:
 s=(root/n).read_text()
 print(n,len(s),[s.count(x) for x in ['PL / NL / FR / EN','BookmarkedFrame','readPlace','const data={','de: {','data-mca-sale','Verify certificate',"['pl','nl','fr','en']",'mca_safety_lesson_v15']])
 if 'Lesson' in n:
  for l in s.splitlines():
   if 'locale=' in l or 'unavailable' in l or 'preview' in l:print(l.strip()[:132])
d=json.loads(sql("""SELECT json_agg(json_build_array(s.position,l.position,t.body,b.title,b.content,st.title,st.description) ORDER BY s.position,l.position) FROM public.stages s JOIN public.courses c ON c.id=s.course_id JOIN public.lessons l ON l.stage_id=s.id LEFT JOIN public.mca_safety_lesson_v15 t ON t.lesson_id=l.id AND t.locale='en' LEFT JOIN public.lesson_translations b ON b.lesson_id=l.id AND b.locale='en' LEFT JOIN public.stage_translations st ON st.stage_id=s.id AND st.locale='en' WHERE c.slug='bezpieczenstwo-na-dachu'"""))
for i,j,b,title,content,st,desc in d:
 print(i,j,title,'text',len(content or ''),'desc',len(desc or ''),'html',len(b or ''),'archive',next((n for n,lang,doc in rows if lang=='en' and doc==b),'-'))
 if i==1:print(str(content)[:520],str(desc)[:120])
 if i==9 and b:
  print('BLOCKS',re.findall(r'<(?:h[1-4]|title)[^>]*>([^<]{1,60})',b)[:5], 'JS',re.findall(r'(?:const |let |var |\n)(\w{1,20})\s*=',b)[:16])
  print('END',b[-225:])
print(sql("""SELECT concat(table_name,' ',string_agg(column_name,',')) FROM information_schema.columns WHERE table_schema='public' AND table_name IN('lesson_translations','stage_translations','quiz_question_translations','quiz_option_translations') AND is_nullable='NO' AND column_default IS NULL GROUP BY table_name;
 SELECT concat(conrelid::regclass,' ',pg_get_constraintdef(oid)) FROM pg_constraint WHERE contype='c' AND conrelid IN('public.lesson_translations'::regclass,'public.stage_translations'::regclass,'public.quiz_question_translations'::regclass,'public.quiz_option_translations'::regclass) AND pg_get_constraintdef(oid) LIKE '%locale%';
 SELECT concat('LOCALE ',locale,' stages ',count(*)) FROM public.stage_translations t JOIN public.stages s ON s.id=t.stage_id JOIN public.courses c ON c.id=s.course_id WHERE c.slug='bezpieczenstwo-na-dachu' GROUP BY locale;"""))
