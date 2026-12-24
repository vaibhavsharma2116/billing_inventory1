-- Add exact shop departure time (checked_out_at), GPS coordinates, and order reference to visits
ALTER TABLE public.visits
  ADD COLUMN IF NOT EXISTS checked_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS lat double precision,
  ADD COLUMN IF NOT EXISTS lng double precision,
  ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS visits_salesman_checked_in_idx
  ON public.visits (salesman_id, checked_in_at DESC);

CREATE INDEX IF NOT EXISTS visits_order_id_idx
  ON public.visits (order_id)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.distributor_visits
  ADD COLUMN IF NOT EXISTS checked_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS lat double precision,
  ADD COLUMN IF NOT EXISTS lng double precision;
