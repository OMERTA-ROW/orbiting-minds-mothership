CREATE TABLE public.evolution_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  template text NOT NULL CHECK (template IN ('portfolio','music-artist','label','store','podcast','blog')),
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  design jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.evolution_sites TO authenticated;
GRANT ALL ON public.evolution_sites TO service_role;
ALTER TABLE public.evolution_sites ENABLE ROW LEVEL SECURITY;
CREATE INDEX evolution_sites_owner_idx ON public.evolution_sites (owner_id, updated_at DESC);
CREATE POLICY "Owner manages own sites with aal2" ON public.evolution_sites FOR ALL TO authenticated
  USING (owner_id = (select auth.uid()) AND (select auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK (owner_id = (select auth.uid()) AND (select auth.jwt() ->> 'aal') = 'aal2');

CREATE TABLE public.evolution_site_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.evolution_sites(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  revision integer NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 200),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, revision)
);
GRANT SELECT, INSERT ON public.evolution_site_versions TO authenticated;
GRANT ALL ON public.evolution_site_versions TO service_role;
ALTER TABLE public.evolution_site_versions ENABLE ROW LEVEL SECURITY;
CREATE INDEX evolution_site_versions_owner_idx ON public.evolution_site_versions (owner_id, site_id, revision DESC);
CREATE POLICY "Owner reads own site versions" ON public.evolution_site_versions FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Owner adds own site versions" ON public.evolution_site_versions FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select auth.jwt() ->> 'aal') = 'aal2'
    AND EXISTS (SELECT 1 FROM public.evolution_sites s WHERE s.id = site_id AND s.owner_id = (select auth.uid())));