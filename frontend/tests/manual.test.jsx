/**
 * The manual.
 *
 * Prose is the one kind of code nothing else checks. A component that calls a
 * function that no longer exists fails to build; a sentence that describes a
 * screen that no longer exists reads perfectly and is simply wrong, and the
 * only person who finds out is somebody already lost enough to be reading the
 * manual.
 *
 * So the tests here are mostly about keeping the content honest rather than
 * about rendering. The one that earns its place is the link check: every
 * `to` in the content is resolved against the paths the router actually
 * registers, so renaming a screen breaks the suite on the same commit.
 */
import { describe, it, expect } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import { MANUAL } from '../src/modules/manual/manualContent.js';
import { JOURNEY } from '../src/modules/manual/journey.js';
import { ManualPage } from '../src/modules/manual/ManualPage.jsx';
import { deriveEdges, journeyToCharts, toGraph } from '../src/modules/manual/flowGraph.js';
import { router } from '../src/router/index.jsx';

/** Every path the router serves, as a full path from the root. */
const registeredPaths = () => {
  const found = new Set();

  const walk = (routes, prefix) => {
    for (const route of routes ?? []) {
      let here = prefix;

      if (route.path) {
        here =
          route.path === '/'
            ? '/'
            : `${prefix === '/' ? '' : prefix}/${route.path.replace(/^\//, '')}`;
        found.add(here);
      }

      walk(route.children, here);
    }
  };

  walk(router.routes, '');
  return found;
};

/** Every link the content points at, with the place it came from. */
const contentLinks = () =>
  MANUAL.flatMap((entry) => [
    ...entry.steps.filter((s) => s.to).map((s) => [`${entry.id} step`, s.to]),
    ...(entry.gotchas ?? []).filter((g) => g.to).map((g) => [`${entry.id} gotcha`, g.to]),
    ...(entry.flow?.nodes ?? []).filter((n) => n.to).map((n) => [`${entry.id} node ${n.id}`, n.to]),
    ...(entry.journey?.stages ?? []).flatMap((stage) => [
      ...(stage.where ? [[`journey ${stage.id} where`, stage.where.to]] : []),
      ...stage.steps.filter((s) => s.to).map((s) => [`journey ${stage.id} step`, s.to]),
      ...stage.rules.filter((r) => r.to).map((r) => [`journey ${stage.id} rule`, r.to]),
    ]),
  ]);

