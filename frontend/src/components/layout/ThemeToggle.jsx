import { Moon, Sun } from 'lucide-react';

import { useTheme } from '../../hooks/useTheme.js';
import { IconButton } from '../ui/index.js';

/**
 * Light / dark switch.
 *
 * The label names what pressing it will *do*, not what the current state is —
 * "Switch to dark mode" rather than "Light mode". A toggle whose accessible
 * name describes its state leaves a screen-reader user guessing which way it
 * goes, and this one is announced on every screen in the product.
 */
export function ThemeToggle({ className, variant, size }) {
  const { isDark, toggle } = useTheme();

  return (
    <IconButton
      icon={isDark ? Sun : Moon}
      label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggle}
      variant={variant}
      size={size}
      className={className}
    />
  );
}

export default ThemeToggle;
