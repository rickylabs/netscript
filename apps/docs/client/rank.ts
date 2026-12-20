const priority = { Symbol: 0, Command: 1, File: 1, Error: 2, Title: 3, Heading: 4, Text: 5 };
export interface Hit {
  kind: keyof typeof priority;
  name: string;
  page: string;
  url: string;
  summary: string;
  scope: string;
  keywords?: string;
}

function fixed(message: string) {
  return message.toLowerCase().replace(
    /"[^"]*"|'[^']*'|services__\S+|(?:[a-z]:)?\/\S+|:\d+\b/g,
    '*',
  ).replace(/\s+/g, ' ');
}

export function rank(index: Hit[], query: string): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter((w) =>
    !['a', 'the', 'which', 'can', 'i', 'to', 'from', 'for', 'of'].includes(w)
  );
  const pattern = fixed(q);
  const scored: [number, Hit][] = [];
  for (const hit of index) {
    const name = hit.name.toLowerCase();
    let score: number;
    if (name === q || (hit.kind === 'Error' && pattern.length > 12 && fixed(name) === pattern)) {
      score = priority[hit.kind];
    } else if (
      words.length && hit.keywords && words.every((w) => hit.keywords!.toLowerCase().includes(w))
    ) score = 5;
    else if (name.startsWith(q)) score = 6;
    else if (name.includes(q)) score = 7;
    else continue;
    scored.push([score, hit]);
  }
  const seen = new Set<string>();
  return scored.sort(([a], [b]) => a - b).flatMap(([, hit]) => {
    if (seen.has(hit.url)) return [];
    seen.add(hit.url);
    return [hit];
  });
}
