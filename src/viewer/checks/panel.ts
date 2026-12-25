// The checks panel. It draws a board and holds no opinion about it.
import type {HostReport, ItemView, MilestoneView, Verdict} from './board.ts';

const MARKS: Record<Verdict, string> = {
  pass: 'pass',
  fail: 'FAIL',
  running: 'testing',
  untested: 'untested',
  record: 'to read',
  planned: 'planned',
};

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function mark(verdict: Verdict): HTMLElement {
  return element('span', `mark ${verdict}`, MARKS[verdict]);
}

export class ChecksPanel {
  readonly #root: HTMLElement;
  /** What the reader opened or closed, so that a redraw does not undo it. */
  readonly #open = new Map<string, boolean>();
  #drawn = '';

  constructor(root: HTMLElement, onRunAgain: () => void) {
    this.#root = root;
    root.hidden = false;
    root.addEventListener('click', event => {
      if ((event.target as HTMLElement).id === 'run-again') onRunAgain();
    });
  }

  draw(board: readonly MilestoneView[], problems: readonly string[], host: HostReport | null, busy: boolean): void {
    // Redrawing replaces the nodes, which would drop focus and a text selection for no news.
    const state = JSON.stringify([board, problems, host, busy]);
    if (state === this.#drawn) return;
    this.#drawn = state;

    const focused = document.activeElement?.closest('[data-key]')?.getAttribute('data-key');
    const buttonFocused = document.activeElement?.id === 'run-again';
    const scroll = this.#root.scrollTop;

    const items = board.flatMap(milestone => milestone.sprints.flatMap(view => view.items));
    const count = (verdict: Verdict): number => items.filter(item => item.verdict === verdict).length;
    const summary = (['fail', 'running', 'untested', 'pass', 'record', 'planned'] as const)
      .filter(verdict => count(verdict) > 0)
      .map(verdict => `${count(verdict)} ${MARKS[verdict]}`)
      .join(' · ');

    const head = element('header', '');
    const button = element('button', '', busy ? 'Testing…' : 'Run again') as HTMLButtonElement;
    button.id = 'run-again';
    button.disabled = busy;
    head.append(element('h1', '', 'Sprints and milestones'), button);
    const nodes: HTMLElement[] = [head];
    const status = element('p', 'summary', summary);
    status.setAttribute('role', 'status');
    nodes.push(status);
    nodes.push(
      element(
        'p',
        'note',
        host === null
          ? 'The repository checks are not reachable. Start with "bun run dev" to include them.'
          : `Tested at ${host.commit} with ${host.runtime}`,
      ),
    );
    if (host?.stale === true) nodes.push(element('p', 'problem', 'Files changed since this run. Run again to test them.'));
    for (const problem of problems) nodes.push(element('p', 'problem', problem));
    for (const milestone of board) nodes.push(this.#milestone(milestone));

    this.#root.replaceChildren(...nodes);
    this.#root.scrollTop = scroll;
    if (buttonFocused) button.focus();
    if (focused !== undefined && focused !== null) {
      this.#root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"] > summary`)?.focus();
    }
  }

  #details(key: string, className: string, openByDefault: boolean, summary: readonly HTMLElement[]): HTMLDetailsElement {
    const details = element('details', className) as HTMLDetailsElement;
    details.dataset['key'] = key;
    details.open = this.#open.get(key) ?? openByDefault;
    const head = element('summary', '');
    head.append(...summary);
    head.addEventListener('click', () => this.#open.set(key, !details.open));
    details.append(head);
    return details;
  }

  #milestone(view: MilestoneView): HTMLElement {
    const started = view.sprints.some(entry => entry.sprint.state !== 'not started');
    const title = /^\d/.test(view.id) ? `Milestone ${view.id}` : 'Contract freeze';
    const details = this.#details(`m${view.id}`, 'milestone', started, [
      mark(view.verdict),
      element('span', 'title', title),
      element('span', 'note', view.note),
    ]);
    for (const entry of view.sprints) {
      const sprint = this.#details(`s${entry.sprint.id}`, 'sprint', entry.verdict === 'fail' || entry.verdict === 'untested', [
        mark(entry.verdict),
        element('span', 'title', `${entry.sprint.id} ${entry.sprint.name}`),
        element('span', 'note', entry.note),
      ]);
      const list = element('ul', '');
      list.append(...entry.items.map(item => this.#item(item)));
      sprint.append(list);
      details.append(sprint);
    }
    return details;
  }

  #item(item: ItemView): HTMLElement {
    const node = element('li', '');
    const body = element('div', '');
    body.append(element('p', '', item.text));
    for (const line of item.lines) {
      const text = line.detail === '' ? line.name : `${line.name}: ${line.detail}`;
      body.append(element('p', `line ${line.verdict}`, text));
    }
    if (item.limit !== null) body.append(element('p', 'line', item.limit));
    node.append(mark(item.verdict), body);
    return node;
  }
}
