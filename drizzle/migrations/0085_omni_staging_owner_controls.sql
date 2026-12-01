CREATE TABLE public.omni_staging_job_approvals (
  job_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  repo text NOT NULL CHECK (repo ~ '^[a-z0-9][a-z0-9_.-]*/[a-z0-9][a-z0-9_.-]*$'),
  command_digest text NOT NULL CHECK (command_digest ~ '^[0-9a-f]{64}$'),
  max_job_usd numeric NOT NULL CHECK (
    max_job_usd > 0 AND max_job_usd <= 1 AND max_job_usd = pg_catalog.round(max_job_usd, 2)
  ),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  decided_by uuid NOT NULL CHECK (decided_by = owner_id),
  passkey_check_id uuid NOT NULL UNIQUE REFERENCES public.omni_passkey_checks(id),
  CHECK (expires_at > created_at)
);

CREATE TABLE public.omni_staging_job_leases (
  job_id uuid PRIMARY KEY REFERENCES public.omni_staging_job_approvals(job_id),
  session_id uuid NOT NULL,
  worker_id text NOT NULL CHECK (worker_id ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  lease_id text NOT NULL UNIQUE CHECK (lease_id ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  sequence bigint NOT NULL CHECK (sequence BETWEEN 0 AND 9007199254740991),
  active boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (NOT active OR revoked_at IS NULL)
);

CREATE TABLE public.omni_staging_repo_allowlist (
  repo text PRIMARY KEY CHECK (repo ~ '^[a-z0-9][a-z0-9_.-]*/[a-z0-9][a-z0-9_.-]*$'),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_by uuid NOT NULL
);

ALTER TABLE public.omni_staging_job_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.omni_staging_job_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.omni_staging_repo_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.omni_staging_job_approvals, public.omni_staging_job_leases,
  public.omni_staging_repo_allowlist FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.omni_staging_job_approvals, public.omni_staging_job_leases,
  public.omni_staging_repo_allowlist TO authenticated, service_role;
GRANT INSERT, UPDATE ON public.omni_staging_job_leases TO service_role;

CREATE POLICY "Owner reads staging approvals" ON public.omni_staging_job_approvals
  FOR SELECT TO authenticated USING (public.is_razul_owner() AND owner_id = auth.uid());
CREATE POLICY "Owner reads staging leases" ON public.omni_staging_job_leases
  FOR SELECT TO authenticated USING (public.is_razul_owner() AND EXISTS (
    SELECT 1 FROM public.omni_staging_job_approvals AS a
    WHERE a.job_id = omni_staging_job_leases.job_id AND a.owner_id = auth.uid()
  ));
CREATE POLICY "Owner reads staging repos" ON public.omni_staging_repo_allowlist
  FOR SELECT TO authenticated USING (public.is_razul_owner());

CREATE FUNCTION public.omni_staging_approval_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF pg_catalog.to_jsonb(NEW) - 'revoked_at' IS DISTINCT FROM
       pg_catalog.to_jsonb(OLD) - 'revoked_at'
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
  THEN
    RAISE EXCEPTION 'Staging approval bindings and revocations are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER omni_staging_approval_immutable BEFORE UPDATE ON public.omni_staging_job_approvals
  FOR EACH ROW EXECUTE FUNCTION public.omni_staging_approval_immutable();

CREATE FUNCTION public.omni_staging_lease_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.job_id, NEW.session_id, NEW.worker_id, NEW.lease_id)
       IS DISTINCT FROM (OLD.job_id, OLD.session_id, OLD.worker_id, OLD.lease_id)
       OR NEW.sequence < OLD.sequence
       OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    THEN
      RAISE EXCEPTION 'Staging lease binding changed or sequence replayed';
    END IF;
    IF NEW.active AND (
      NOT OLD.active OR OLD.revoked_at IS NOT NULL OR OLD.expires_at <= pg_catalog.clock_timestamp()
      OR NEW.sequence <= OLD.sequence
    ) THEN
      RAISE EXCEPTION 'Staging lease expired, revoked or sequence replayed';
    END IF;
  END IF;
  IF NEW.active THEN
    IF NEW.expires_at <= pg_catalog.clock_timestamp()
       OR NEW.expires_at > pg_catalog.clock_timestamp() + INTERVAL '2 seconds'
    THEN
      RAISE EXCEPTION 'Staging lease must expire within two seconds';
    END IF;
    PERFORM 1 FROM public.omni_staging_job_approvals AS a
      WHERE a.job_id = NEW.job_id AND a.revoked_at IS NULL
        AND a.expires_at > pg_catalog.clock_timestamp() FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Staging lease needs a current approval'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER omni_staging_lease_guard BEFORE INSERT OR UPDATE ON public.omni_staging_job_leases
  FOR EACH ROW EXECUTE FUNCTION public.omni_staging_lease_guard();

CREATE FUNCTION public.omni_staging_consume_approval_check(_passkey_check_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _check uuid;
  _expires_at timestamptz;
  _confirmed_at timestamptz;
  _now timestamptz;
BEGIN
  PERFORM public.assert_razul_owner();
  UPDATE public.omni_passkey_checks SET used_at = pg_catalog.clock_timestamp()
    WHERE id = _passkey_check_id AND owner_id = auth.uid() AND kind = 'assert'
      AND purpose = 'approval' AND used_at IS NULL
    RETURNING id, expires_at, confirmed_at INTO _check, _expires_at, _confirmed_at;
  -- Evaluate freshness after acquiring the check's row lock; refusal rolls back consumption.
  _now := pg_catalog.clock_timestamp();
  IF _check IS NULL OR _expires_at <= _now OR _confirmed_at IS NULL
     OR _confirmed_at < _now - INTERVAL '5 minutes' OR _confirmed_at > _now
  THEN RAISE EXCEPTION 'Fresh single-use approval passkey required'; END IF;
  RETURN _check;
END;
$$;

CREATE FUNCTION public.omni_staging_approve_job(
  _job uuid, _repo text, _command_digest text, _max_job_usd numeric,
  _expires_at timestamptz, _passkey_check_id uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _check uuid;
BEGIN
  PERFORM public.assert_razul_owner();
  _check := public.omni_staging_consume_approval_check(_passkey_check_id);
  IF _expires_at IS NULL OR _expires_at <= pg_catalog.clock_timestamp()
     OR _expires_at > pg_catalog.clock_timestamp() + INTERVAL '15 minutes'
  THEN RAISE EXCEPTION 'Staging approval expiry must be within fifteen minutes'; END IF;
  INSERT INTO public.omni_staging_job_approvals
    (job_id, owner_id, repo, command_digest, max_job_usd, expires_at, decided_by, passkey_check_id)
    VALUES (_job, auth.uid(), _repo, _command_digest, _max_job_usd, _expires_at, auth.uid(), _check);
  RETURN _job;
END;
$$;

CREATE FUNCTION public.omni_staging_revoke_approval(_job uuid, _passkey_check_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_razul_owner();
  PERFORM public.omni_staging_consume_approval_check(_passkey_check_id);
  UPDATE public.omni_staging_job_approvals SET revoked_at = pg_catalog.now()
    WHERE job_id = _job AND owner_id = auth.uid() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Current owned staging approval not found'; END IF;
END;
$$;

CREATE FUNCTION public.omni_staging_revoke_lease(_job uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_razul_owner();
  UPDATE public.omni_staging_job_leases AS l SET active = false, revoked_at = pg_catalog.now()
    WHERE l.job_id = _job AND l.revoked_at IS NULL AND EXISTS (
      SELECT 1 FROM public.omni_staging_job_approvals AS a
      WHERE a.job_id = l.job_id AND a.owner_id = auth.uid()
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Current owned staging lease not found'; END IF;
END;
$$;

CREATE FUNCTION public.omni_staging_set_repo(
  _repo text, _enabled boolean, _passkey_check_id uuid DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_razul_owner();
  IF _enabled IS NULL THEN RAISE EXCEPTION 'Explicit repository decision required'; END IF;
  IF _enabled THEN
    PERFORM public.omni_staging_consume_approval_check(_passkey_check_id);
  END IF;
  INSERT INTO public.omni_staging_repo_allowlist(repo, enabled, created_by)
    VALUES (_repo, _enabled, auth.uid())
    ON CONFLICT (repo) DO UPDATE SET enabled = EXCLUDED.enabled;
END;
$$;

CREATE FUNCTION public.omni_staging_controls_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_razul_owner();
  RETURN pg_catalog.jsonb_build_object(
    'checkedAt', (EXTRACT(EPOCH FROM pg_catalog.now()) * 1000)::bigint,
    'approvals', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a) ORDER BY a.created_at DESC)
      FROM public.omni_staging_job_approvals AS a WHERE a.owner_id = auth.uid()
    ), '[]'::jsonb),
    'leases', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) ORDER BY l.expires_at DESC)
      FROM public.omni_staging_job_leases AS l
      JOIN public.omni_staging_job_approvals AS a ON a.job_id = l.job_id
      WHERE a.owner_id = auth.uid()
    ), '[]'::jsonb),
    'repos', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) ORDER BY r.repo)
      FROM public.omni_staging_repo_allowlist AS r
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.omni_staging_approval_immutable(),
  public.omni_staging_lease_guard(),
  public.omni_staging_consume_approval_check(uuid),
  public.omni_staging_approve_job(uuid,text,text,numeric,timestamptz,uuid),
  public.omni_staging_revoke_approval(uuid,uuid), public.omni_staging_revoke_lease(uuid),
  public.omni_staging_set_repo(text,boolean,uuid), public.omni_staging_controls_list()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.omni_staging_approve_job(uuid,text,text,numeric,timestamptz,uuid),
  public.omni_staging_revoke_approval(uuid,uuid), public.omni_staging_revoke_lease(uuid),
  public.omni_staging_set_repo(text,boolean,uuid), public.omni_staging_controls_list()
  TO authenticated;

