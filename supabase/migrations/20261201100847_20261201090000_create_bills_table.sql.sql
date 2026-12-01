/*
# Create bills table for "Bills to pay and upcoming payments"

1. Plain-English summary
   Adds a `bills` table that stores recurring/one-off bills for an organization.
   Each bill belongs to an organization, is created by a member, and can be
   marked as paid, which links it to the expense transaction created at that
   moment. Frontend gets a new dashboard block "Upcoming 14 days" and a
   "Add bill" dialog that parses bill text via the `parse-bill` edge function.

2. New Tables
   - `bills`
     - `id` (uuid, PK, default gen_random_uuid())
     - `org_id` (uuid, NOT NULL, references organizations(id) ON DELETE CASCADE)
     - `user_id` (uuid, NOT NULL, default auth.uid(), references auth.users(id) ON DELETE CASCADE)
     - `provider` (text, NOT NULL) — biller/provider name
     - `amount` (numeric, NOT NULL, CHECK (amount > 0))
     - `currency` (text, NOT NULL)
     - `due_date` (date, NOT NULL)
     - `category` (text, nullable)
     - `status` (text, NOT NULL, default 'unpaid', CHECK status IN ('unpaid','paid'))
     - `paid_transaction_id` (uuid, nullable, references transactions(id) ON DELETE SET NULL)
     - `note` (text, nullable)
     - `created_at` (timestamptz, NOT NULL, default now())

3. Modified Tables
   - none (existing tables are untouched)

4. Security
   - RLS enabled on `bills`.
   - Grants: SELECT, INSERT, UPDATE, DELETE to `authenticated` only.
   - Policies mirror the `transactions` pattern:
     - SELECT: any org member can view bills of their organization.
     - INSERT: org member can create a bill where user_id = auth.uid().
     - UPDATE: author or admin/manager of the org.
     - DELETE: author or admin of the org.

5. Indexes
   - `idx_bills_org_id` on `bills(org_id)`
   - `idx_bills_due_date` on `bills(due_date)`
*/

CREATE TABLE IF NOT EXISTS bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  due_date date NOT NULL,
  category text,
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
  paid_transaction_id uuid REFERENCES transactions(id) ON DELETE SET NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bills ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON bills TO authenticated;

-- SELECT: any org member can view bills of their organization
DROP POLICY IF EXISTS "select_bills_in_my_org" ON bills;
CREATE POLICY "select_bills_in_my_org" ON bills
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM org_members
      WHERE org_members.org_id = bills.org_id
        AND org_members.user_id = auth.uid()
    )
  );

-- INSERT: org member creates own bill (user_id = auth.uid())
DROP POLICY IF EXISTS "insert_bill_in_my_org" ON bills;
CREATE POLICY "insert_bill_in_my_org" ON bills
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM org_members
      WHERE org_members.org_id = bills.org_id
        AND org_members.user_id = auth.uid()
    )
  );

-- UPDATE: author or admin/manager
DROP POLICY IF EXISTS "update_bill_owner_or_manager" ON bills;
CREATE POLICY "update_bill_owner_or_manager" ON bills
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM org_members
      WHERE org_members.org_id = bills.org_id
        AND org_members.user_id = auth.uid()
        AND org_members.role IN ('admin','manager')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM org_members
      WHERE org_members.org_id = bills.org_id
        AND org_members.user_id = auth.uid()
    )
  );

-- DELETE: author or admin
DROP POLICY IF EXISTS "delete_bill_owner_or_admin" ON bills;
CREATE POLICY "delete_bill_owner_or_admin" ON bills
  FOR DELETE
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM org_members
      WHERE org_members.org_id = bills.org_id
        AND org_members.user_id = auth.uid()
        AND org_members.role = 'admin'
    )
  );

CREATE INDEX IF NOT EXISTS idx_bills_org_id ON bills(org_id);
CREATE INDEX IF NOT EXISTS idx_bills_due_date ON bills(due_date);
