-- Support multi-CSA mapping per distributor while preserving distributors.csa_id as primary CSA
CREATE TABLE IF NOT EXISTS public.distributor_csas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  distributor_id uuid NOT NULL REFERENCES public.distributors(id) ON DELETE CASCADE,
  csa_id uuid NOT NULL REFERENCES public.csas(id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (distributor_id, csa_id)
);

CREATE INDEX IF NOT EXISTS distributor_csas_dist_idx ON public.distributor_csas (distributor_id);
CREATE INDEX IF NOT EXISTS distributor_csas_csa_idx ON public.distributor_csas (csa_id);

GRANT SELECT ON public.distributor_csas TO authenticated;
GRANT ALL ON public.distributor_csas TO service_role;

ALTER TABLE public.distributor_csas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff read distributor csas" ON public.distributor_csas;
CREATE POLICY "staff read distributor csas"
  ON public.distributor_csas
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "admins manage distributor csas" ON public.distributor_csas;
CREATE POLICY "admins manage distributor csas"
  ON public.distributor_csas
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'super_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'super_admin'));

-- Backfill all existing primary CSA links from distributors.csa_id
INSERT INTO public.distributor_csas (distributor_id, csa_id, is_primary)
SELECT id, csa_id, true
FROM public.distributors
WHERE csa_id IS NOT NULL
ON CONFLICT (distributor_id, csa_id) DO NOTHING;

-- Seed multi-CSA links for Pearl Patel, Cosa Bella, and Yatharth Trading Co. -> Sueno, Fashion Wagon, Om Sales
INSERT INTO public.distributor_csas (distributor_id, csa_id, is_primary)
SELECT d.id, c.id, (d.csa_id = c.id)
FROM public.distributors d
JOIN public.csas c ON c.id IN (
  '8d51219e-a75f-4585-a75a-3b177ad96f6b', -- SUENO
  'b829202b-7ee6-4bf5-8fb4-1fab998dc0ec', -- FASHION WAGON
  'a8c52eac-8b8d-47a7-b0d0-cca6775937a1'  -- Om Sales
)
WHERE d.id IN (
  '43ab5853-e840-4778-8e6c-7d188fb99b39', -- pearl patel
  '8706947e-1b0e-4499-acd5-b13e073a5f99', -- Cosa Bella
  '9da21e72-bc82-4221-b5e6-ef2dd3734e0b'  -- YATHARTH  TRADING CO.
)
ON CONFLICT (distributor_id, csa_id) DO NOTHING;
