// As much of the Caddyfile's syntax as deploy/proxy/Caddyfile uses: comments, quoted words, blocks,
// and snippets, which `import` puts in place. Caddy's own reading of it is `caddy adapt`; this one
// lets a test look at the settings without Caddy.

/** One line, with the block that follows it if there is one. A block without a name has no words. */
export type Directive = {readonly words: readonly string[]; readonly body: readonly Directive[]};

export function parseCaddyfile(text: string): Directive[] {
  const lines = text.split('\n').map(splitWords).filter(words => words.length > 0);
  let next = 0;
  const block = (nested: boolean): Directive[] => {
    const directives: Directive[] = [];
    while (next < lines.length) {
      const words = lines[next++]!;
      if (words.length === 1 && words[0] === '}') {
        if (!nested) throw new Error('Caddyfile: a block is closed that was not opened');
        return directives;
      }
      const opens = words.at(-1) === '{';
      directives.push({words: opens ? words.slice(0, -1) : words, body: opens ? block(true) : []});
    }
    if (nested) throw new Error('Caddyfile: a block is not closed');
    return directives;
  };
  const blocks = block(false);

  const snippetName = ({words}: Directive): string | undefined => /^\((.+)\)$/.exec(words[0] ?? '')?.[1];
  const snippets = new Map(blocks.flatMap(entry => {
    const name = snippetName(entry);
    return name === undefined ? [] : [[name, entry.body] as const];
  }));
  const expand = (directives: readonly Directive[]): Directive[] =>
    directives.flatMap(({words, body}) => {
      if (words[0] !== 'import') return [{words, body: expand(body)}];
      const snippet = snippets.get(words[1] ?? '');
      if (snippet === undefined) throw new Error(`Caddyfile: there is no snippet ${words[1]}`);
      return expand(snippet);
    });
  return expand(blocks.filter(entry => snippetName(entry) === undefined));
}

/** The directives and everything inside them. */
export function allDirectives(directives: readonly Directive[]): Directive[] {
  return directives.flatMap(directive => [directive, ...allDirectives(directive.body)]);
}

function splitWords(line: string): string[] {
  const words: string[] = [];
  for (const [, quoted, plain] of line.matchAll(/"([^"]*)"|(\S+)/g)) {
    if (plain?.startsWith('#') === true) break;
    words.push(quoted ?? plain!);
  }
  return words;
}
