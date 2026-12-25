// Runs the page's checks, follows the host's, and keeps the panel current.
//
// Development only: main.ts loads this module behind `import.meta.env.DEV`, so a built viewer holds
// neither the sprint files nor the test fixtures.
import {buildBoard, type HostReport, type Result} from './board.ts';
import {PAGE_CHECKS, type Shown} from './browser.ts';
import {ChecksPanel} from './panel.ts';
import {parsePlan} from './plan.ts';

const FILES = import.meta.glob<string>('../../../sprints/*.md', {query: '?raw', import: 'default', eager: true});
const HOST_URL = './host-checks';

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

async function readHost(): Promise<HostReport | null> {
  try {
    const response = await fetch(HOST_URL);
    return response.ok ? ((await response.json()) as HostReport) : null;
  } catch {
    return null;
  }
}

export function startChecks(root: HTMLElement, shown: Shown): void {
  const texts = Object.fromEntries(Object.entries(FILES).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text]));
  const plan = parsePlan(texts['README.md'] ?? '', texts);
  let page: Record<string, Result> = {};
  let host: HostReport | null = null;
  let running = false;

  const panel = new ChecksPanel(root, () => void runAll(true));
  const draw = (): void => panel.draw(buildBoard(plan, {page, host}), plan.problems, host, running || host?.state === 'running');

  async function runAll(again: boolean): Promise<void> {
    if (running) return;
    running = true;
    page = Object.fromEntries(PAGE_CHECKS.map(check => [check.id, {state: 'waiting', detail: ''}]));
    // The header makes a cross-origin page ask permission first, which the host never gives.
    if (again) await fetch(HOST_URL, {method: 'POST', headers: {'x-planet-checks': '1'}}).catch(() => undefined);
    host = await readHost();
    draw();
    const context = {
      baseUrl: './api',
      shown,
      hostRows: async () => {
        const report = await readHost();
        if (report === null) throw new Error('the host checks are not running, so there is nothing to compare with');
        return report.rows;
      },
    };
    for (const check of PAGE_CHECKS) {
      page = {...page, [check.id]: {state: 'running', detail: ''}};
      draw();
      // A frame between checks, so the world keeps moving while they run.
      await pause(0);
      let result: Result;
      try {
        result = {state: 'pass', detail: await check.run(context)};
      } catch (error) {
        result = {state: 'fail', detail: (error as Error).message};
        console.error(`check ${check.id} failed`, error);
      }
      page = {...page, [check.id]: result};
      draw();
    }
    running = false;
    draw();
  }

  async function follow(): Promise<void> {
    for (;;) {
      await pause(host?.state === 'running' ? 1000 : 5000);
      host = await readHost();
      draw();
    }
  }

  void runAll(false);
  void follow();
}
