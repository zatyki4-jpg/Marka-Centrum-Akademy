"""MCA 1.5 post-deploy check. Single rollback-only transaction, synthetic UUID, no real users or outbound integrations."""
import subprocess,sys,uuid,re
from pathlib import Path
uid=str(uuid.uuid4())
def check(s):
 p=subprocess.run(['docker','exec','-i','mca-sb-db','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input="BEGIN; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s';"+s.replace('@uid@',uid)+"\nROLLBACK;",capture_output=True,text=True)
 print(p.stdout.strip())
 if p.returncode:
  for line in p.stderr.splitlines():
   if 'ERROR:' in line:print(line.split('DETAIL:')[0][:130]);break
  sys.exit(1)
check("""
select 'EXAM '||question_count||' '||pass_threshold||'% '||duration_minutes||'min x'||max_attempts from public.final_exams join public.courses c on c.id=course_id where c.slug='bezpieczenstwo-na-dachu';
select 'DOC '||locale||' '||count(*) from public.mca_safety_lesson_v15 where body like '<!doctype html>%' group by locale;
select 'ANON READ '||has_table_privilege('anon','public.mca_safety_lesson_v15','SELECT');
SET LOCAL request.jwt.claim.sub='@uid@';
SET LOCAL ROLE authenticated;
SELECT 'UNENROLLED '||count(*) FROM public.mca_safety_lesson_v15;
RESET ROLE;
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_trigger t join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and t.tgrelid in ('auth.users'::regclass,'public.profiles'::regclass,'public.enrollments'::regclass,'public.lesson_progress'::regclass,'public.final_exam_attempts'::regclass,'public.certificates'::regclass) and p.prosrc ~* 'http|webhook|send_mail|pg_notify|dblink') THEN RAISE EXCEPTION 'External hooks, skip fixture'; END IF;
END $guard$;
insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,created_at,updated_at,aud,role)
values ('@uid@','@uid@@example.invalid','{"full_name":"MCA test"}','{}',now(),now(),'authenticated','authenticated');
insert into public.enrollments(user_id,course_id,status,activation_date,expiry_date)
select '@uid@',id,'active',now()-interval '1 minute',now()+interval '1 hour' from public.courses where slug='bezpieczenstwo-na-dachu';
SET LOCAL ROLE authenticated;
SELECT 'ENROLLED '||count(*) FROM public.mca_safety_lesson_v15;
DO $gate$ DECLARE eid uuid; BEGIN
 select f.id into strict eid from public.final_exams f join public.courses c on c.id=f.course_id where c.slug='bezpieczenstwo-na-dachu';
 BEGIN
  PERFORM public.start_exam_attempt(eid);
  RAISE EXCEPTION 'Premature access';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'no_access' THEN RAISE;END IF;
 END;
END $gate$;
select 'GATE OK';
insert into public.lesson_progress(user_id,lesson_id) select '@uid@',l.id from public.lessons l join public.stages s on l.stage_id=s.id join public.courses c on c.id=s.course_id where c.slug='bezpieczenstwo-na-dachu' order by s.position,l.position;
SELECT 'COMPLETED '||count(*) FROM public.lesson_progress where user_id='@uid@';
DO $exam$ DECLARE eid uuid; packet jsonb; result jsonb; BEGIN
 select f.id into strict eid from public.final_exams f join public.courses c on c.id=f.course_id where c.slug='bezpieczenstwo-na-dachu';
 packet:=public.start_exam_attempt(eid);
 IF jsonb_array_length(packet->'questions') IS DISTINCT FROM 20 THEN RAISE EXCEPTION 'Question count'; END IF;
 result:=public.submit_exam_attempt((packet->>'attempt_id')::uuid,'{}'::jsonb);
 IF result->>'passed' IS DISTINCT FROM 'false' OR result->>'certificate_number' IS NOT NULL THEN RAISE EXCEPTION 'Failure path';END IF;
 packet:=public.start_exam_attempt(eid);
END $exam$;
select '20 QUESTIONS FAIL AND RETRY OK';
RESET ROLE;
DO $finish$ DECLARE trial public.final_exam_attempts; fixture jsonb; result jsonb; BEGIN
 SELECT * INTO STRICT trial FROM public.final_exam_attempts WHERE user_id='@uid@' and submitted_at is null;
 SELECT jsonb_object_agg(question_id,option_id) INTO fixture FROM (SELECT question_id,option_id FROM public.quiz_answer_keys WHERE question_id=ANY(trial.question_ids) LIMIT 16) t;
 SET LOCAL ROLE authenticated;
 result:=public.submit_exam_attempt(trial.id,fixture);
 IF result->>'passed' IS DISTINCT FROM 'true' OR result->>'score' IS DISTINCT FROM '80' OR result->>'certificate_number' IS NULL OR NOT EXISTS (SELECT 1 FROM public.certificates WHERE user_id='@uid@' AND score=80 AND is_valid) THEN RAISE EXCEPTION 'Certificate check';END IF;
END $finish$;
select 'PASS AT 16 OF 20 AND CERTIFICATE OK';
""")
check("""select 'AFTER ROLLBACK '||((select count(*) from auth.users where id='@uid@')+(select count(*) from public.final_exam_attempts where user_id='@uid@')+(select count(*) from public.certificates where user_id='@uid@'));""")
