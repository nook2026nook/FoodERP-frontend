// Small pieces shared by the Amazon screens.
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { errorMessage } from '../../api/client';

export const EDIT_ROLES = ['Administrator', 'Shipping Clerk'];

// DATE columns arrive as 'YYYY-MM-DD'; read them as local dates so they don't shift a day.
const toDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v));
export const day = (v) => (v ? format(toDate(v), 'MMM d, yyyy') : '—');
export const dateTime = (v) => (v ? format(new Date(v), 'MMM d, yyyy h:mm a') : 'never');

// Vendor Central's own shipment status text ("Pending pick up", "Delivered"...), shown as imported.
export function VcBadge({ status }) {
  const t = String(status || '').toLowerCase();
  const style = /cancel|reject|fail/.test(t) ? 'bg-rose-50 text-rose-700'
    : /deliver|receiv|closed|complete/.test(t) ? 'bg-emerald-50 text-emerald-700'
      : /pick|transit|ship/.test(t) ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-700';
  return <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${style}`}>{status}</span>;
}

// "2 cartons, 32 lbs, 1 CuFt" from the Vendor Central columns; null when none were imported.
export function vcTotals(s) {
  const parts = [
    s.total_cartons_vc != null && `${s.total_cartons_vc} carton${s.total_cartons_vc === 1 ? '' : 's'}`,
    s.estimated_weight_lbs != null && `${Number(s.estimated_weight_lbs)} lbs`,
    s.total_volume_cuft != null && `${Number(s.total_volume_cuft)} CuFt`
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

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
