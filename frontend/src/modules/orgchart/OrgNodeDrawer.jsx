import clsx from 'clsx';
import { CornerDownRight, ExternalLink } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Badge, Button, Drawer } from '../../components/ui/index.js';
import { styleFor } from './nodeStyles.js';
import { actionsFor } from './nodeActions.js';

/**
 * What one node is, and what can be done to it.
 *
 * A drawer rather than a panel inside the node, because a node on a canvas has
 * to stay small enough that twenty of them fit — everything interesting about a
 * bus would not fit in a box the size of a bus node, and growing the box to fit
 * it is how the old indented view ended up several thousand pixels tall.
 *
 * It is deliberately thin. It does not fetch the record: the chart already
 * carries a label, a caption, a count and a status, which is what somebody
 * wants when they click a box. The forms behind the actions fetch what they
 * need when they open, so the common case — glance at a node, close it — costs
 * no request at all.
 */

/** Statuses worth a coloured badge rather than plain text. */
const TONE = {
  WARNING: 'warn',
  OVER_CAPACITY: 'danger',
  OVER_CAPACITY_: 'danger',
  INACTIVE: 'idle',
  SUSPENDED: 'danger',
  TRUNCATED: 'warn',
  ACTIVE: 'ok',
  AVAILABLE: 'ok',
};

/** `OVER_CAPACITY` reads badly in a badge; the rest are already words. */
const STATUS_LABEL = {
  OVER_CAPACITY: 'Over capacity',
  WARNING: 'Needs attention',
  TRUNCATED: 'Showing the first 500',
};

export function OrgNodeDrawer({ node, trail, can, isOpen, onAction, onOpenBranch, onClose }) {
  const navigate = useNavigate();

  if (!node) return null;

  const style = styleFor(node.kind);
  const Icon = style.icon;
  const actions = actionsFor(node, can);
  const hasBranch = node.children?.length > 0 || node.hasChildren;

  // Everything above this node, so the drawer says where it sits. The node
  // itself is the last entry and is the drawer's own title.
  const above = (trail ?? []).slice(0, -1);

  return (
    <Drawer
      open
      onClose={onClose}
      title={node.label}
      description={style.label}
      size="sm"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <span className={clsx('grid size-10 shrink-0 place-items-center rounded-lg shadow-sm', style.solid)}>
            <Icon className="size-5" aria-hidden="true" />
          </span>

          <div className="min-w-0 flex-1">
            {node.caption && (
              <p className="text-sm text-gray-700 dark:text-gray-200">{node.caption}</p>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {node.status && (
                <Badge tone={TONE[node.status] ?? 'info'}>
                  {STATUS_LABEL[node.status] ?? titleCase(node.status)}
                </Badge>
              )}
              {node.total !== null && node.total !== undefined && (
                <Badge tone="info">{node.total} inside</Badge>
              )}
            </div>
          </div>
        </div>

        {above.length > 0 && (
          <section>
            <Heading>Where this sits</Heading>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {above.map((step) => step.label).join(' › ')}
            </p>
          </section>
        )}

        {(hasBranch || node.href) && (
          <section className="space-y-2">
            <Heading>Go to</Heading>

            {hasBranch && (
              <Button
                variant="secondary"
                className="w-full justify-start"
                icon={CornerDownRight}
                onClick={() => onOpenBranch?.(node)}
              >
                {isOpen ? 'Show this branch on the canvas' : 'Open this branch on the canvas'}
              </Button>
            )}

            {/*
              * The record's own screen. The canvas is better for structure and
              * a list is better for forty rows of one kind, so the chart offers
              * the way out rather than pretending it replaces them.
              */}
            {node.href && (
              <Button
                variant="outline"
                className="w-full justify-start"
                icon={ExternalLink}
                onClick={() => navigate(node.href)}
              >
                Open the full record
              </Button>
            )}
          </section>
        )}

        {actions.length > 0 && (
          <section className="space-y-2">
            <Heading>Actions</Heading>
            {actions.map((action) => {
              const ActionGlyph = action.icon;
              return (
                <Button
                  key={action.id}
                  variant={action.primary ? 'primary' : 'secondary'}
                  className="w-full justify-start"
                  icon={ActionGlyph}
                  onClick={() => onAction?.(action.id, node)}
                >
                  {action.label}
                </Button>
              );
            })}
          </section>
        )}

        {actions.length === 0 && !hasBranch && !node.href && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Nothing to do on this one — it is here to show where things sit.
          </p>
        )}
      </div>
    </Drawer>
  );
}

function Heading({ children }) {
  return (
    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
      {children}
    </h3>
  );
}

const titleCase = (value) =>
  String(value)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

export default OrgNodeDrawer;
