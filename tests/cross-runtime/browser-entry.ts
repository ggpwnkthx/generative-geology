// The browser half of the cross-runtime harness: the same rows, computed inside a browser.
//
// The rows come from rows.ts, which is the same module the Bun and Node legs use, so a difference
// here is a difference in the engine's arithmetic rather than in the harness. The bundle is built
// from the core's own source; nothing is transpiled to a different language on the way.
import {harnessRows} from './rows.ts';

export type BrowserReport = {rt: string; arch: string; rows: Record<string, string>};

const scope = globalThis as unknown as {
  __harnessReport?: (arch: string, rt: string) => BrowserReport;
};

// The runner passes the architecture and the runtime label in, because a page cannot discover
// either reliably and the comparison checks both against the artifact name.
scope.__harnessReport = (arch: string, rt: string) => ({rt, arch, rows: harnessRows()});
