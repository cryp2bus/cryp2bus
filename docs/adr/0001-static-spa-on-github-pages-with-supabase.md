# ADR 0001: Static SPA on GitHub Pages with Supabase as backend

- Status: Accepted (implemented)
- Context: We need a low-cost, low-maintenance platform for a landing site and a cabinet with sensitive data.
- Decision: Vite/React SPA deployed to GitHub Pages from `main`; Supabase (Postgres, Auth, Storage, Edge Functions) as the only backend. No custom servers.
- Consequences: Very low cost and operational load; no response headers on Pages (CSP via meta tag or CDN later); security relies on RLS and SQL functions; one production environment, so staging must be added deliberately.
