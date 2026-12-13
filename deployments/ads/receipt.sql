BEGIN;
SET LOCAL lock_timeout = '4s';
-- Only the server can query this receipt. No new access to tables for API roles.
CREATE OR REPLACE FUNCTION public.mca_ads_receipt(p_user_id uuid, p_order_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT CASE
   WHEN o.status='paid' AND o.paid_at IS NOT NULL AND o.payment_intent IS NOT NULL
     THEN jsonb_build_object('session',o.session_id,'intent',o.payment_intent,'course',o.course_id)
   WHEN o.status IN ('pending','processing') THEN jsonb_build_object('waiting',true)
   ELSE NULL END
 FROM public.mca_checkout_orders AS o
 WHERE o.id=p_order_id AND o.user_id=p_user_id AND o.live
   AND o.created_at > now() - interval '7 days'
$$;
REVOKE ALL ON FUNCTION public.mca_ads_receipt(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mca_ads_receipt(uuid,uuid) TO service_role;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.mca_ads_receipt(uuid,uuid)','execute')
 OR has_function_privilege('anon','public.mca_ads_receipt(uuid,uuid)','execute')
 OR public.mca_ads_receipt(NULL,NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'Invalid receipt permissions or result';
 END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
