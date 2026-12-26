# UI

The visual language follows `soft-tracker`'s `UI_GUIDELINES.md`
(`E:\soft_tracker\soft-tracker-frontend\UI_GUIDELINES.md`). That document is the
source; this one records what was adopted, what was deliberately not, and why —
so a future change can tell a decision from an oversight.

Implementation: `frontend/src/styles/index.css` (tokens), `frontend/src/components/ui/`
(the kit), `frontend/src/layouts/` (the shells).

## The one rule

**Screens do not style themselves.** Every screen imports from
`components/ui/index.js`. That is why this restyle touched thirteen components
and four shells rather than thirty-one screens, and it is why the next one will
too. A screen reaching for a raw colour is how the product drifts.

## Adopted

| | |
|---|---|
| **Primary** | `#6690F4` periwinkle, hover `#4076F2` — the `brand-*` ramp |
| **Surfaces** | page `#f5f5f5`, cards `bg-white rounded border border-gray-200 shadow-sm` |
| **Radii** | `rounded-sm` (2px) for inputs and badges, `rounded` (4px) for cards and buttons. Nothing is pill-shaped except a status dot |
| **Inputs** | the notched label — sitting *on* the border at top-left, never below, never to the right, never replaced by a placeholder |
| **Tables** | `gray-100` sticky heading, `UPPERCASE TRACKING-WIDER` labels, white / `gray-50` zebra, `brand-50` hover |
| **Badges** | `rounded-sm`, Title Case, never a raw enum |
| **Empty values** | an em dash, never a blank cell |
| **Stat cards** | uppercase letter-spaced label, `text-2xl` value, toned icon chip |
| **Drawers** | forms and detail panels slide in from the right, leaving the list behind them visible |
| **Modals** | kept for confirmations and one-time handovers — small, centred, read-and-dismiss |
| **Tables** | search, three-state sorting, refresh, truncation with a hover tooltip |
| **Scrollbars** | 4px, cyan-to-emerald gradient thumb |
| **Icons** | Lucide only, `aria-hidden` when decorative |
| **Dark mode** | class-based on `<html>`, toggled and persisted |

## Deliberately not adopted

Three departures. Each is a product constraint, not a preference.

**The crew interface keeps its large targets.** The reference's compact scale —
`text-xs` labels, ~26px controls — is right for a desk. A caretaker marks
children aboard a moving bus, one-handed, sometimes in gloves; `CLAUDE.md`
requires that interface to minimise interaction, and a 26px control is not
something you hit reliably over a speed bump. `/crew/*` carries `.crew-scale`
(`index.css`), which restores 48px minimums and `text-base`. It takes the
colours, the chrome and dark mode; it does not take the density.

**The status palette is ours, not the reference's chart palette.** Status here
means a child boarded, a bus is off route, an emergency is open. Those colours
are tuned to be legible on a phone in daylight, and `status-*` is paired with a
label and an icon on every screen — a parent checking whether their child got on
cannot be asked to tell amber from green, and roughly one man in twelve cannot.
The reference's `CHART_COLORS` are adopted separately as `chart-1..8`, for
charts only.

**Tables keep prev/next pagination.** The reference requires infinite scroll.
Ours paginate, the API already returns `total`/`page`/`limit`, and the office
staff who read these lists read them by page. The *look* is adopted in full; the
mechanism is not. Revisit when a list gets long enough that paging through it is
the slow part.

## Drawers versus modals

A form or a detail panel is a **drawer**: it slides in from the right and leaves
the list behind it visible, so an administrator editing a bus can still see the
fleet they are editing it against, and a long form has room without becoming a
scrolling box floating in the middle of the screen.

A **confirmation** stays a modal. The reference is explicit that those are `sm`
or `md` and centred, and the shape is the point — a destructive action should
interrupt, not slide in beside the thing it is about to destroy. The one-time
password handover stays a modal for the same reason: it must be read and
dismissed, not left open at the edge of the screen.

`Drawer` is built on a portal rather than the native `<dialog>` the modals use.
`<dialog>` gives focus trapping and inertness for free, but it centres itself in
the top layer and cannot be slid in from an edge without fighting the browser's
own positioning. So the three things it was providing are implemented
deliberately: Escape bound on the document (so it works before anything inside
is focused), focus moved in on open and **returned on close** (without the
second half, closing drops a keyboard user at the top of the page), and a
*counted* scroll lock, because drawers stack and the last to unmount must not
unlock the page while another is open.

## Navigation

**A left rail, grouped, with each group a dropdown.** Logo and portal name at
the top, a rule under them, then the groups the route table already declares.
`components/layout/SideNav.jsx` is the only implementation: the fixed rail on a
wide screen and the drawer that replaces it on a narrow one are the same
component, because a second copy is how the two drift apart. That is not
hypothetical — while the desk portals ran their links across the top, the row
and the phone drawer were written twice and only the drawer kept the groups.

