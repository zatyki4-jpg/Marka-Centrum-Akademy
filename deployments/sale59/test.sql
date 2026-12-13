DO $qa$
DECLARE
 u uuid:=gen_random_uuid(); c uuid:='@course@'; a uuid; b uuid; sid text:='cs_test_'||replace(u::text,'-',''); pi text:='pi_'||replace(u::text,'-','');
BEGIN
 IF EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal AND t.tgrelid IN ('auth.users'::regclass,'public.profiles'::regclass,'public.enrollments'::regclass,'public.mca_checkout_orders'::regclass) AND p.prosrc ~* 'http|webhook|send_mail|pg_notify|dblink') THEN RAISE EXCEPTION 'External hooks'; END IF;
 IF has_function_privilege('authenticated','public.mca_safety_pending(uuid,boolean)','EXECUTE') OR has_function_privilege('anon','public.mca_safety_pending(uuid,boolean)','EXECUTE') OR NOT has_function_privilege('service_role','public.mca_safety_pending(uuid,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Review RPC access'; END IF;
 INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data,created_at,updated_at,aud,role)
 VALUES(u,u::text||'@example.invalid','{"full_name":"MCA test"}','{}',now(),now(),'authenticated','authenticated');
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE service_role;
 a:=(public.mca_prepare_checkout(u,c,false)->>'order_id')::uuid;
 IF a IS NULL OR (public.mca_prepare_checkout(u,c,false)->>'order_id')::uuid IS DISTINCT FROM a THEN RAISE EXCEPTION 'Duplicate checkout';END IF;
 PERFORM public.mca_bind_checkout(a,sid);
 PERFORM public.mca_expire_checkout(a,sid);
 b:=(public.mca_prepare_checkout(u,c,false)->>'order_id')::uuid;
 IF a=b OR b IS NULL THEN RAISE EXCEPTION 'Expiration retry';END IF;
 sid:=sid||'b';
 PERFORM public.mca_bind_checkout(b,sid);
 IF public.mca_safety_pending(u,false)->>'session_id' IS DISTINCT FROM sid OR public.mca_safety_pending(u,true) IS NOT NULL THEN RAISE EXCEPTION 'Wrong pending session';END IF;
 BEGIN
  PERFORM public.mca_apply_checkout_event(b,u,c,sid,false,'paid',pi,12000,'eur',now());
  RAISE EXCEPTION 'Wrong total accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'payment_mismatch' THEN RAISE;END IF;
 END;
 PERFORM public.mca_apply_checkout_event(b,u,c,sid,false,'processing',NULL,NULL,NULL,NULL);
 SET LOCAL ROLE authenticated;
 IF EXISTS(SELECT 1 FROM public.mca_safety_lesson_v15) THEN RAISE EXCEPTION 'Unpaid access'; END IF;
 SET LOCAL ROLE service_role;
 PERFORM public.mca_apply_checkout_event(b,u,c,sid,false,'paid',pi,5900,'eur',now());
 PERFORM public.mca_apply_checkout_event(b,u,c,sid,false,'paid',pi,5900,'eur',now());
 IF public.mca_prepare_checkout(u,c,false)->>'status' IS DISTINCT FROM 'already_enrolled' OR public.mca_safety_pending(u,false) IS NOT NULL THEN RAISE EXCEPTION 'Paid checkout';END IF;
 SET LOCAL ROLE authenticated;
 IF (SELECT count(*) FROM public.enrollments WHERE user_id=u AND course_id=c AND status='active' AND expiry_date IS NULL)<>1 OR (SELECT count(*) FROM public.mca_safety_lesson_v15)<>40 THEN RAISE EXCEPTION 'Lifetime access';END IF;
 RESET ROLE;
END $qa$;
