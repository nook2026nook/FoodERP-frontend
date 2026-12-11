// Small pieces shared by the Amazon screens.
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { errorMessage } from '../../api/client';

export const EDIT_ROLES = ['Administrator', 'Shipping Clerk'];

// DATE columns arrive as 'YYYY-MM-DD'; read them as local dates so they don't shift a day.
const toDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v));
export const day = (v) => (v ? format(toDate(v), 'MMM d, yyyy') : '—');
export const dateTime = (v) => (v ? format(new Date(v), 'MMM d, yyyy h:mm a') : 'never');

export function Spinner({ label }) {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
      <Loader2 size={16} className="animate-spin" /> {label}
    </div>
  );
}

export function ErrorBox({ error, fallback }) {
  return <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{errorMessage(error, fallback)}</p>;
}

export function EmptyState({ title, text }) {
  return (
    <div className="text-center py-10 space-y-1">
      <p className="text-sm font-bold text-slate-700">{title}</p>
      <p className="text-xs text-slate-500">{text}</p>
    </div>
  );
}
