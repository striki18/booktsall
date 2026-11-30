CREATE TABLE public.public_inbox_upload_limits (
  realm_id text PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count BETWEEN 1 AND 12)
);

ALTER TABLE public.public_inbox_upload_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_inbox_upload_limits FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_public_inbox_upload(p_realm_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  checked_at timestamptz := statement_timestamp();
BEGIN
  IF p_realm_id IS NULL OR length(p_realm_id) NOT BETWEEN 1 AND 128 THEN
    RETURN false;
  END IF;

  INSERT INTO public.public_inbox_upload_limits AS limits (realm_id, window_started_at, request_count)
  VALUES (p_realm_id, checked_at, 1)
  ON CONFLICT (realm_id) DO UPDATE
  SET window_started_at = CASE WHEN limits.window_started_at <= checked_at - interval '10 minutes' THEN checked_at ELSE limits.window_started_at END,
      request_count = CASE WHEN limits.window_started_at <= checked_at - interval '10 minutes' THEN 1 ELSE limits.request_count + 1 END
  WHERE limits.window_started_at <= checked_at - interval '10 minutes' OR limits.request_count < 12;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_public_inbox_upload(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_public_inbox_upload(text) TO service_role;
