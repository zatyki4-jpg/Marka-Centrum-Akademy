SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SELECT pg_advisory_xact_lock(hashtext('mca.safety.learning16'));

CREATE TABLE public.mca_safety_mark (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
 lesson_id uuid NOT NULL REFERENCES public.lessons(id) ON DELETE CASCADE,
 page_no integer NOT NULL CHECK(page_no BETWEEN 0 AND 24),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mca_safety_mark_lesson ON public.mca_safety_mark(lesson_id);
ALTER TABLE public.mca_safety_mark ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mca_safety_mark FROM public,anon,authenticated;
GRANT SELECT,INSERT(lesson_id,page_no),UPDATE(lesson_id,page_no) ON public.mca_safety_mark TO authenticated;
CREATE POLICY mark_self ON public.mca_safety_mark FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY mark_new ON public.mca_safety_mark FOR INSERT TO authenticated WITH CHECK(user_id=auth.uid() AND EXISTS(SELECT 1 FROM public.mca_safety_lesson_v15 l WHERE l.lesson_id=mca_safety_mark.lesson_id AND l.locale='pl'));
CREATE POLICY mark_change ON public.mca_safety_mark FOR UPDATE TO authenticated USING(user_id=auth.uid()) WITH CHECK(user_id=auth.uid() AND EXISTS(SELECT 1 FROM public.mca_safety_lesson_v15 l WHERE l.lesson_id=mca_safety_mark.lesson_id AND l.locale='pl'));
CREATE FUNCTION public.mca_mark_time() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.mca_mark_time() FROM public,anon,authenticated;
CREATE TRIGGER mark_changed BEFORE UPDATE ON public.mca_safety_mark FOR EACH ROW EXECUTE FUNCTION public.mca_mark_time();
CREATE FUNCTION public.mca_save_place(_lesson uuid,_page integer) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 INSERT INTO public.mca_safety_mark(lesson_id,page_no) VALUES (_lesson,_page)
 ON CONFLICT(user_id) DO UPDATE SET lesson_id=excluded.lesson_id,page_no=excluded.page_no;
$$;
REVOKE ALL ON FUNCTION public.mca_save_place(uuid,integer) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mca_save_place(uuid,integer) TO authenticated;

CREATE TABLE public.mca_safety_feedback (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5),
 note text NOT NULL DEFAULT '' CHECK(char_length(note)<=600),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mca_safety_feedback_recent ON public.mca_safety_feedback(updated_at DESC,user_id);
ALTER TABLE public.mca_safety_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mca_safety_feedback FROM public,anon,authenticated;
CREATE FUNCTION public.mca_safety_review(_rating integer DEFAULT NULL,_note text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=auth.uid(); answer jsonb;
BEGIN
 IF who IS NULL OR NOT EXISTS(SELECT 1 FROM public.certificates ce JOIN public.courses c ON ce.course_id=c.id WHERE ce.user_id=who AND ce.is_valid AND c.slug='bezpieczenstwo-na-dachu') THEN RAISE EXCEPTION 'course_incomplete' USING ERRCODE='42501'; END IF;
 IF _rating IS NOT NULL THEN
  IF _rating NOT BETWEEN 1 AND 5 OR length(coalesce(_note,''))>600 THEN RAISE EXCEPTION 'invalid_feedback' USING ERRCODE='22023'; END IF;
  INSERT INTO public.mca_safety_feedback(user_id,rating,note) VALUES(who,_rating,btrim(coalesce(_note,'')))
  ON CONFLICT(user_id) DO UPDATE SET rating=excluded.rating,note=excluded.note,updated_at=now();
 END IF;
 SELECT jsonb_build_object('rating',rating,'note',note) INTO answer FROM public.mca_safety_feedback WHERE user_id=who;
 RETURN coalesce(answer,'{}'::jsonb);
END $$;
CREATE FUNCTION public.mca_safety_report(_page integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(),'admin'),false) THEN RAISE EXCEPTION 'admin_only' USING ERRCODE='42501';END IF;
 IF _page IS NULL OR _page NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'invalid_page';END IF;
 RETURN (SELECT jsonb_build_object('count',count(*),'avg',round(avg(rating),1),'rows',coalesce(
 (SELECT jsonb_agg(jsonb_build_object('rating',r.rating,'note',r.note,'date',r.updated_at) ORDER BY r.updated_at DESC,r.user_id)
 FROM (SELECT * FROM public.mca_safety_feedback ORDER BY updated_at DESC,user_id LIMIT 10 OFFSET 10*_page) r),'[]'::jsonb)) FROM public.mca_safety_feedback);
END $$;
REVOKE ALL ON FUNCTION public.mca_safety_review(integer,text),public.mca_safety_report(integer) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mca_safety_review(integer,text),public.mca_safety_report(integer) TO authenticated;
NOTIFY pgrst,'reload schema';
