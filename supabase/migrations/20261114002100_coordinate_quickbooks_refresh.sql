-- Additive coordination for Intuit token rotation across application replicas.
ALTER TABLE public.quickbooks_tokens
  ADD COLUMN refresh_lease_id uuid,
  ADD COLUMN refresh_lease_until timestamptz,
  ADD COLUMN refresh_retry_after timestamptz,
  ADD COLUMN refresh_reconnect_required boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT quickbooks_refresh_lease_pair CHECK (
    (refresh_lease_id IS NULL) = (refresh_lease_until IS NULL)
  );

CREATE FUNCTION public.reset_quickbooks_refresh_state()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.refresh_lease_id := NULL;
  NEW.refresh_lease_until := NULL;
  NEW.refresh_retry_after := NULL;
  NEW.refresh_reconnect_required := false;
  RETURN NEW;
END;
$$;

CREATE TRIGGER quickbooks_reset_refresh_state
BEFORE UPDATE OF access_token, refresh_token, expires_at ON public.quickbooks_tokens
FOR EACH ROW EXECUTE FUNCTION public.reset_quickbooks_refresh_state();

CREATE FUNCTION public.claim_quickbooks_refresh(p_realm text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_token public.quickbooks_tokens%ROWTYPE;
  lease uuid;
  checked_at timestamptz;
BEGIN
  SELECT * INTO current_token FROM public.quickbooks_tokens WHERE realm_id = p_realm FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'missing'); END IF;
  checked_at := clock_timestamp();
  IF current_token.expires_at >= checked_at + interval '60 seconds' THEN
    RETURN jsonb_build_object('status', 'fresh');
  END IF;
  IF current_token.refresh_reconnect_required THEN
    RETURN jsonb_build_object('status', 'reconnect');
  END IF;
  IF current_token.refresh_lease_id IS NOT NULL THEN
    IF current_token.refresh_lease_until > checked_at THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    -- After a crash there is no proof that Intuit did not rotate the token.
    UPDATE public.quickbooks_tokens
      SET refresh_reconnect_required = true, refresh_lease_id = NULL, refresh_lease_until = NULL
      WHERE realm_id = p_realm;
    RETURN jsonb_build_object('status', 'reconnect');
  END IF;
  IF current_token.refresh_retry_after > checked_at THEN
    RETURN jsonb_build_object('status', 'backoff');
  END IF;
  lease := gen_random_uuid();
  UPDATE public.quickbooks_tokens
    SET refresh_lease_id = lease, refresh_lease_until = checked_at + interval '90 seconds'
    WHERE realm_id = p_realm;
  RETURN jsonb_build_object('status', 'claimed', 'lease', lease, 'refreshToken', current_token.refresh_token);
END;
$$;

CREATE FUNCTION public.finish_quickbooks_refresh(
  p_realm text, p_lease uuid, p_outcome text,
  p_access_token text DEFAULT NULL, p_refresh_token text DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_outcome = 'saved' THEN
    IF p_access_token IS NULL OR p_access_token = '' OR p_refresh_token IS NULL OR p_refresh_token = ''
       OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp() THEN
      RETURN false;
    END IF;
    UPDATE public.quickbooks_tokens
      SET access_token = p_access_token, refresh_token = p_refresh_token, expires_at = p_expires_at
      WHERE realm_id = p_realm AND refresh_lease_id = p_lease AND refresh_lease_until > clock_timestamp();
  ELSIF p_outcome IN ('rate_limited', 'uncertain') THEN
    UPDATE public.quickbooks_tokens
      SET refresh_lease_id = NULL, refresh_lease_until = NULL,
          refresh_retry_after = CASE WHEN p_outcome = 'rate_limited' THEN clock_timestamp() + interval '60 seconds' END,
          refresh_reconnect_required = p_outcome = 'uncertain'
      WHERE realm_id = p_realm AND refresh_lease_id = p_lease;
  ELSE
    RETURN false;
  END IF;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_quickbooks_refresh_state() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_quickbooks_refresh(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_quickbooks_refresh(text, uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_quickbooks_refresh(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_quickbooks_refresh(text, uuid, text, text, text, timestamptz) TO service_role;
