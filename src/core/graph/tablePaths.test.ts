import { expect, it } from 'vitest';
import { indexTableLinks, tablePaths } from './tablePaths';

function links(pairs: string[][]) {
  return indexTableLinks(pairs.map(([fromNode, toNode], idx) => ({
    fromNode, toNode, idx, fromCol: 'id', toCol: 'id', dotted: false, note: ''
  })));
}

it('groups parallel mappings and returns distinct directed paths by hop count', () => {
  const graph = links([['a','b'], ['a','b'], ['b','a'], ['b','d'], ['a','c'], ['c','d'], ['c','b']]);
  expect(graph.get('a')?.get('b')).toHaveLength(2);
  expect(tablePaths(graph, 'a', 'd', 5)).toEqual([
    ['a','b','d'], ['a','c','d'], ['a','c','b','d']
  ]);
  expect(tablePaths(graph, 'd', 'a')).toEqual([]);
  expect(tablePaths(graph, 'a', 'a', 5)).toEqual([['a']]);
});

it('limits alternative routes through a 235-table diagram', () => {
  const pairs = Array.from({ length: 233 }, (_, i) => [['source', String(i)], [String(i), 'target']]).flat();
  const routes = tablePaths(links(pairs), 'source', 'target', 5);
  expect(routes).toHaveLength(5);
  expect(new Set(routes.map(path => path[1])).size).toBe(5);
  expect(routes.every(path => path.length === 3)).toBe(true);
});