const renderPage = () => {
  render(
    <MemoryRouter initialEntries={['/manual']}>
      <ManualPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
};

describe('the manual’s content', () => {
  it('is ten questions, each with steps and something drawn', () => {
    expect(MANUAL).toHaveLength(10);

    for (const entry of MANUAL) {
      expect(entry.question, `${entry.id} has a question`).toBeTruthy();
      expect(entry.summary, `${entry.id} has a summary`).toBeTruthy();
      expect(entry.answer.length, `${entry.id} has prose`).toBeGreaterThan(0);
      expect(entry.steps.length, `${entry.id} has steps`).toBeGreaterThan(0);
      // One question is walked rather than read, and carries a journey in
      // place of a chart. Exactly one of the two, never neither.
      const drawn = (entry.flow?.nodes?.length ?? 0) + (entry.journey?.stages?.length ?? 0);
      expect(drawn, `${entry.id} draws something`).toBeGreaterThan(0);
      expect(Boolean(entry.flow) && Boolean(entry.journey), `${entry.id} has only one`).toBe(false);
    }
  });

  it('uses each id once, because the id is the anchor', () => {
    const ids = MANUAL.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  /*
   * The test this file exists for. A manual whose links rot is worse than no
   * manual: it sends somebody who is already stuck to a 404.
   */
  it('only links at screens the router serves', () => {
    const paths = registeredPaths();

    for (const [where, to] of contentLinks()) {
      const path = to.split('#')[0].split('?')[0];
      expect(paths.has(path), `${where} links at ${path}, which no route serves`).toBe(true);
    }
  });

  it('only links at manual anchors that exist', () => {
    const ids = new Set(MANUAL.map((entry) => entry.id));

    for (const [where, to] of contentLinks()) {
      const [path, hash] = to.split('#');
      if (path !== '/manual' || !hash) continue;
      expect(ids.has(hash), `${where} points at #${hash}, which is not a question`).toBe(true);
    }
  });

  it('never sends a branch to a step that is not in the same flow', () => {
    for (const entry of MANUAL.filter((e) => e.flow)) {
      const ids = new Set(entry.flow.nodes.map((node) => node.id));

      for (const node of entry.flow.nodes) {
        for (const branch of node.branches ?? []) {
          expect(
            ids.has(branch.goto),
            `${entry.id}: “${branch.label}” leads to ${branch.goto}, which is not in this flow`,
          ).toBe(true);
        }
      }
    }
  });

  it('gives every decision at least two answers', () => {
    for (const entry of MANUAL.filter((e) => e.flow)) {
      for (const node of entry.flow.nodes.filter((n) => n.kind === 'decision')) {
        expect(node.branches?.length ?? 0, `${entry.id} ${node.id}`).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

/*
 * The journey is the first question, and the one somebody opens when they are
 * lost. It has to be complete in a way prose does not: a stage with no
 * finishing test leaves a reader unsure whether to move on, which is the exact
 * failure it was written to prevent.
 */
describe('the setup journey', () => {
  it('gives every stage its steps, its rules and a finishing test', () => {
    expect(JOURNEY.stages.length).toBeGreaterThan(1);

    for (const stage of JOURNEY.stages) {
      expect(stage.short, `${stage.id} has a short name`).toBeTruthy();
      expect(stage.title, `${stage.id} has a title`).toBeTruthy();
      expect(stage.why, `${stage.id} says why it exists`).toBeTruthy();
      expect(stage.steps.length, `${stage.id} has steps`).toBeGreaterThan(0);
      expect(stage.rules.length, `${stage.id} has rules`).toBeGreaterThan(0);
      expect(stage.done, `${stage.id} says how to tell it is finished`).toBeTruthy();
    }
  });

  it('marks every stage but the last as compulsory, and names the consequence', () => {
    for (const stage of JOURNEY.stages.filter((s) => s.required)) {
      expect(stage.skip, `${stage.id} says what breaks if it is skipped`).toBeTruthy();
    }
  });

  it('uses each stage id once', () => {
    const ids = JOURNEY.stages.map((stage) => stage.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('writes every rule as either a must or a what-if', () => {
    for (const stage of JOURNEY.stages) {
      for (const rule of stage.rules) {
        if (rule.kind === 'must') expect(rule.text).toBeTruthy();
        else {
          expect(rule.kind, `${stage.id} rule kind`).toBe('whatif');
          expect(rule.q && rule.a, `${stage.id} what-if has a question and an answer`).toBeTruthy();
        }
      }
    }
  });

});

/*
 * The charts, as graphs.
 *
 * The content is authored as an ordered list of boxes; the arrows between them
 * are derived. That is what keeps the drawing and the words the same thing —
 * and it is also the part that can silently go wrong, by stranding a box with
 * nothing pointing at it, which on screen simply looks like a chart with a
 * piece floating beside it.
 */
describe('the charts', () => {
  it('derives a spine, with the side branches rejoining it', () => {
    for (const entry of MANUAL.filter((e) => e.flow)) {
      const nodes = entry.flow.nodes;
      const edges = deriveEdges(nodes);
      const ids = new Set(nodes.map((n) => n.id));

      for (const edge of edges) {
        expect(ids.has(edge.from) && ids.has(edge.to), `${entry.id}: ${edge.from}→${edge.to}`).toBe(
          true,
        );
      }

      // Everything but the first box is pointed at by something. A box nobody
      // reaches is a box the reader never gets to.
      const reached = new Set(edges.map((edge) => edge.to));
      for (const node of nodes.slice(1)) {
        expect(reached.has(node.id), `${entry.id}: nothing leads to ${node.id}`).toBe(true);
      }

      // And everything but the end leads somewhere.
      const leads = new Set(edges.map((edge) => edge.from));
      for (const node of nodes.filter((n) => n.kind !== 'end')) {
        expect(leads.has(node.id), `${entry.id}: ${node.id} leads nowhere`).toBe(true);
      }
    }
  });

  it('turns every answer of a decision into a labelled arrow', () => {
    const entry = MANUAL.find((e) => e.id === 'create-a-trip');
    const edges = deriveEdges(entry.flow.nodes);

    for (const node of entry.flow.nodes.filter((n) => n.kind === 'decision')) {
      for (const branch of node.branches) {
        expect(
          edges.some((e) => e.from === node.id && e.to === branch.goto && e.label === branch.label),
        ).toBe(true);
      }
    }
  });

  /*
   * The setup is nine charts, not one. The overview is a line of doors; each
   * stage is a straight spine with its exceptions to the side. What is worth
   * testing is that no content fell between the two levels, and that no door
   * leads to a chart that is not there.
   */
  it('splits the setup into an overview and one chart per stage', () => {
    const { root, charts, order } = journeyToCharts(JOURNEY);

    expect(order).toEqual(JOURNEY.stages.map((stage) => stage.id));
    // A box per stage, plus the two ends.
    expect(root.nodes).toHaveLength(JOURNEY.stages.length + 2);

    const doors = root.nodes.filter((node) => node.drill);
    expect(doors).toHaveLength(JOURNEY.stages.length);
    for (const door of doors) {
      expect(charts[door.drill], `${door.drill} has a chart behind it`).toBeTruthy();
    }

    // The overview is a single line: every box leads to the next, nothing
    // hangs off it.
    const ids = new Set(root.nodes.map((node) => node.id));
    expect(root.edges).toHaveLength(root.nodes.length - 1);
    for (const edge of root.edges) {
      expect(ids.has(edge.from) && ids.has(edge.to)).toBe(true);
      expect(edge.aside).toBeUndefined();
    }
  });

  it('keeps every step and every rule, one level down', () => {
    const { charts } = journeyToCharts(JOURNEY);

    for (const stage of JOURNEY.stages) {
      const chart = charts[stage.id];
      const text = chart.nodes.map((node) => `${node.label} ${node.detail ?? ''}`).join(' ');

      for (const step of stage.steps) {
        expect(text, `${stage.id} keeps “${step.label}”`).toContain(step.label);
      }
      for (const rule of stage.rules) {
        expect(text, `${stage.id} keeps its rule`).toContain(rule.text ?? rule.q);
      }
      expect(text).toContain(stage.done);
      if (stage.skip) expect(text).toContain(stage.skip);
    }
  });

  it('runs a straight spine through every stage, with the exceptions to one side', () => {
    const { charts } = journeyToCharts(JOURNEY);

    for (const stage of JOURNEY.stages) {
      const chart = charts[stage.id];
      const spine = chart.edges.filter((edge) => !edge.aside);

      // One click leads to the next, and the last leads to the finishing
      // test: a reader following the solid line cannot take a wrong turn.
      expect(spine).toHaveLength(stage.steps.length + 1);
      for (const edge of spine) {
        expect(spine.filter((other) => other.from === edge.from)).toHaveLength(1);
      }

      // Small enough to hold in the head. This is the number the whole split
      // exists to keep down.
      expect(chart.nodes.length, `${stage.id} is a chart somebody can follow`).toBeLessThan(20);

      const ids = new Set(chart.nodes.map((node) => node.id));
      const reached = new Set(chart.edges.map((edge) => edge.to));
      for (const edge of chart.edges) {
        expect(ids.has(edge.from) && ids.has(edge.to)).toBe(true);
      }
      for (const node of chart.nodes.slice(1)) {
        expect(reached.has(node.id), `${stage.id}: nothing leads to ${node.id}`).toBe(true);
      }
    }
  });

  it('lays every box out somewhere of its own', () => {
    const book = journeyToCharts(JOURNEY);
    const every = [
      ...MANUAL.filter((e) => e.flow).map((e) => e.flow),
      book.root,
      ...book.order.map((id) => book.charts[id]),
    ];

    for (const flow of every) {
      const { nodes, edges } = toGraph(flow);

      expect(nodes).toHaveLength(flow.nodes.length);
      expect(edges.length).toBeGreaterThan(0);

      const places = new Set(nodes.map((n) => `${Math.round(n.position.x)},${Math.round(n.position.y)}`));
      expect(places.size, `${flow.title}: two boxes share a position`).toBe(nodes.length);

      for (const node of nodes) {
        expect(Number.isFinite(node.position.x) && Number.isFinite(node.position.y)).toBe(true);
        expect(node.width, `${node.id} has a width`).toBeGreaterThan(0);
        expect(node.height, `${node.id} has a height`).toBeGreaterThan(0);
      }
    }
  });
});

describe('the manual page', () => {
  it('lists every question', () => {
    renderPage();
    for (const entry of MANUAL) {
      expect(screen.getByRole('button', { name: new RegExp(entry.question.slice(0, 24), 'i') }))
        .toBeInTheDocument();
    }
  });

  /*
   * Closed answers stay in the document — that is what lets the print
   * stylesheet open all ten, and what lets find-in-page reach them — so the
   * assertion is about visibility, not presence.
   */
  it('keeps an answer hidden until its question is opened', async () => {
    const user = renderPage();
    const [first] = MANUAL;

    const heading = screen.getByRole('button', {
      name: new RegExp(first.question.slice(0, 24), 'i'),
    });
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(first.steps[0].text)).not.toBeVisible();

    await user.click(heading);

    expect(heading).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(first.steps[0].text)).toBeVisible();
  });

  it('opens the question named in the URL', () => {
    render(
      <MemoryRouter initialEntries={['/manual#create-a-trip']}>
        <ManualPage />
      </MemoryRouter>,
    );

    const entry = MANUAL.find((e) => e.id === 'create-a-trip');
    const heading = screen.getByRole('button', {
      name: new RegExp(entry.question.slice(0, 24), 'i'),
    });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
  });

  it('narrows to the questions that match a search', async () => {
    const user = renderPage();
    const list = screen.getAllByRole('list')[0];

    await user.type(screen.getByLabelText(/search the manual/i), 'breakdown');

    const headings = within(list).getAllByRole('button', { expanded: false });
    expect(headings.length).toBeLessThan(MANUAL.length);
    expect(headings.length).toBeGreaterThan(0);
  });

  /*
   * The paper copy. Opening the sections is JavaScript rather than a print
   * stylesheet, because preflight hides `[hidden]` with `!important` from the
   * first cascade layer and nothing written later can beat it — so this is the
   * only thing standing between a reader and a printout missing nine of its
   * ten answers.
   */
  it('opens every question before the browser prints', () => {
    renderPage();

    expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);

    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });

    expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(MANUAL.length);
  });

  /*
   * The canvas cannot be asserted on in jsdom — React Flow draws into a
   * container it measures, and jsdom measures everything as zero. What is
   * checked here is the copy that prints, which is rendered from the same flow
   * definition: if the chart has the stages in it, so has the drawing.
   */
  it('draws the setup chart under the first question', async () => {
    const user = renderPage();
    const [first] = MANUAL;

    await user.click(
      screen.getByRole('button', { name: new RegExp(first.question.slice(0, 24), 'i') }),
    );

    for (const stage of JOURNEY.stages) {
      expect(screen.getAllByText(stage.title).length, `${stage.id} is on the chart`).toBeGreaterThan(
        0,
      );
    }
    expect(screen.getAllByText(JOURNEY.stages[6].skip).length).toBeGreaterThan(0);
  });

  it('says so when a search matches nothing', async () => {
    const user = renderPage();
    await user.type(screen.getByLabelText(/search the manual/i), 'zzzzqqq');
    expect(screen.getByText(/nothing matches that/i)).toBeInTheDocument();
  });
});