The desk portals ran **across the top** until this change, on the argument that
a transport desk is about the content: a fleet table is wide, a live map wants
every pixel, and a rail spends a seventh of the screen on links somebody learns
in a day. That argument was right at six links and wrong at seventeen — the row
had to scroll sideways behind two chevrons, so the navigation was taking the
width *and* hiding itself. A rail costs a fixed 256px instead of a scroll and
still leaves `max-w-[1400px]` of content beside it on the 1360px screens these
portals are used on.

| | |
|---|---|
| **Groups** | Open by default. A collapsed group is a choice the viewer made, kept in `localStorage` (`navGroups.js`), never a state they must undo each visit |
| **The current page** | Its group opens whatever the preference says — arriving somewhere whose own entry is hidden loses the viewer's place |
| **Flat lists** | A section with no `label` renders without a dropdown. Eight destinations do not need grouping, and a dropdown over a list that short only hides it |
| **Breakpoint** | Rail from `lg`; below that the same component is a drawer (desk) or the bottom bar stays (parent) |
| **Sign out** | At the foot of the rail, and in the header only where there is no rail. Exactly one is rendered at any width |

**The crew keeps bottom navigation.** Four destinations, within thumb reach, on
a moving bus — the same `CLAUDE.md` constraint that gives `/crew/*` its large
targets. A rail is a desk pattern and `CrewLayout` is not a desk.

**The parent keeps bottom navigation below `lg`.** Most parents open this on a
phone, twice a day, to answer one question. The rail is what a parent on a
laptop gets instead of the eight-link row that used to run across the header.

## Tables

**One container, four bands.** A list is one object, and its controls belong to
it:

```
┌─────────────────────────────────────────────┐
│ [search]              [Add] [refresh]       │  toolbar
├─────────────────────────────────────────────┤
│ ▣ Fleet 8 │ ✓ Available 8 │ ⚲ Seats 300     │  summary
├─────────────────────────────────────────────┤
│ BUS ⇅   REGISTRATION ⇅   ROUTE   STATUS     │  heading
├─────────────────────────────────────────────┤
│ BUS-001  MH-24-AB-1001   …       Available  │  rows
│ BUS-002  MH-24-AB-1002   …       Available  │
├─────────────────────────────────────────────┤
│ Showing 8 of 8                     1/2 ‹ ›  │  footer
└─────────────────────────────────────────────┘
```

A search box floating on the page background, a separate bordered strip of
totals and then a third box of rows reads as three unrelated things that happen
to be stacked. The create action goes in the toolbar rather than the page
header, because it acts on the list.

The summary band is one line per figure — icon, label, value, count — divided by
vertical rules. It is not a filter; it is the shape of the data, the totals that
answer "what is in here" before a single row is read.

Beyond that: a search box, **three-state sorting** (`name` → `-name` →
unsorted, which is what a third click should do), a refresh control, and
`title` on every truncated cell so a clipped value is still reachable.

Sorting is **server-side**. The repositories allowlist which fields may be
sorted — an unchecked `sort` lets a caller order by a field they cannot read and
infer its values from the ordering — so a column opts in with `sortKey` and the
table reports intent rather than reordering rows it has. `aria-sort` announces
the direction, which an arrow glyph alone does not.

## Dark mode

Toggled on `<html>`, per the reference's §12 — the OS preference is the starting
point, not the authority. A caretaker on a 06:30 winter run and a parent checking
at 22:00 are both in the dark and may want the opposite of whatever their phone
decided.

Two implementation details worth keeping:

- **A blocking script in `index.html` applies the saved theme before first
  paint.** Without it every dark-mode load flashes white for as long as React
  takes to boot, which on a phone on a weak connection is long enough to be
  unpleasant. It duplicates `resolveInitialTheme()` from `hooks/useTheme.js` —
  keep the two in step.
- **`colorScheme` is set alongside the class**, so native scrollbars and form
  controls follow. Without it they stay light on a dark page.
- **`<option>` colours are stated explicitly** in `index.css`. A `<select>` draws
  its own popup and the browser paints option rows from the *select's*
  background — which is transparent here, because the notched shell owns the
  fill. In light mode the fallback is white and nobody notices; in dark mode the
  list came out dark-on-dark and was unreadable. `color-scheme` alone does not
  fix it once a page sets its own background.

The OS preference is followed only while the user has made no choice of their
own. Once they have, a system change must not override it — that is the
difference between a preference and a default.

### Verifying it

`npm run drive:theme` is the only thing that catches a dark-mode regression.
Dark mode is the one change that can make a screen unreadable without breaking
anything a test would notice: the markup is identical, the API is identical,
every assertion still passes, and the text is grey on grey.

So the driver measures the **contrast ratio** of every text node against the
surface actually painted behind it, and fails below WCAG AA — 4.5:1 for normal
text, 3:1 for large. That is what catches a `text-gray-600` that was never given
a dark counterpart. It also checks the toggle persists across a reload, because
a theme that resets on refresh is worse than no theme.

All ten desk screens currently clear AA.

## Changing a colour

1. Tokens live in `@theme` in `frontend/src/styles/index.css`. Nothing else
   declares a colour.
2. Add the `dark:` counterpart in the same change. `drive:theme` will fail if
   you do not.
3. Status colours are safety-relevant. Changing one is a product decision, and
   it must stay paired with its label and icon.
