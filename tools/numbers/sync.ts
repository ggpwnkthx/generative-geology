#!/usr/bin/env bun
// Keeps the generated copies of the numbers tables in step with docs/numbers.md, and checks the
// sprint files' *Numbers* sections against the same file.
//
// docs/numbers.md is the only hand-edited copy. Four tables are generated from it — the numbers
// table and the derived-constraints table, in BUILD_PLAN.md and in sprints/README.md — each
// between its own markers. This tool also checks the claims in both directions: a row whose
// *Estimated in* or *Confirmed in* column names a sprint that does not claim it is a problem, and
// so is a sprint that claims a row the row does not name.
//
// Usage:
//   bun tools/numbers/sync.ts --check    verify; exit 1 on any problem (the default)
//   bun tools/numbers/sync.ts --write    regenerate the four tables, then verify the claims
//   bun tools/numbers/sync.ts --root <dir>   work on a different checkout (used by the tests)

import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

export const NUMBERS_FILE = 'docs/numbers.md';
export const SPRINTS_DIR = 'sprints';
export const GENERATED_COPIES = ['BUILD_PLAN.md', 'sprints/README.md'] as const;

const NUMBERS_HEADER = ['Quantity', 'Provisional value', 'Estimated in', 'Confirmed in'];
const DERIVED_HEADER = ['Constraint', 'Follows from', 'Decided in'];
const FULL_NUMBERS_HEADER = [...NUMBERS_HEADER, 'Measured value', 'Reason', 'Source'];

const MARKERS = {
  numbers: {begin: '<!-- numbers-table:begin', end: '<!-- numbers-table:end -->'},
  derived: {begin: '<!-- derived-constraints:begin', end: '<!-- derived-constraints:end -->'},
} as const;

export type NumbersRow = {
  quantity: string;
  provisional: string;
  estimatedIn: string;
  confirmedIn: string;
  measured: string;
  reason: string;
  source: string;
};

export type DerivedRow = {constraint: string; followsFrom: string; decidedIn: string};

export type Numbers = {rows: NumbersRow[]; derived: DerivedRow[]};

export type ClaimVerb = 'Estimates' | 'Confirms' | 'Re-checks';

export type Claim = {sprint: string; verb: ClaimVerb; quantity: string; file: string; line: number};

export type SprintDoc = {
  /** Two-digit sprint number taken from the file name. */
  id: string;
  file: string;
  hasNumbersSection: boolean;
  claims: Claim[];
  /** Lines that begin a claim but name no row. */
  namelessClaimLines: number[];
};

export type SyncResult = {problems: string[]; changed: string[]};

// ---------------------------------------------------------------------------------------------
// Markdown tables

/** Splits a table row into trimmed cells. A pipe inside a cell is written `\|`. */
function splitRow(line: string, where: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    throw new Error(`${where}: not a table row: ${line}`);
  }
  return trimmed
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim().replaceAll('\\|', '|'));
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

/** Reads the first table in a run of lines: the header, then the data rows. */
function parseTable(lines: string[], where: string): {header: string[]; rows: string[][]} {
  const table: string[][] = [];
  for (const line of lines) {
    const isRow = line.trim().startsWith('|');
    if (!isRow && table.length === 0) continue; // Prose before the table.
    if (!isRow) break;
    table.push(splitRow(line, where));
  }
  const header = table[0];
  if (header === undefined) throw new Error(`${where}: no table found`);
  const body = table.slice(1).filter(cells => !isSeparatorRow(cells));
  for (const cells of body) {
    if (cells.length !== header.length) {
      throw new Error(`${where}: expected ${header.length} cells, found ${cells.length}: ${cells.join(' | ')}`);
    }
  }
  return {header, rows: body};
}

/** The lines of a `## heading` section, without the heading itself. */
function sectionLines(lines: string[], heading: string, where: string): string[] {
  const start = lines.findIndex(line => line.trim() === `## ${heading}`);
  if (start < 0) throw new Error(`${where}: no "## ${heading}" section`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => line.startsWith('## '));
  return end < 0 ? rest : rest.slice(0, end);
}

function renderTable(header: string[], rows: string[][]): string {
  const escape = (cell: string): string => cell.replaceAll('|', '\\|');
  const line = (cells: string[]): string => `| ${cells.map(escape).join(' | ')} |`;
  return [line(header), `|${header.map(() => '---').join('|')}|`, ...rows.map(line)].join('\n');
}

// ---------------------------------------------------------------------------------------------
// docs/numbers.md

