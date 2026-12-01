# Project memory

## Product intent & audience

- Organization financial management app: tracks transactions, budgets, and bills
- Multi-user with role-based permissions: admin, manager, employee, author
- Employees see organization-wide data; edit restricted to author/manager; delete restricted to author/admin
- Employee-submitted expenses go to pending approval; admin/manager entries are auto-confirmed
- Bills follow same permission logic as transactions

## Brand personality & voice

- Calm, non-alarming tone — avoids alert-style red colors
- UI copy provided in three languages: Armenian, Russian, English, selected per app language setting
- User communicates in Armenian; responses should match

## Visual design & UX direction

- Tailwind CSS for styling; React hooks; Lucide React for icons
- Mobile-responsive layouts required
- Modal dialogs for data entry (e.g., "Add bill" opens a modal with text field + "Parse" button)
- Dashboard includes summary blocks (e.g., "Next 14 days" block showing unpaid bills, total amount, budget remaining after payments)
- Budget remaining calculation shared between dashboard and Budgets page for consistency

## Decisions, constraints & rationale

- Stack: Vite + React (JSX), Tailwind, Lucide React; no extra UI/icon packages unless explicitly requested
- Import path alias `@/` maps to `src/`; use it instead of deep relative paths
- Database: Supabase with RLS policies mirroring transaction permission logic
- `bills` table schema: provider, amount, currency, due date, category, paid/unpaid status, payment transaction link
- AI bill parsing: server-side function `parse-bill` calls Anthropic model; API key kept server-side, never exposed to browser
- AI returns empty values for undetermined fields rather than fabricated data
- "Paid" button marks bill paid and auto-creates an expense transaction with same approval rules as manual expenses
- Anthropic API key not yet added to project secrets; "Parse" button shows error until added; manual entry works fully

## Open questions & assumptions

- Anthropic API key needs to be added to project secrets (currently missing)
- Assumes Supabase project and tables already provisioned
- Assumes translation/i18n system already exists in the app for the three supported languages