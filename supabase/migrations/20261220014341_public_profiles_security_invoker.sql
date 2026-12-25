-- Ensure the direct public_profiles view never bypasses caller RLS.
-- Public identity lookups use get_public_profiles(), which exposes an explicit projection.
BEGIN;

ALTER VIEW public.public_profiles SET (security_invoker = true);

COMMIT;
