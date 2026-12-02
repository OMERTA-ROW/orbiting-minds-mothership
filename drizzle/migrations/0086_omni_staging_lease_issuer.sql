-- C9: the only lease issuer for staging jobs. Callable by service_role alone; the only app
-- caller is src/lib/omni-staging-dispatch.server.ts. Callers name a job, session and worker
-- (issue) or a job and lease (renew); expiry, sequence and lease ID are computed here.
-- Both refuse unless the single Emergency Stop row exists and is released and the job's
-- owner approval exists, is unrevoked and unexpired. One lease per job, ever (no re-issue).
-- Direct service_role writes to the lease table are revoked: these functions and C2's
-- SECURITY DEFINER revoke function are the only write paths.

CREATE FUNCTION public.omni_staging_lease_stop_released()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _count pg_catalog.int8;
  _engaged pg_catalog.bool;
BEGIN
  SELECT pg_catalog.count(*), pg_catalog.bool_or(c.emergency_stop)
    INTO _count, _engaged FROM public.omni_terminal_controls AS c;
  IF _count IS DISTINCT FROM 1 OR _engaged IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Staging lease refused: Emergency Stop engaged or unreadable';
  END IF;
END;
$$;

CREATE FUNCTION public.omni_staging_issue_lease(_job uuid, _session uuid, _worker text, _nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _approval_expires timestamptz;
  _expires timestamptz;
  _lease text;
BEGIN
  IF _job IS NULL OR _session IS NULL OR _worker IS NULL
     OR _worker !~ '^[A-Za-z0-9_.:-]{1,128}$' OR _nonce IS NULL OR _nonce !~ '^[a-f0-9]{32}$'
  THEN RAISE EXCEPTION 'Staging lease refused: invalid request'; END IF;
  -- Lock the Stop row so a concurrent engage waits for (or blocks) this issue.
  PERFORM 1 FROM public.omni_terminal_controls FOR SHARE;
  PERFORM public.omni_staging_lease_stop_released();
  SELECT a.expires_at INTO _approval_expires FROM public.omni_staging_job_approvals AS a
    WHERE a.job_id = _job AND a.revoked_at IS NULL
      AND a.expires_at > pg_catalog.clock_timestamp()
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staging lease refused: no current owner approval'; END IF;
  IF EXISTS (SELECT 1 FROM public.omni_staging_job_leases AS l WHERE l.job_id = _job) THEN
    RAISE EXCEPTION 'Staging lease refused: this job already had a lease';
  END IF;
  -- The signed Jackboy request nonce is consumed in the same transaction (shared link store).
  INSERT INTO public.jackboy_dispatch_nonces(nonce) VALUES (_nonce) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staging lease refused: replayed nonce'; END IF;
  _expires := LEAST(pg_catalog.clock_timestamp() + INTERVAL '2 seconds', _approval_expires);
  _lease := 'lease-' || pg_catalog.gen_random_uuid()::text;
  INSERT INTO public.omni_staging_job_leases
    (job_id, session_id, worker_id, lease_id, sequence, active, expires_at)
    VALUES (_job, _session, _worker, _lease, 1, true, _expires);
  RETURN pg_catalog.jsonb_build_object(
    'jobId', _job, 'sessionId', _session, 'workerId', _worker, 'leaseId', _lease,
    'sequence', 1,
    'expiresAt', pg_catalog.floor(EXTRACT(EPOCH FROM _expires) * 1000)::bigint
  );
END;
$$;

CREATE FUNCTION public.omni_staging_renew_lease(_job uuid, _lease text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _approval_expires timestamptz;
  _expires timestamptz;
  _sequence bigint;
BEGIN
  IF _job IS NULL OR _lease IS NULL THEN
    RAISE EXCEPTION 'Staging lease refused: invalid request';
  END IF;
  PERFORM 1 FROM public.omni_terminal_controls FOR SHARE;
  PERFORM public.omni_staging_lease_stop_released();
  SELECT a.expires_at INTO _approval_expires FROM public.omni_staging_job_approvals AS a
    WHERE a.job_id = _job AND a.revoked_at IS NULL
      AND a.expires_at > pg_catalog.clock_timestamp()
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staging lease refused: no current owner approval'; END IF;
  _expires := LEAST(pg_catalog.clock_timestamp() + INTERVAL '2 seconds', _approval_expires);
  UPDATE public.omni_staging_job_leases AS l
    SET sequence = l.sequence + 1, expires_at = _expires
    WHERE l.job_id = _job AND l.lease_id = _lease AND l.active AND l.revoked_at IS NULL
      AND l.expires_at > pg_catalog.clock_timestamp()
    RETURNING l.sequence INTO _sequence;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staging lease refused: lease lapsed, revoked or unknown'; END IF;
  RETURN pg_catalog.jsonb_build_object(
    'jobId', _job, 'leaseId', _lease, 'sequence', _sequence,
    'expiresAt', pg_catalog.floor(EXTRACT(EPOCH FROM _expires) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.omni_staging_lease_stop_released(),
  public.omni_staging_issue_lease(uuid,uuid,text,text),
  public.omni_staging_renew_lease(uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.omni_staging_issue_lease(uuid,uuid,text,text),
  public.omni_staging_renew_lease(uuid,text) TO service_role;

-- Only the issuer above and C2's SECURITY DEFINER revoke function may write leases.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.omni_staging_job_leases FROM service_role;
