import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, GripVertical, Pencil, RotateCcw, X } from 'lucide-react';
import Icon from './Icon';

const SECTIONS = {
  overview: 'Overview',
  catalogs: 'Master Catalogs',
  plant: 'Plant Operations',
  support: 'Support & Documentation'
};

// The sidebar entries in their default order. id = the menu id the backend stores in menu_order
// (permission = the menu that lets the user see it, when it is another one: Amazon is part of Shipping).
const ITEMS = [
  { id: 'dashboard', section: 'overview', icon: 'LayoutDashboard', label: 'Operations Dashboard', color: 'emerald' },
  { id: 'ingredients_hub', section: 'catalogs', icon: 'Wheat', label: 'Master Catalogs (4 pages)', group: true },
  { id: 'receiving', section: 'plant', icon: 'Download', label: 'Receive Ingredients (Dock)', color: 'emerald' },
  { id: 'recipes', section: 'plant', icon: 'FlaskConical', label: 'Formulations & Costing', badge: 'A–Z', color: 'emerald' },
  { id: 'production_planning', section: 'plant', icon: 'Calculator', label: 'Production Planning', color: 'emerald' },
  { id: 'future_forecast', section: 'plant', icon: 'TrendingUp', label: 'Future Demand & Forecast', color: 'emerald' },
  { id: 'production', section: 'plant', icon: 'Cpu', label: 'Production & Packaging', color: 'emerald' },
  { id: 'ready_to_ship', section: 'plant', icon: 'PackageCheck', label: 'Ready to Ship Inventory', color: 'blue' },
  { id: 'shipping', section: 'plant', icon: 'Send', label: 'Shipping & QuickBooks', color: 'emerald' },
  { id: 'amazon', section: 'plant', permission: 'shipping', icon: 'ShoppingCart', label: 'Amazon Vendor Orders', color: 'orange' },
  { id: 'reports', section: 'plant', icon: 'BarChart2', label: 'Reports & Dispatches', color: 'indigo' },
  { id: 'wastage', section: 'plant', icon: 'AlertTriangle', label: 'Wastage & Variance Log', color: 'orange' },
  { id: 'recall', section: 'plant', icon: 'ShieldAlert', label: 'FSMA Mock Recall Dossier', color: 'rose' },
  { id: 'help', section: 'support', icon: 'HelpCircle', label: 'Help & End-to-End Tutorial', color: 'sky' }
];

// The Master Catalogs entry opens one screen with four sub-pages; it is ordered as one item.
const CATALOG_PAGES = [
  { sub: 'baking', icon: 'Wheat', label: '🌾 Baking Ingredients', color: 'amber' },
  { sub: 'packaging', icon: 'Box', label: '📦 Packaging Ingredients', color: 'blue' },
  { sub: 'suppliers', icon: 'Truck', label: '🚚 Manage Suppliers', color: 'slate' },
  { sub: 'master_catalog', icon: 'Layers', label: '📋 Master Catalog', color: 'emerald' }
];

const DEFAULT_ORDER = ITEMS.map((item) => item.id);
const ITEM_BY_ID = Object.fromEntries(ITEMS.map((item) => [item.id, item]));

/**
 * The saved order applies to what the user can see: unknown or hidden ids in it are skipped, and anything
 * the saved order does not mention (a menu added later) goes at the end in default order.
 */
export function orderMenus(visibleIds, savedOrder) {
  const visible = new Set(visibleIds);
  const first = (Array.isArray(savedOrder) ? savedOrder : []).filter((id, i, all) => visible.has(id) && all.indexOf(id) === i);
  return [...first, ...DEFAULT_ORDER.filter((id) => visible.has(id) && !first.includes(id))];
}

const sameOrder = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