-- Preserve the private-schema reader ACL and manual activation boundary from Step A.
CREATE OR REPLACE FUNCTION omni_controls.omni_staging_controls_snapshot()
RETURNS pg_catalog.jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _count pg_catalog.int8;
  _engaged pg_catalog.bool;
  _revision pg_catalog.int4;
  _day_start pg_catalog.timestamptz :=
    pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  _day_cents pg_catalog.numeric;
  _total_cents pg_catalog.numeric;
BEGIN
  SELECT pg_catalog.count(*), pg_catalog.bool_or(c.emergency_stop), pg_catalog.max(c.revision)
    INTO _count, _engaged, _revision FROM public.omni_terminal_controls AS c WHERE c.id = 1;
  SELECT COALESCE(pg_catalog.sum(l.cents) FILTER (
      WHERE l.created_at >= _day_start AND l.created_at < _day_start + INTERVAL '1 day'
    ), 0), COALESCE(pg_catalog.sum(l.cents), 0)
    INTO _day_cents, _total_cents FROM public.omni_spend_ledger AS l;
  RETURN pg_catalog.jsonb_build_object(
    'emergencyStop', pg_catalog.jsonb_build_object(
      'engaged', CASE WHEN _count = 1 THEN COALESCE(_engaged, true) ELSE true END,
      'revision', CASE WHEN _count = 1 THEN COALESCE(_revision, 0) ELSE 0 END
    ),
    'spend', pg_catalog.jsonb_build_object(
      'day', pg_catalog.to_char(_day_start AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
      'dayUsd', _day_cents / 100, 'totalUsd', _total_cents / 100
    ),
    'approvals', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'jobId', a.job_id, 'ownerId', a.owner_id, 'sessionId', l.session_id,
        'repository', a.repo, 'commandDigest', a.command_digest,
        'maxCallUsd', LEAST(0.50, a.max_job_usd), 'maxJobUsd', a.max_job_usd,
        'expiresAt', pg_catalog.floor(EXTRACT(EPOCH FROM a.expires_at) * 1000)::bigint
      ) ORDER BY a.job_id)
      FROM public.omni_staging_job_approvals AS a
      JOIN public.omni_staging_job_leases AS l ON l.job_id = a.job_id
      WHERE a.revoked_at IS NULL AND a.expires_at > pg_catalog.now()
        AND l.active AND l.revoked_at IS NULL AND l.expires_at > pg_catalog.now()
    ), '[]'::pg_catalog.jsonb),
    'leases', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'jobId', l.job_id, 'workerId', l.worker_id, 'leaseId', l.lease_id,
        'sequence', l.sequence, 'active', l.active,
        'expiresAt', pg_catalog.floor(EXTRACT(EPOCH FROM l.expires_at) * 1000)::bigint
      ) ORDER BY l.job_id)
      FROM public.omni_staging_job_leases AS l
      JOIN public.omni_staging_job_approvals AS a ON a.job_id = l.job_id
      WHERE l.active AND l.revoked_at IS NULL AND l.expires_at > pg_catalog.now()
        AND a.revoked_at IS NULL AND a.expires_at > pg_catalog.now()
    ), '[]'::pg_catalog.jsonb),
    'repoAllowlist', COALESCE((
      SELECT pg_catalog.jsonb_agg(r.repo ORDER BY r.repo)
      FROM public.omni_staging_repo_allowlist AS r WHERE r.enabled
    ), '[]'::pg_catalog.jsonb)
  );
END;
$$;
