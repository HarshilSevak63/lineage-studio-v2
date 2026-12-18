import type { LineageEdge } from '../types';

export function indexTableLinks(edges: LineageEdge[]) {
  const links = new Map<string, Map<string, LineageEdge[]>>();
  for (const edge of edges) {
    let targets = links.get(edge.fromNode);
    if (!targets) links.set(edge.fromNode, targets = new Map());
    let group = targets.get(edge.toNode);
    if (!group) targets.set(edge.toNode, group = []);
    group.push(edge);
  }
  return links;
}

type Links = ReturnType<typeof indexTableLinks>;

function shortest(links: Links, start: string, end: string, blocked: Set<string>, skip: Set<string>) {
  const parents = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i];
    if (from === end) {
      const path: string[] = [];
      for (let id: string | null = end; id !== null; id = parents.get(id)!) path.push(id);
      return path.reverse();
    }
    for (const to of links.get(from)?.keys() ?? []) {
      if (parents.has(to) || blocked.has(to) || (from === start && skip.has(to))) continue;
      parents.set(to, from);
      queue.push(to);
    }
  }
  return null;
}

// Yen's algorithm generates alternatives on demand without enumerating all simple paths.
export function tablePaths(links: Links, start: string, end: string, limit = 1) {
  const first = shortest(links, start, end, new Set(), new Set());
  if (!first) return [];
  const paths = [first];
  const candidates = new Map<string, string[]>();
  while (paths.length < limit) {
    const previous = paths[paths.length - 1];
    const blocked = new Set<string>();
    for (let i = 0; i < previous.length - 1; i++) {
      const root = previous.slice(0, i + 1);
      const skip = new Set(paths.filter(p => root.every((v, j) => p[j] === v)).map(p => p[i+1]));
      const tail = shortest(links, previous[i], end, blocked, skip);
      if (tail) {
        const candidate = [...previous.slice(0, i), ...tail];
        candidates.set(JSON.stringify(candidate), candidate);
      }
      blocked.add(previous[i]);
    }
    let best: string[] | undefined;
    for (const route of candidates.values()) if (!best || route.length < best.length) best = route;
    if (!best) break;
    candidates.delete(JSON.stringify(best));
    paths.push(best);
  }
  return paths;
}
