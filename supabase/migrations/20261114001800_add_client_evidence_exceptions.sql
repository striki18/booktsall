-- Keep explicit client explanations in the immutable question reply history.
BEGIN;

ALTER TABLE public.transaction_question_messages
  ADD COLUMN include_in_evidence_exceptions boolean NOT NULL DEFAULT false,
  ADD COLUMN expected_evidence_date date,
  ADD CONSTRAINT transaction_question_messages_evidence_exception_check CHECK (
    (NOT include_in_evidence_exceptions AND expected_evidence_date IS NULL)
    OR (include_in_evidence_exceptions AND author_role = 'client'
        AND (expected_evidence_date IS NULL OR expected_evidence_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'))
  );

CREATE FUNCTION public.answer_transaction_question_with_exception(
  p_realm_id text, p_question_id uuid, p_body text, p_expected_date date
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE message_id uuid; event_time timestamptz := now();
BEGIN
  PERFORM 1 FROM public.transaction_questions
    WHERE realm_id = p_realm_id AND id = p_question_id
      AND audience = 'client' AND status <> 'resolved' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open client question not found'; END IF;

  INSERT INTO public.transaction_question_messages (
    realm_id, question_id, author_role, body, created_at, include_in_evidence_exceptions, expected_evidence_date
  ) VALUES (p_realm_id, p_question_id, 'client', p_body, event_time, true, p_expected_date)
  RETURNING id INTO message_id;

  UPDATE public.transaction_questions SET status = 'answered', answered_at = event_time
    WHERE realm_id = p_realm_id AND id = p_question_id;
  INSERT INTO public.transaction_question_events (realm_id, question_id, event_type, actor_role, created_at)
    VALUES (p_realm_id, p_question_id, 'answered', 'client', event_time);
  RETURN message_id;
END;
$$;

REVOKE ALL ON FUNCTION public.answer_transaction_question_with_exception(text, uuid, text, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_transaction_question_with_exception(text, uuid, text, date)
  TO service_role;

CREATE FUNCTION public.get_client_evidence_exceptions(p_realm_id text, p_transaction_ids text[])
RETURNS TABLE (transaction_type text, transaction_id text, explanation text, expected_date date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT DISTINCT ON (q.qbo_txn_type, q.qbo_txn_id)
    q.qbo_txn_type, q.qbo_txn_id, m.body, m.expected_evidence_date
  FROM public.transaction_questions q
  JOIN public.transaction_question_messages m
    ON m.realm_id = q.realm_id AND m.question_id = q.id
  WHERE q.realm_id = p_realm_id AND q.qbo_txn_id = ANY(p_transaction_ids)
    AND q.audience = 'client' AND q.qbo_txn_type IS NOT NULL AND m.include_in_evidence_exceptions
  ORDER BY q.qbo_txn_type, q.qbo_txn_id, m.created_at DESC, m.id DESC;
$$;
REVOKE ALL ON FUNCTION public.get_client_evidence_exceptions(text, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_client_evidence_exceptions(text, text[]) TO service_role;

COMMIT;
