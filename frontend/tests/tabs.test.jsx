/**
 * The tab strip.
 *
 * Worth testing because it is the only custom widget in the kit that has to
 * implement a keyboard contract rather than inherit one. A native `<button>`
 * gets focus and activation for free; a tab strip has to move focus with the
 * arrow keys and keep exactly one tab in the tab order itself, and neither is
 * visible in a screenshot.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs } from '../src/components/ui/Tabs.jsx';

const TABS = [
  { value: 'drivers', label: 'Drivers' },
  { value: 'caretakers', label: 'Caretakers' },
  { value: 'teachers', label: 'Teachers' },
];

const setup = (value = 'drivers') => {
  const onChange = vi.fn();
  render(<Tabs tabs={TABS} value={value} onChange={onChange} label="Directories" panelId="panel" />);
  return { onChange, user: userEvent.setup() };
};

describe('Tabs', () => {
  it('marks only the selected tab as selected', () => {
    setup('caretakers');

    expect(screen.getByRole('tab', { name: 'Caretakers' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Drivers' })).toHaveAttribute('aria-selected', 'false');
  });

  /**
   * One stop in the tab order, not three. Otherwise a keyboard user has to tab
   * past every section of the screen to reach the content.
   */
  it('keeps only the selected tab in the tab order', () => {
    setup('drivers');

    expect(screen.getByRole('tab', { name: 'Drivers' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Teachers' })).toHaveAttribute('tabindex', '-1');
  });

  it('moves to the next tab on ArrowRight', async () => {
    const { onChange, user } = setup('drivers');

    await user.click(screen.getByRole('tab', { name: 'Drivers' }));
    onChange.mockClear();
    await user.keyboard('{ArrowRight}');

    expect(onChange).toHaveBeenCalledWith('caretakers');
  });

  it('wraps from the last tab to the first', async () => {
    const { onChange, user } = setup('teachers');

    await user.click(screen.getByRole('tab', { name: 'Teachers' }));
    onChange.mockClear();
    await user.keyboard('{ArrowRight}');

    expect(onChange).toHaveBeenCalledWith('drivers');
  });

  it('jumps to the ends with Home and End', async () => {
    const { onChange, user } = setup('caretakers');

    await user.click(screen.getByRole('tab', { name: 'Caretakers' }));
    onChange.mockClear();

    await user.keyboard('{End}');
    expect(onChange).toHaveBeenCalledWith('teachers');

    await user.keyboard('{Home}');
    expect(onChange).toHaveBeenCalledWith('drivers');
  });

  it('labels the strip and points each tab at the panel it controls', () => {
    setup();

    expect(screen.getByRole('tablist')).toHaveAccessibleName('Directories');
    expect(screen.getByRole('tab', { name: 'Drivers' })).toHaveAttribute('aria-controls', 'panel');
  });

  it('renders a count when one is given', () => {
    render(
      <Tabs
        tabs={[{ value: 'a', label: 'Drivers', count: 8 }]}
        value="a"
        onChange={() => {}}
        panelId="panel"
      />,
    );

    expect(screen.getByRole('tab', { name: /Drivers/ })).toHaveTextContent('8');
  });
});
