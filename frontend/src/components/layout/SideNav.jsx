import { useCallback, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { Bus, ChevronDown } from 'lucide-react';

import { readCollapsedGroups, writeCollapsedGroups } from './navGroups.js';

/**
 * The left navigation rail.
 *
 * One component serves the fixed rail on a wide screen and the drawer that
 * replaces it on a narrow one, because they are the same navigation and a
 * second copy is how the two drift apart — which is exactly what happened
 * while the desk portals ran their links across the top: the row and the
 * phone drawer were written twice, and only the drawer kept the groups.
 *
 * The groups are the ones the route table already declares. A section with a
 * `label` is a dropdown that opens and closes; one without is rendered flat,
 * which is how a portal with a single short list (the parent's) uses this.
 *
 * **Open is the default.** A collapsed group is a deliberate choice the viewer
 * made and we remember, not a state they have to undo on every visit. The
 * group holding the current page is opened whatever the preference says —
 * arriving at a page whose own navigation entry is hidden is disorienting, and
 * the viewer did not collapse that group in order to lose their place in it.
 *
 * Nothing here is a security control. Items are filtered by permission before
 * they reach this component, and the server checks the same permission again
 * on every request.
 */
export function SideNav({
  sections = [],
  title = 'Transport',
  icon: Icon = Bus,
  onNavigate,
  headerAction,
  headerExtra,
  footer,
}) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsedGroups);

  const toggle = useCallback((label) => {
    setCollapsed((held) =>
      writeCollapsedGroups(
        held.includes(label) ? held.filter((l) => l !== label) : [...held, label],
      ),
    );
  }, []);

  return (
    <div className="flex h-full w-64 flex-col bg-shell">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <NavLink
          to="/"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2 rounded-sm px-1 py-1 hover:bg-white/5"
        >
          <Icon className="size-5 shrink-0 text-brand-400" aria-hidden="true" />
          <span className="truncate text-sm font-semibold text-white">{title}</span>
        </NavLink>
        {headerAction && <div className="ml-auto shrink-0">{headerAction}</div>}
      </div>

      {/* The horizontal rule under the mark, before anything that navigates. */}
      <hr className="shrink-0 border-shell-line" />

      {headerExtra && <div className="shrink-0 px-3 py-3">{headerExtra}</div>}

      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {sections.map((section) =>
          section.label ? (
            <NavGroup
              key={section.label}
              section={section}
              pathname={pathname}
              collapsed={collapsed.includes(section.label)}
              onToggle={() => toggle(section.label)}
              onNavigate={onNavigate}
            />
          ) : (
            <ul key={section.key ?? 'flat'} className="space-y-0.5">
              {section.items.map((item) => (
                <NavItem key={item.to} item={item} onNavigate={onNavigate} />
              ))}
            </ul>
          ),
        )}
      </nav>

      {footer && (
        <>
          <hr className="shrink-0 border-shell-line" />
          <div className="shrink-0">{footer}</div>
        </>
      )}
    </div>
  );
}

/**
 * Does this item's screen hold the current page?
 *
 * `end` means the link is only current on an exact match — `/dashboard` must
 * not light up for `/dashboard-something`, and the prefix test below would say
 * it does. Everything else matches the screen and anything beneath it, so a
 * bus's detail page keeps "Buses" marked.
 */
function holdsPage(item, pathname) {
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function NavGroup({ section, pathname, collapsed, onToggle, onNavigate }) {
  const holdsCurrent = section.items.some((item) => holdsPage(item, pathname));
  const open = holdsCurrent || !collapsed;
  const panelId = `nav-${section.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-shell-muted hover:bg-white/5 hover:text-white"
      >
        <span className="truncate">{section.label}</span>
        <ChevronDown
          className={clsx('ml-auto size-3.5 shrink-0 transition-transform', !open && '-rotate-90')}
          aria-hidden="true"
        />
      </button>

      <ul id={panelId} hidden={!open} className="mt-0.5 space-y-0.5">
        {section.items.map((item) => (
          <NavItem key={item.to} item={item} onNavigate={onNavigate} />
        ))}
      </ul>
    </div>
  );
}

function NavItem({ item, onNavigate }) {
  return (
    <li>
      <NavLink
        to={item.to}
        end={item.end}
        onClick={onNavigate}
        className={({ isActive }) =>
          clsx(
            'flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm',
            isActive
              ? 'bg-white/95 font-medium text-brand-700'
              : 'text-gray-300 hover:bg-white/10 hover:text-white',
          )
        }
      >
        {item.icon && <item.icon className="size-4 shrink-0" aria-hidden="true" />}
        <span className="truncate">{item.label}</span>
        {item.badge != null && item.badge > 0 && (
          <span className="ml-auto rounded-sm bg-status-danger px-1.5 text-xs font-medium text-white tabular-nums">
            {item.badge}
          </span>
        )}
      </NavLink>
    </li>
  );
}

export default SideNav;
