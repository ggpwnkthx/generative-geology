// The sprint plan, read from the files that own it.
//
// `sprints/README.md` owns the order, the milestones, the dependencies and the statuses; each sprint
// file owns its acceptance items. This module turns that text into data, so neither the terminal
// summary nor the page restates any of it. It is pure: the caller supplies the text.

export type SprintState = 'complete' | 'in progress' | 'not started';

export type Sprint = {
  /** Two digits, as the index writes it. */
  readonly id: string;
  readonly name: string;
  readonly milestone: string;
  readonly dependsOn: readonly string[];
  readonly state: SprintState;
  /** The acceptance items, as plain text. */
  readonly items: readonly string[];
};

export type Milestone = {readonly id: string; readonly sprints: readonly Sprint[]};

export type Plan = {
  readonly sprints: readonly Sprint[];
  readonly milestones: readonly Milestone[];
  /** Where the index and the sprint files disagree, or cannot be read. */
  readonly problems: readonly string[];
};

function stateOf(text: string): SprintState | null {
  if (text.startsWith('complete')) return 'complete';
  if (text.startsWith('in progress')) return 'in progress';
  if (text.startsWith('not started')) return 'not started';
  return null;
}

function plain(markdown: string): string {
  return markdown
    .replace(/\*\(BUILD_PLAN[^)]*\)\*/g, '')
    .replace(/[`*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.;])/g, '$1')
    .trim();
}

/**
 * The acceptance items of a sprint file.
 *
 * Most sprints list them as bullets. The milestone-exit sprints write one paragraph, "All … pass:
 * a; b; c.", whose parts are the items; a later paragraph says what is not proven and is no item.
 */
export function acceptanceItems(text: string): string[] {
  const section = /^## Acceptance\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? '';
  const bullets = section.split(/^- /m).slice(1).map(plain);
  if (bullets.length > 0) return bullets;
  const paragraph = plain(section.trim().split(/\n\s*\n/)[0] ?? '');
  const colon = paragraph.indexOf(':');
  if (colon === -1) return paragraph === '' ? [] : [paragraph];
  return paragraph
    .slice(colon + 1)
    .replace(/\.$/, '')
    .split(';')
    .map(part => part.trim())
    .filter(part => part !== '');
}

/** Reads the plan from the index and the sprint files, which are keyed by their file name. */
export function parsePlan(index: string, files: Readonly<Record<string, string>>): Plan {
  const sprints: Sprint[] = [];
  const problems: string[] = [];
  for (const line of index.split('\n')) {
    const cells = line.split('|').map(cell => cell.trim());
    const id = cells[1] ?? '';
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(cells[2] ?? '');
    if (cells.length !== 8 || !/^\d{2}$/.test(id) || link === null) continue;
    const milestone = cells[3] ?? '';
    const state = stateOf(cells[6] ?? '');
    if (state === null) problems.push(`sprint ${id}: the index has the unknown status "${cells[6]}"`);

    const text = files[link[2]!];
    if (text === undefined) {
      problems.push(`sprint ${id}: ${link[2]} is missing`);
    } else {
      const header = /\*\*Milestone:\*\* ([^·\n]+)/.exec(text)?.[1]?.trim().split(' ')[0];
      if (header !== milestone) problems.push(`sprint ${id}: milestone is ${milestone} in the index, ${header} in its file`);
      const own = stateOf(/\*\*Status:\*\* ([^·\n]+)/.exec(text)?.[1]?.trim() ?? '');
      if (own !== state) problems.push(`sprint ${id}: status is "${state}" in the index, "${own}" in its file`);
    }
    const items = text === undefined ? [] : acceptanceItems(text);
    if (items.length === 0) problems.push(`sprint ${id}: no acceptance items could be read`);
    sprints.push({
      id,
      name: link[1]!,
      milestone,
      dependsOn: (cells[4] ?? '').match(/\d{2}/g) ?? [],
      state: state ?? 'not started',
      items,
    });
  }
  if (sprints.length === 0) problems.push('the sprint index has no rows');

  const byId = new Map(sprints.map(sprint => [sprint.id, sprint]));
  const milestones = new Map<string, Sprint[]>();
  for (const sprint of sprints) {
    milestones.set(sprint.milestone, [...(milestones.get(sprint.milestone) ?? []), sprint]);
    if (sprint.state !== 'complete') continue;
    for (const id of sprint.dependsOn) {
      if (byId.get(id)?.state !== 'complete') problems.push(`sprint ${sprint.id} is complete but ${id}, which it depends on, is not`);
    }
  }
  return {sprints, milestones: [...milestones].map(([id, members]) => ({id, sprints: members})), problems};
}

/** The sprints a sprint still waits for. */
export function waitingFor(plan: Plan, sprint: Sprint): string[] {
  return sprint.dependsOn.filter(id => plan.sprints.find(other => other.id === id)?.state !== 'complete');
}

/** The sprints that could be started now: not started, with every dependency complete. */
export function readySprints(plan: Plan): Sprint[] {
  return plan.sprints.filter(sprint => sprint.state === 'not started' && waitingFor(plan, sprint).length === 0);
}
