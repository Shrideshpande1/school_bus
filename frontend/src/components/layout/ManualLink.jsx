import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import { BookOpen } from 'lucide-react';

/**
 * The way into the manual, from anywhere.
 *
 * Every shell gets one, beside the bell, and it is the same component in all
 * three because the thing it opens is the same thing — only the path differs,
 * since the manual is registered inside each shell so that opening it never
 * throws somebody out of the portal they were working in.
 *
 * There is no permission gate. A driver who cannot find their trip and a
 * parent who cannot find their child's bus are exactly the people this page
 * was written for, and gating help behind a permission is how a product ends
 * up with documentation only the people who already understand it can read.
 */
export function ManualLink({ to = '/manual', buttonClassName, className }) {
  return (
    <NavLink
      to={to}
      title="Manual"
      aria-label="Manual"
      className={({ isActive }) =>
        clsx(
          'relative inline-flex size-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-brand-600',
          // The rail passes its own tokens; a page surface takes the default.
          buttonClassName ??
            'text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200',
          isActive && 'text-brand-600 dark:text-brand-400',
          className,
        )
      }
    >
      <BookOpen className="size-4" aria-hidden="true" />
    </NavLink>
  );
}

export default ManualLink;
