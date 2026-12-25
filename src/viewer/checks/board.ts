// From results to verdicts: what the page may claim about each item, sprint and milestone.
//
// A sprint's recorded status is not proof, so it never makes anything pass here. Only results do.
import {evidenceFor} from './evidence.ts';
import {waitingFor, type Plan, type Sprint} from './plan.ts';

/** One check's result, wherever it ran. */
export type Result = {
  readonly state: 'waiting' | 'running' | 'pass' | 'fail';
  readonly detail: string;
};

/** What `tools/checks/host.ts` reports: everything a browser cannot run. */
export type HostReport = {
  readonly state: 'running' | 'done';
  /** True when a source file changed after this run began, so the results describe older code. */
  readonly stale: boolean;
  readonly commit: string;
  readonly runtime: string;
  /** The cross-runtime rows as Bun computes them, for the page to compare its own with. */
  readonly rows: Readonly<Record<string, string>>;
  readonly gates: Readonly<Record<string, Result>>;
  readonly tests: Readonly<Record<string, Result>>;
};

export type Results = {
  readonly page: Readonly<Record<string, Result>>;
  /** Null when the host runner cannot be reached. */
  readonly host: HostReport | null;
};

/**
 * `untested` means something should have shown this and nothing did. `record` means the item is a
 * written document, which only a reader can judge. `planned` means the sprint has not been started.
 */
export type Verdict = 'pass' | 'fail' | 'running' | 'untested' | 'record' | 'planned';

export type Line = {readonly name: string; readonly verdict: Verdict; readonly detail: string};
export type ItemView = {readonly text: string; readonly verdict: Verdict; readonly lines: readonly Line[]; readonly limit: string | null};
export type SprintView = {readonly sprint: Sprint; readonly verdict: Verdict; readonly note: string; readonly items: readonly ItemView[]};
export type MilestoneView = {readonly id: string; readonly verdict: Verdict; readonly note: string; readonly sprints: readonly SprintView[]};

function line(name: string, result: Result | undefined, missing: string): Line {
  if (result === undefined) return {name, verdict: 'untested', detail: missing};
  return {name, verdict: result.state === 'waiting' ? 'running' : result.state, detail: result.detail};
}

/** The worst news wins; `record` only shows when nothing else does. */
function combine(verdicts: readonly Verdict[]): Verdict {
  for (const verdict of ['fail', 'running', 'untested', 'planned', 'pass', 'record'] as const) {
    if (verdicts.includes(verdict)) return verdict;
  }
  return 'untested';
}

function viewItem(sprint: Sprint, text: string, results: Results): ItemView {
  const evidence = evidenceFor(sprint.id, text);
  if (evidence === undefined) {
    return sprint.state === 'not started'
      ? {text, verdict: 'planned', lines: [], limit: null}
      : {text, verdict: 'untested', lines: [], limit: 'nothing is named in evidence.ts as proof of this item'};
  }
  const missing = results.host === null ? 'the host checks are not running; start with bun run dev' : 'gave no result';
  const lines = [
    ...(evidence.page ?? []).map(id => line(`page: ${id}`, results.page[id], 'no such check')),
    ...(evidence.gates ?? []).map(id => line(`bun: ${id}`, results.host?.gates[id], missing)),
    ...(evidence.tests ?? []).map(file => line(file, results.host?.tests[file], missing)),
  ];
  const verdict = lines.length === 0 ? 'record' : combine(lines.map(entry => entry.verdict));
  return {text, verdict, lines, limit: evidence.limit ?? null};
}

function viewSprint(plan: Plan, sprint: Sprint, results: Results): SprintView {
  const items = sprint.items.map(text => viewItem(sprint, text, results));
  const passed = items.filter(item => item.verdict === 'pass').length;
  const records = items.filter(item => item.verdict === 'record').length;
  const waiting = waitingFor(plan, sprint);
  const note =
    sprint.state === 'not started'
      ? waiting.length === 0
        ? 'ready to start'
        : `waits for ${waiting.join(', ')}`
      : `${passed}/${items.length} tested${records === 0 ? '' : `, ${records} to read`}`;
  return {sprint, verdict: combine(items.map(item => item.verdict)), note, items};
}

export function buildBoard(plan: Plan, results: Results): MilestoneView[] {
  return plan.milestones.map(milestone => {
    const sprints = milestone.sprints.map(sprint => viewSprint(plan, sprint, results));
    const passed = sprints.filter(view => view.verdict === 'pass' && view.sprint.state === 'complete').length;
    return {
      id: milestone.id,
      verdict: combine(sprints.map(view => view.verdict)),
      note: `${passed}/${sprints.length} sprints pass`,
      sprints,
    };
  });
}
