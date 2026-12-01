export type TransactionType = 'income' | 'expense';

export type CategoryId =
  | 'food'
  | 'utilities'
  | 'entertainment'
  | 'transport'
  | 'salary'
  | 'investments'
  | 'shopping'
  | 'healthcare'
  | 'other';

export type PaymentMethod = 'cash' | 'card' | 'bank' | 'wallet';

export type AppMode = 'personal' | 'corporate';

export type OrgRole = 'admin' | 'manager' | 'employee';

export type TxStatus = 'pending' | 'approved' | 'rejected';

export type CurrencyCode = 'USD' | 'EUR' | 'RUB' | 'AMD' | 'GBP';

export type LanguageCode = 'en' | 'ru' | 'hy';

export interface Transaction {
  id: string;
  title: string;
  amount: number;
  category: CategoryId;
  type: TransactionType;
  date: string;
  paymentMethod: PaymentMethod;
  note?: string;
  status?: TxStatus;
  user_id?: string;
  org_id?: string;
  reviewer_id?: string | null;
  reviewed_at?: string | null;
  created_at?: string;
  authorName?: string;
}

export interface Budget {
  id?: string;
  category: CategoryId;
  limit: number;
  org_id?: string;
}

export interface Organization {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
}

export interface OrgMember {
  id: string;
  org_id: string;
  user_id: string;
  role: OrgRole;
  email?: string;
  name?: string;
  created_at: string;
}

export interface OrgMembership {
  org: Organization;
  role: OrgRole;
}

export type ThemeMode = 'light' | 'dark';

export type ViewId = 'dashboard' | 'transactions' | 'budgets' | 'approvals' | 'team';

export type BillStatus = 'unpaid' | 'paid';

export interface Bill {
  id: string;
  org_id: string;
  user_id: string;
  provider: string;
  amount: number;
  currency: string;
  due_date: string;
  category?: string | null;
  status: BillStatus;
  paid_transaction_id?: string | null;
  note?: string | null;
  created_at?: string;
}

export interface ParsedBill {
  provider: string | null;
  amount: number | null;
  currency: string | null;
  due_date: string | null;
  category: string | null;
}