export default function Sidebar({
  activeTab,
  ingredientSubTab,
  currentUser,
  isMobileMenuOpen,
  onNavClick,
  onOpenUserMgmt,
  onOpenBackup,
  onSaveMenuOrder
}) {
  const menus = Array.isArray(currentUser.allowedMenus) ? currentUser.allowedMenus : [];
  const can = (id) => currentUser.role === 'Administrator' || menus.includes(id);

  const visibleIds = DEFAULT_ORDER.filter((id) => can(ITEM_BY_ID[id].permission || id));
  const defaultOrder = visibleIds; // DEFAULT_ORDER, limited to what this user can see
  const savedOrder = useMemo(
    () => orderMenus(visibleIds, currentUser.menu_order),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visibleIds is derived from role and menus
    [currentUser.menu_order, currentUser.role, menus.join(',')]
  );

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(savedOrder);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState(null);   // { id } being dragged
  const [drop, setDrop] = useState(null);   // { id, after } where it would land
  const pendingFocus = useRef(null);        // keeps keyboard focus on a row moved with the arrows
  const order = editing ? draft : savedOrder;

  useEffect(() => {
    if (!pendingFocus.current) return;
    document.querySelector(`[data-move="${pendingFocus.current}"]`)?.focus();
    pendingFocus.current = null;
  }, [draft]);

  const startEdit = () => { setDraft(savedOrder); setEditing(true); };
  const cancel = () => { setEditing(false); setDrag(null); setDrop(null); };
  const reset = () => setDraft(defaultOrder);

  // Done: nothing changed = just close; the default order is saved as "no custom order" (null).
  const done = async () => {
    if (sameOrder(draft, savedOrder)) { cancel(); return; }
    setSaving(true);
    const ok = await onSaveMenuOrder(sameOrder(draft, defaultOrder) ? null : draft);
    setSaving(false);
    if (ok) cancel(); // on an error the old order stays saved and the edit stays open to retry or cancel
  };

  const moveBy = (id, delta) => {
    pendingFocus.current = `${id}-${delta < 0 ? 'up' : 'down'}`;
    setDraft((list) => {
      const from = list.indexOf(id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  const dropOn = (targetId, after) => {
    if (!drag || drag.id === targetId) return;
    setDraft((list) => {
      const rest = list.filter((id) => id !== drag.id);
      rest.splice(rest.indexOf(targetId) + (after ? 1 : 0), 0, drag.id);
      return rest;
    });
  };

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-300 flex flex-col justify-between flex-shrink-0 shadow-2xl transition-transform duration-300 lg:static lg:translate-x-0 ${
        isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
      }`}
    >
      <div>
        {/* Brand Header */}
        <div className="hidden lg:flex p-5 border-b border-slate-800 items-center space-x-3 bg-slate-950/40">
          <div className="h-11 px-3 bg-white rounded-xl flex items-center justify-center shadow-md">
            <img
              src="/Logo.png"
              alt="Nature's Mix"
              className="h-7 object-contain"
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = 'https://placehold.co/140x45/1e293b/ffffff?text=Nature%27s+Mix';
              }}
            />
          </div>
          <div>
            <h1 className="text-white font-extrabold text-xs tracking-tight leading-tight">
              Production Batch & Traceability
            </h1>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span className="text-[10px] font-semibold text-emerald-400">Database online</span>
            </div>
            <div className="text-[10px] font-semibold text-slate-400 mt-0.5">Author: <span className="text-slate-200 font-bold">John Gaya</span></div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1 overflow-y-auto max-h-[calc(100vh-140px)] lg:max-h-[calc(100vh-210px)] mt-16 lg:mt-0" aria-label="Main menu">
          <div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-1 bg-slate-900 px-3 pt-2 pb-1.5 border-b border-slate-800/80">
            {editing ? (
              <div className="space-y-1.5">
                <p className="text-[10px] text-slate-400">Drag a row, or use the arrows, to reorder your menu.</p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={done} disabled={saving} className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold disabled:opacity-60">
                    <Check size={12} /> {saving ? 'Saving…' : 'Done'}
                  </button>
                  <button type="button" onClick={reset} disabled={saving} className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold border border-slate-700 disabled:opacity-60">
                    <RotateCcw size={12} /> Reset to default
                  </button>
                  <button type="button" onClick={cancel} disabled={saving} className="flex items-center gap-1 px-2.5 py-1 rounded-md text-slate-400 hover:text-white text-[11px] font-semibold disabled:opacity-60">
                    <X size={12} /> Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={startEdit} className="ml-auto flex items-center gap-1 px-2 py-1 rounded-md text-slate-500 hover:text-white hover:bg-slate-800 text-[10px] font-semibold" title="Reorder your menu">
                <Pencil size={11} /> Edit menu
              </button>
            )}
          </div>

          {order.map((id, index) => {
            const item = ITEM_BY_ID[id];
            // A heading appears before each run of items from the same section, so moving items around
            // keeps them labelled; with the default order it is exactly the usual four headings.
            const heading = index === 0 || ITEM_BY_ID[order[index - 1]].section !== item.section
              ? <SectionLabel first={index === 0}>{SECTIONS[item.section]}</SectionLabel> : null;
            return (
              <div key={id}>
                {heading}
                {editing ? (
                  <EditRow
                    item={item}
                    first={index === 0}
                    last={index === order.length - 1}
                    dragging={drag?.id === id}
                    dropAfter={drop?.id === id ? drop.after : null}
                    onMove={(delta) => moveBy(id, delta)}
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setDrag({ id }); }}
                    onDragOver={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      const box = e.currentTarget.getBoundingClientRect();
                      const after = e.clientY > box.top + box.height / 2;
                      if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
                    }}
                    onDrop={(e) => { e.preventDefault(); dropOn(id, drop?.id === id ? drop.after : false); setDrag(null); setDrop(null); }}
                    onDragEnd={() => { setDrag(null); setDrop(null); }}
                  />
                ) : id === 'ingredients_hub' ? (
                  CATALOG_PAGES.map((page) => (
                    <NavButton key={page.sub} icon={page.icon} label={page.label} color={page.color}
                      active={activeTab === 'ingredients_hub' && ingredientSubTab === page.sub}
                      onClick={() => onNavClick('ingredients_hub', page.sub)} />
                  ))
                ) : (
                  <NavButton icon={item.icon} label={item.label} badge={item.badge} color={item.color}
                    active={activeTab === id} onClick={() => onNavClick(id)} />
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Footer Actions */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/60 space-y-2">
        {currentUser.role === 'Administrator' && (
          <button
            onClick={onOpenUserMgmt}
            className="w-full flex items-center justify-center space-x-2 py-2 px-3 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition font-medium border border-slate-700"
          >
            <Icon name="Users" size={14} />
            <span>Manage Users & Permissions</span>
          </button>
        )}
        {currentUser.role === 'Administrator' && (
          <button
            onClick={onOpenBackup}
            className="w-full flex items-center justify-center space-x-2 py-2 px-3 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition font-medium border border-slate-700"
          >
            <Icon name="HardDrive" size={14} />
            <span>Backup / Import</span>
          </button>
        )}
        <div className="pt-1.5 text-center text-[10px] text-slate-400 font-medium border-t border-slate-800/80">
          Author: <span className="text-white font-bold">John Gaya</span>
        </div>
      </div>
    </aside>
  );
}

function SectionLabel({ children, first }) {
  return (
    <div className={`text-[10px] font-bold uppercase tracking-wider text-slate-500 px-3 ${first ? 'py-1.5' : 'pt-3 pb-1'}`}>
      {children}
    </div>
  );
}

// One row while the menu is being edited: it does not navigate. Drag it, or use the arrows (touch, keyboard).
function EditRow({ item, first, last, dragging, dropAfter, onMove, onDragStart, onDragOver, onDrop, onDragEnd }) {
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`flex items-center gap-1 rounded-lg border px-1.5 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800/70 transition ${
        dragging ? 'opacity-40 border-slate-600' : 'border-slate-700'
      } ${dropAfter === false ? 'border-t-2 border-t-emerald-400' : ''} ${dropAfter === true ? 'border-b-2 border-b-emerald-400' : ''}`}
    >
      <span className="cursor-grab active:cursor-grabbing text-slate-500 hover:text-slate-300 touch-none" title="Drag to reorder" aria-hidden="true">
        <GripVertical size={14} />
      </span>
      <Icon name={item.icon} size={14} />
      <span className="truncate flex-1">{item.label}</span>
      <button type="button" data-move={`${item.id}-up`} onClick={() => onMove(-1)} disabled={first}
        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 disabled:opacity-25 disabled:hover:bg-transparent" aria-label={`Move ${item.label} up`}>
        <ChevronUp size={14} />
      </button>
      <button type="button" data-move={`${item.id}-down`} onClick={() => onMove(1)} disabled={last}
        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 disabled:opacity-25 disabled:hover:bg-transparent" aria-label={`Move ${item.label} down`}>
        <ChevronDown size={14} />
      </button>
    </div>
  );
}

function NavButton({ icon, label, active, onClick, color, badge }) {
  const colorClasses = {
    emerald: active ? 'bg-emerald-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    amber: active ? 'bg-amber-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    blue: active ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    slate: active ? 'bg-slate-700 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    indigo: active ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    orange: active ? 'bg-orange-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    rose: active ? 'bg-rose-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80',
    sky: active ? 'bg-sky-600 text-white shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
  };

  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center ${badge ? 'justify-between' : 'space-x-3'} px-3 py-2.5 rounded-lg text-xs font-semibold tracking-wide transition-all ${colorClasses[color]}`}
    >
      <div className="flex items-center space-x-3 truncate">
        <Icon name={icon} size={16} />
        <span className="truncate">{label}</span>
      </div>
      {badge && <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-bold">{badge}</span>}
    </button>
  );
}
