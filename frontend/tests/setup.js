import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => {
  cleanup();
});

/*
 * What React Flow needs and jsdom does not have.
 *
 * The manual's charts are a React Flow canvas, and the library measures its
 * container before it draws: without these it throws on mount and every test
 * that opens a chart fails for a reason that has nothing to do with the
 * product. Sizes are stubs — the layout itself is dagre's, tested on its own,
 * and checked for real in `npm run drive:manual`.
 */
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (!globalThis.DOMMatrixReadOnly) {
  globalThis.DOMMatrixReadOnly = class {
    constructor(transform) {
      const [x = 0, y = 0] = String(transform ?? '')
        .match(/matrix\(([^)]+)\)/)?.[1]
        ?.split(',')
        .slice(4)
        .map(Number) ?? [0, 0];
      this.m22 = 1;
      this.m41 = x;
      this.m42 = y;
    }
  };
}

if (!globalThis.SVGElement.prototype.getBBox) {
  globalThis.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
}
