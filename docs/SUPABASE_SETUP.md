# Supabase Distributed Setup Guide ($0 Free Tier, Option A)

Quiver uses **2 separate free Supabase projects** (Supabase Free allows 2 active projects at $0/month, no credit card):
1. **Project 1 (`quiver-app`)**: Operational OLTP + `pgvector` RAG + Auth + Edge Function (`embed-and-sync-dw`).
2. **Project 2 (`quiver-admin-dw`)**: Isolated Admin Control Plane + Data Warehouse (`dw.*`, `admin_ops.*`).

---

## Step 1: Create Both Projects (~2 Minutes)
1. Go to [supabase.com](https://supabase.com) and sign in.
2. Create Project 1: **`quiver-app`** (pick your nearest region).
3. Create Project 2: **`quiver-admin-dw`**.
4. Copy `.env.example` to `.env.local` in `Quiver-Final/` and paste each project's **Project URL**, **anon key**, and **service_role key** (from *Project Settings -> API*).
5. Generate a random string for `DW_SYNC_SHARED_SECRET` (e.g., `openssl rand -hex 32`) and put it in `.env.local`.

---

## Step 2: Push Starter Migrations via Supabase CLI
```powershell
cd "D:\ProgramingProjects\SchoolStuff\3rd year Sem 1\CSS\Quiver-Final"
npx supabase login
```

### Push Project 1 (Operational)
```powershell
npx supabase link --project-ref <YOUR_OPERATIONAL_PROJECT_REF> --workdir supabase/operational
npx supabase db push --workdir supabase/operational --remote
npx supabase functions deploy embed-and-sync-dw --project-ref <YOUR_OPERATIONAL_PROJECT_REF> --workdir supabase/operational
```
Set Edge Function secrets on Project 1 (once `apps/admin` ingest URL is ready):
```powershell
npx supabase secrets set --project-ref <YOUR_OPERATIONAL_PROJECT_REF> `
  WAREHOUSE_INGEST_URL="https://<YOUR_ADMIN_APP_URL>/api/dw/ingest" `
  DW_SYNC_SHARED_SECRET="<SAME_SECRET_FROM_ENV_LOCAL>" `
  DW_ANON_SALT="<RANDOM_SALT>"
```

### Push Project 2 (Admin & Data Warehouse)
```powershell
npx supabase link --project-ref <YOUR_WAREHOUSE_PROJECT_REF> --workdir supabase/warehouse
npx supabase db push --workdir supabase/warehouse --remote
```

---

## Step 3: Create Your First Admin User (Project 2)
1. Open **Project 2 (`quiver-admin-dw`) -> Authentication -> Users -> Add user** and create your admin login.
2. Copy that user's UUID and run in **Project 2 -> SQL Editor**:
   ```sql
   INSERT INTO admin_ops.admin_users (user_id, email, role)
   VALUES ('<ADMIN_USER_UUID>', '<YOUR_EMAIL>', 'superadmin');
   ```

---

## Step 4: Prevent 7-Day Free-Tier Auto-Pause
Supabase Free projects pause after 7 days of inactivity. Add these GitHub Repository Secrets so `.github/workflows/supabase-keepalive.yml` keeps both projects awake automatically (and `.github/workflows/dw-sync.yml` can sync the warehouse; see [DEPLOY.md](DEPLOY.md)):
- `SUPABASE_OP_URL`, `SUPABASE_OP_ANON_KEY`
- `SUPABASE_DW_URL`, `SUPABASE_DW_ANON_KEY`
- `DW_SYNC_SHARED_SECRET` (used by `dw-sync.yml`)
