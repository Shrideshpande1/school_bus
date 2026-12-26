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
 * `narrow` is the whole rail reduced to its icons. It is a different thing
 * from a collapsed *group*: the group hides links, the rail keeps every link
 * and gives back the width. In that state the group headings become rules,
 * because a heading with no room for its word is just noise, and each link
 * carries its label as a `title` so the name is a hover away.
 *
 * Every colour here is a `shell-*` token. The rail is the one surface whose
 * foreground cannot be inherited from the page, and hard-coded `text-white`
 * is what made it unreadable the moment the surface followed the theme.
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
  headerTools,
  footer,
  narrow = false,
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
    <div
      className={clsx(
        'flex h-full flex-col bg-shell transition-[width] duration-200',
        narrow ? 'w-16' : 'w-64',
      )}
    >
      <div
        className={clsx(
          'flex h-12 shrink-0 items-center gap-1',
          narrow ? 'justify-center px-1' : 'px-3',
        )}
      >
        <NavLink
          to="/"
          onClick={onNavigate}
          title={narrow ? title : undefined}
          className={clsx(
            'flex min-w-0 items-center gap-2 rounded-sm py-1 hover:bg-shell-hover',
            narrow ? 'px-1.5' : 'px-1',
          )}
        >
          <Icon className="size-5 shrink-0 text-brand-500" aria-hidden="true" />
          {!narrow && (
            <span className="truncate text-sm font-semibold text-shell-fg">{title}</span>
          )}
        </NavLink>

        {/*
          The bell and the theme switch, which used to be the entire contents
          of a full-width header bar. Two buttons do not earn a bar, so they
          sit here beside the mark. Hidden when the rail is narrow, where
          there is room for neither — the header on small screens keeps them.
        */}
        {headerTools && !narrow && (
          <div className="ml-auto flex shrink-0 items-center gap-0.5">{headerTools}</div>
        )}

        {headerAction && <div className={clsx('shrink-0', !headerTools && 'ml-auto')}>{headerAction}</div>}
      </div>

      {/* The horizontal rule under the mark, before anything that navigates. */}
      <hr className="shrink-0 border-shell-line" />

      {headerExtra && !narrow && <div className="shrink-0 px-3 py-3">{headerExtra}</div>}

      <nav
        aria-label="Main"
        className={clsx('min-h-0 flex-1 overflow-y-auto py-3', narrow ? 'px-1.5' : 'px-2')}
      >
        {sections.map((section) =>
          section.label ? (
            <NavGroup
              key={section.label}
              section={section}
              pathname={pathname}
              collapsed={collapsed.includes(section.label)}
              onToggle={() => toggle(section.label)}
              onNavigate={onNavigate}
              narrow={narrow}
            />
          ) : (
            <ul key={section.key ?? 'flat'} className="space-y-0.5">
              {section.items.map((item) => (
                <NavItem key={item.to} item={item} onNavigate={onNavigate} narrow={narrow} />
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

function NavGroup({ section, pathname, collapsed, onToggle, onNavigate, narrow }) {
  const holdsCurrent = section.items.some((item) => holdsPage(item, pathname));
  const open = holdsCurrent || !collapsed;
  const panelId = `nav-${section.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  /*
   * Narrow: the heading becomes a rule and every item stays visible.
   *
   * Hiding links behind a heading nobody can read would make the narrow rail
   * a worse navigation rather than a smaller one, and the group's open state
   * is a preference about labels, not about reaching a screen.
   */
  if (narrow) {
    return (
      <div className="mb-2">
        <hr className="mx-1 mb-2 border-shell-line first:hidden" aria-hidden="true" />
        <ul className="space-y-0.5">
          {section.items.map((item) => (
            <NavItem key={item.to} item={item} onNavigate={onNavigate} narrow />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-shell-muted hover:bg-shell-hover hover:text-shell-fg"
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

function NavItem({ item, onNavigate, narrow = false }) {
  const badge = item.badge != null && item.badge > 0 ? item.badge : null;

  return (
    <li>
      <NavLink
        to={item.to}
        end={item.end}
        onClick={onNavigate}
        title={narrow ? item.label : undefined}
        className={({ isActive }) =>
          clsx(
            'relative flex items-center rounded-sm text-sm',
            narrow ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-2.5 py-2',
            isActive
              ? 'bg-shell-active font-medium text-shell-active-fg'
              : 'text-shell-muted hover:bg-shell-hover hover:text-shell-fg',
          )
        }
      >
        {item.icon && <item.icon className="size-4 shrink-0" aria-hidden="true" />}
        {narrow ? (
          <>
            <span className="sr-only">{item.label}</span>
            {/*
              A count has no room here, so it becomes a dot. The number is
              still on the screen the link leads to; what the rail owes a
              narrow viewer is "there is something here", not how much.
            */}
            {badge && (
              <span
                className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-status-danger"
                aria-hidden="true"
              />
            )}
          </>
        ) : (
          <>
            <span className="truncate">{item.label}</span>
            {badge && (
              <span className="ml-auto rounded-sm bg-status-danger px-1.5 text-xs font-medium text-white tabular-nums">
                {badge}
              </span>
            )}
          </>
        )}
      </NavLink>
    </li>
  );
}

export default SideNav;