export function readNumbers(root: string): Numbers {
  const where = NUMBERS_FILE;
  const lines = readFileSync(join(root, NUMBERS_FILE), 'utf8').split('\n');

  const numbers = parseTable(sectionLines(lines, 'Table', where), `${where} "## Table"`);
  if (numbers.header.join('|') !== FULL_NUMBERS_HEADER.join('|')) {
    throw new Error(`${where}: the table header must be "${FULL_NUMBERS_HEADER.join(' | ')}"`);
  }
  const rows = numbers.rows.map((cells): NumbersRow => {
    const [quantity, provisional, estimatedIn, confirmedIn, measured, reason, source] = cells;
    return {
      quantity: quantity!,
      provisional: provisional!,
      estimatedIn: estimatedIn!,
      confirmedIn: confirmedIn!,
      measured: measured!,
      reason: reason!,
      source: source!,
    };
  });

  const derived = parseTable(
    sectionLines(lines, 'Derived constraints', where),
    `${where} "## Derived constraints"`,
  );
  if (derived.header.join('|') !== DERIVED_HEADER.join('|')) {
    throw new Error(`${where}: the derived-constraints header must be "${DERIVED_HEADER.join(' | ')}"`);
  }

  return {
    rows,
    derived: derived.rows.map((cells): DerivedRow => {
      const [constraint, followsFrom, decidedIn] = cells;
      return {constraint: constraint!, followsFrom: followsFrom!, decidedIn: decidedIn!};
    }),
  };
}

export function isPending(row: NumbersRow): boolean {
  return row.provisional.startsWith('Definition pending');
}

/** Every two-digit token in a sprint column names a sprint; qualifiers such as "(slice)" do not. */
export function sprintIds(cell: string): string[] {
  return [...new Set(cell.match(/\b\d{2}\b/g) ?? [])];
}

export function renderNumbersTable(numbers: Numbers): string {
  return renderTable(
    NUMBERS_HEADER,
    numbers.rows.map(row => [row.quantity, row.provisional, row.estimatedIn, row.confirmedIn]),
  );
}

export function renderDerivedTable(numbers: Numbers): string {
  return renderTable(
    DERIVED_HEADER,
    numbers.derived.map(row => [row.constraint, row.followsFrom, row.decidedIn]),
  );
}

// ---------------------------------------------------------------------------------------------
// Generated copies

/** The line indexes of the begin and end markers, or null when they are not a single well-formed region. */
function findRegion(lines: string[], table: 'numbers' | 'derived'): {begin: number; end: number} | null {
  const {begin, end} = MARKERS[table];
  const begins = lines
    .map((line, index) => (line.startsWith(begin) && line.trimEnd().endsWith('-->') ? index : -1))
    .filter(index => index >= 0);
  const ends = lines.map((line, index) => (line.trim() === end ? index : -1)).filter(index => index >= 0);
  if (begins.length !== 1 || ends.length !== 1 || ends[0]! <= begins[0]!) return null;
  return {begin: begins[0]!, end: ends[0]!};
}

/** Returns the content with the region between the markers replaced, or throws if a marker is wrong. */
export function replaceGenerated(content: string, table: 'numbers' | 'derived', body: string, where: string): string {
  const lines = content.split('\n');
  const region = findRegion(lines, table);
  if (region === null) {
    const {begin, end} = MARKERS[table];
    throw new Error(`${where}: expected exactly one "${begin} … ${end}" region`);
  }
  return [...lines.slice(0, region.begin + 1), body, ...lines.slice(region.end)].join('\n');
}

/**
 * Brings the four generated tables in line with docs/numbers.md. With `write`, files are changed
 * on disk and listed in `changed`; without it, a table that differs is reported as a problem.
 */
export function syncTables(root: string, numbers: Numbers, write: boolean): SyncResult {
  const tables: {table: 'numbers' | 'derived'; body: string}[] = [
    {table: 'numbers', body: renderNumbersTable(numbers)},
    {table: 'derived', body: renderDerivedTable(numbers)},
  ];
  const problems: string[] = [];
  const changed: string[] = [];

  for (const copy of GENERATED_COPIES) {
    const path = join(root, copy);
    if (!existsSync(path)) {
      problems.push(`${copy}: file is missing`);
      continue;
    }
    const content = readFileSync(path, 'utf8');
    const lines = content.split('\n');
    let updated = content;
    for (const {table, body} of tables) {
      try {
        updated = replaceGenerated(updated, table, body, copy);
      } catch (error) {
        problems.push((error as Error).message);
      }
    }
    if (updated === content) continue;
    if (write) {
      writeFileSync(path, updated);
      changed.push(copy);
    } else {
      for (const {table, body} of tables) {
        const region = findRegion(lines, table);
        if (region === null) continue; // Already reported as a marker problem.
        const current = lines.slice(region.begin + 1, region.end).join('\n');
        if (current.trimEnd() !== body) {
          problems.push(`${copy}: the ${table} table is stale — run "bun run numbers:sync"`);
        }
      }
    }
  }
  return {problems, changed};
}

// ---------------------------------------------------------------------------------------------
// Sprint claims

