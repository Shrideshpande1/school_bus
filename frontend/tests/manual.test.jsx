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

  /*
   * Stage names are addressed by position, not by text. Two of them contain
   * the word "bus", which is the sort of thing that makes a by-name query pass
   * today and match two elements the day somebody adds a ninth stage.
   */
  const openJourney = async () => {
    const user = renderPage();
    await user.click(
      screen.getByRole('button', { name: new RegExp(MANUAL[0].question.slice(0, 24), 'i') }),
    );
    return { user, tabs: () => screen.getAllByRole('tab') };
  };

  it('opens the first stage, and walks to the next one', async () => {
    const { user, tabs } = await openJourney();
    const [first, second] = JOURNEY.stages;

    expect(tabs()).toHaveLength(JOURNEY.stages.length);
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(first.done)).toBeVisible();

    await user.click(screen.getByRole('button', { name: new RegExp(`Next: ${second.short}`, 'i') }));

    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(second.done)).toBeVisible();
  });

  it('opens a stage pressed out of order', async () => {
    const { user, tabs } = await openJourney();

    const at = JOURNEY.stages.findIndex((stage) => stage.id === 'trips');
    const trips = JOURNEY.stages[at];
    await user.click(tabs()[at]);

    expect(tabs()[at]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(trips.title)).toBeVisible();
    expect(screen.getByText(trips.skip)).toBeVisible();
    expect(screen.getByText(trips.steps[1].label)).toBeVisible();
  });

  it('walks the stages with the arrow keys', async () => {
    const { user, tabs } = await openJourney();

    tabs()[0].focus();
    await user.keyboard('{ArrowRight}');
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{End}');
    expect(tabs()[JOURNEY.stages.length - 1]).toHaveAttribute('aria-selected', 'true');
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

  it('says so when a search matches nothing', async () => {
    const user = renderPage();
    await user.type(screen.getByLabelText(/search the manual/i), 'zzzzqqq');
    expect(screen.getByText(/nothing matches that/i)).toBeInTheDocument();
  });
});
