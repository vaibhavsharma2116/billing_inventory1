-- 1. Extend SKU Master (`products`) with Barcode, Shade Name, and Shade Number
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS barcode text,
  ADD COLUMN IF NOT EXISTS shade_name text,
  ADD COLUMN IF NOT EXISTS shade_number text;

CREATE INDEX IF NOT EXISTS products_barcode_idx
  ON public.products (barcode)
  WHERE barcode IS NOT NULL;

-- Auto-populate shade_number from trailing number in product name where missing (e.g. "...LIPSTICK-10" -> "10")
UPDATE public.products
SET shade_number = (regexp_match(name, '[-#]\s*([A-Za-z]?\d+[A-Za-z]?)\s*$'))[1]
WHERE shade_number IS NULL
  AND name ~ '[-#]\s*([A-Za-z]?\d+[A-Za-z]?)\s*$';

-- 2. Unified Party Inventory Ledger for Distributors, CSAs, and Master Depots
CREATE TABLE IF NOT EXISTS public.inventory_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('distributor', 'csa', 'depot')),
  entity_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('opening', 'purchase', 'sale', 'adjust', 'return')),
  qty integer NOT NULL,
  reference_id uuid,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inventory_moves_entity_idx
  ON public.inventory_moves (entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS inventory_moves_product_idx
  ON public.inventory_moves (product_id, created_at DESC);

GRANT SELECT, INSERT ON public.inventory_moves TO authenticated;
GRANT ALL ON public.inventory_moves TO service_role;

ALTER TABLE public.inventory_moves ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated read inventory moves" ON public.inventory_moves;
CREATE POLICY "authenticated read inventory moves"
  ON public.inventory_moves
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "authenticated insert inventory moves" ON public.inventory_moves;
CREATE POLICY "authenticated insert inventory moves"
  ON public.inventory_moves
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

-- Baseline current live physical stock as initial 'opening' if not yet seeded
INSERT INTO public.inventory_moves (entity_type, entity_id, product_id, kind, qty, notes)
SELECT 'distributor', ds.distributor_id, ds.product_id, 'opening', ds.physical_qty, 'Baseline opening snapshot'
FROM public.distributor_stock ds
WHERE ds.physical_qty <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.inventory_moves im
    WHERE im.entity_type = 'distributor' AND im.entity_id = ds.distributor_id AND im.product_id = ds.product_id
  );

INSERT INTO public.inventory_moves (entity_type, entity_id, product_id, kind, qty, notes)
SELECT 'csa', cs.csa_id, cs.product_id, 'opening', cs.physical_qty, 'Baseline opening snapshot'
FROM public.csa_stock cs
WHERE cs.physical_qty <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.inventory_moves im
    WHERE im.entity_type = 'csa' AND im.entity_id = cs.csa_id AND im.product_id = cs.product_id
  );

INSERT INTO public.inventory_moves (entity_type, entity_id, product_id, kind, qty, notes)
SELECT 'depot', dep.depot_id, dep.product_id, 'opening', dep.physical_qty, 'Baseline opening snapshot'
FROM public.depot_stock dep
WHERE dep.physical_qty <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.inventory_moves im
    WHERE im.entity_type = 'depot' AND im.entity_id = dep.depot_id AND im.product_id = dep.product_id
  );

-- Automatic delta logging trigger so future Opening, Receiving, Sale & Adjustments log seamlessly without touching app flows
CREATE OR REPLACE FUNCTION public.log_party_inventory_delta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_type text;
  v_entity_id uuid;
  v_old_qty integer;
  v_new_qty integer;
  v_delta integer;
  v_kind text;
BEGIN
  IF TG_TABLE_NAME = 'distributor_stock' THEN
    v_entity_type := 'distributor';
    v_entity_id := NEW.distributor_id;
  ELSIF TG_TABLE_NAME = 'csa_stock' THEN
    v_entity_type := 'csa';
    v_entity_id := NEW.csa_id;
  ELSIF TG_TABLE_NAME = 'depot_stock' THEN
    v_entity_type := 'depot';
    v_entity_id := NEW.depot_id;
  ELSE
    RETURN NEW;
  END IF;

  v_old_qty := CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE COALESCE(OLD.physical_qty, 0) END;
  v_new_qty := COALESCE(NEW.physical_qty, 0);
  v_delta := v_new_qty - v_old_qty;

  IF v_delta <> 0 THEN
    v_kind := CASE
      WHEN TG_OP = 'INSERT' THEN 'purchase'
      WHEN v_delta > 0 THEN 'purchase'
      ELSE 'sale'
    END;
    INSERT INTO public.inventory_moves (entity_type, entity_id, product_id, kind, qty, created_by, notes)
    VALUES (v_entity_type, v_entity_id, NEW.product_id, v_kind, v_delta, auth.uid(), 'Auto stock delta');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_distributor_stock_delta ON public.distributor_stock;
CREATE TRIGGER trg_log_distributor_stock_delta
  AFTER INSERT OR UPDATE OF physical_qty ON public.distributor_stock
  FOR EACH ROW EXECUTE FUNCTION public.log_party_inventory_delta();

DROP TRIGGER IF EXISTS trg_log_csa_stock_delta ON public.csa_stock;
CREATE TRIGGER trg_log_csa_stock_delta
  AFTER INSERT OR UPDATE OF physical_qty ON public.csa_stock
  FOR EACH ROW EXECUTE FUNCTION public.log_party_inventory_delta();

DROP TRIGGER IF EXISTS trg_log_depot_stock_delta ON public.depot_stock;
CREATE TRIGGER trg_log_depot_stock_delta
  AFTER INSERT OR UPDATE OF physical_qty ON public.depot_stock
  FOR EACH ROW EXECUTE FUNCTION public.log_party_inventory_delta();