const CLAIM_LINE = /^\s*(?:[-*]\s+)?(Estimates|Confirms|Re-checks):(.*)$/;
const BACKTICKED = /`([^`]+)`/g;

/** Reads the *Numbers* section of every sprint file and the claims in it. */
export function readSprintClaims(root: string): SprintDoc[] {
  const dir = join(root, SPRINTS_DIR);
  const files = readdirSync(dir)
    .filter(name => /^\d{2}-.+\.md$/.test(name))
    .sort();
  return files.map(name => {
    const file = `${SPRINTS_DIR}/${name}`;
    const id = name.slice(0, 2);
    const lines = readFileSync(join(dir, name), 'utf8').split('\n');
    const doc: SprintDoc = {id, file, hasNumbersSection: false, claims: [], namelessClaimLines: []};

    let inNumbers = false;
    lines.forEach((line, index) => {
      if (line.startsWith('## ')) {
        inNumbers = line.trim() === '## Numbers';
        if (inNumbers) doc.hasNumbersSection = true;
        return;
      }
      if (!inNumbers) return;
      const match = CLAIM_LINE.exec(line);
      if (match === null) return; // Any other line claims nothing.
      const verb = match[1] as ClaimVerb;
      const quantities = [...match[2]!.matchAll(BACKTICKED)].map(found => found[1]!);
      if (quantities.length === 0) {
        doc.namelessClaimLines.push(index + 1);
        return;
      }
      for (const quantity of quantities) {
        doc.claims.push({sprint: id, verb, quantity, file, line: index + 1});
      }
    });
    return doc;
  });
}

/** Checks the sprint claims against docs/numbers.md in both directions. */
export function checkSprintClaims(numbers: Numbers, sprints: SprintDoc[]): string[] {
  const problems: string[] = [];
  const rowsByQuantity = new Map(numbers.rows.map(row => [row.quantity, row]));
  const docsById = new Map(sprints.map(doc => [doc.id, doc]));
  const claimed = new Set<string>();
  const key = (sprint: string, quantity: string): string => `${sprint} ${quantity}`;

  for (const row of numbers.rows) {
    if (rowsByQuantity.get(row.quantity) !== row) {
      problems.push(`${NUMBERS_FILE}: quantity "${row.quantity}" appears more than once`);
    }
  }

  for (const doc of sprints) {
    if (!doc.hasNumbersSection) problems.push(`${doc.file}: no "## Numbers" section`);
    for (const line of doc.namelessClaimLines) {
      problems.push(
        `${doc.file}:${line}: a claim line names no row — name rows in backticks, or write "None estimated or confirmed here."`,
      );
    }
    for (const claim of doc.claims) {
      const row = rowsByQuantity.get(claim.quantity);
      if (row === undefined) {
        problems.push(`${claim.file}:${claim.line}: claims "${claim.quantity}", which is not a row of ${NUMBERS_FILE}`);
        continue;
      }
      if (isPending(row)) continue; // Exempt until settled; the value names its owner.
      claimed.add(key(doc.id, row.quantity));
      const owners = [...new Set([...sprintIds(row.estimatedIn), ...sprintIds(row.confirmedIn)])];
      if (!owners.includes(doc.id)) {
        problems.push(
          `${claim.file}:${claim.line}: sprint ${doc.id} claims "${claim.quantity}", but the row names ${
            owners.length === 0 ? 'no sprint' : `only ${owners.join(', ')}`
          }`,
        );
      }
    }
  }

  for (const row of numbers.rows) {
    if (isPending(row)) continue;
    const columns = [
      ['Estimated in', row.estimatedIn],
      ['Confirmed in', row.confirmedIn],
    ] as const;
    for (const [column, cell] of columns) {
      for (const id of sprintIds(cell)) {
        const doc = docsById.get(id);
        if (doc === undefined) {
          problems.push(
            `${NUMBERS_FILE}: row "${row.quantity}" names sprint ${id} in "${column}", but there is no ${SPRINTS_DIR}/${id}-*.md`,
          );
        } else if (!claimed.has(key(id, row.quantity))) {
          problems.push(
            `${NUMBERS_FILE}: row "${row.quantity}" names sprint ${id} in "${column}", but ${doc.file} does not claim it`,
          );
        }
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Entry point

/** Runs the whole check, and with `write` regenerates the tables first. */
export function syncNumbers(root: string, write: boolean): SyncResult {
  const numbers = readNumbers(root);
  const tables = syncTables(root, numbers, write);
  const problems = [...tables.problems, ...checkSprintClaims(numbers, readSprintClaims(root))];
  return {problems, changed: tables.changed};
}

function main(argv: string[]): number {
  let write = false;
  let root = resolve(import.meta.dir, '../..');
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--check') write = false;
    else if (arg === '--write') write = true;
    else if (arg === '--root' && argv[i + 1] !== undefined) root = resolve(argv[++i]!);
    else {
      console.error('usage: bun tools/numbers/sync.ts [--check | --write] [--root <dir>]');
      return 2;
    }
  }

  const {problems, changed} = syncNumbers(root, write);
  for (const file of changed) console.log(`regenerated ${file}`);
  if (problems.length > 0) {
    console.error(`${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log(
    `numbers: ${NUMBERS_FILE} and the four generated tables agree; every sprint claim matches the rows that name it`,
  );
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
