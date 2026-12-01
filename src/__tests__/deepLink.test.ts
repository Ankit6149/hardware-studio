import { describe, expect, it } from 'vitest';
import { buildStudioUrl, parseStudioView } from '../lib/deepLink';
import { allNavigationItems, visibleNavigationItems } from '../lib/navigationRegistry';

const NEW_VIEWS = ['import-freeze', 'build-test-pack', 'bridge', 'builder'] as const;

function searchOf(url: string): string {
  const idx = url.indexOf('?');
  return idx >= 0 ? url.slice(idx) : '';
}

function paramsOf(url: string): URLSearchParams {
  return new URLSearchParams(searchOf(url));
}

describe('parseStudioView', () => {
  it.each(NEW_VIEWS)('returns new view %s', (view) => {
    expect(parseStudioView(`?view=${view}`)).toBe(view);
  });

  it('returns classic visible views', () => {
    expect(parseStudioView('?view=dashboard')).toBe('dashboard');
    expect(parseStudioView('?view=bom')).toBe('bom');
    expect(parseStudioView('?view=board-designer')).toBe('board-designer');
    expect(parseStudioView('?view=readiness')).toBe('readiness');
  });

  it('accepts every visible navigation item', () => {
    for (const item of visibleNavigationItems) {
      expect(parseStudioView(`?view=${encodeURIComponent(item.id)}`)).toBe(item.id);
    }
  });

  it('accepts compatible (legacy) navigation items', () => {
    expect(parseStudioView('?view=master')).toBe('master');
    expect(parseStudioView('?view=dossier')).toBe('dossier');
    expect(parseStudioView('?view=power-budget')).toBe('power-budget');
    expect(parseStudioView('?view=board-studio')).toBe('board-studio');
    expect(parseStudioView('?view=board-components')).toBe('board-components');
    // every registry id (visible + compatible) round-trips through parse
    for (const item of allNavigationItems) {
      expect(parseStudioView(`?view=${encodeURIComponent(item.id)}`)).toBe(item.id);
    }
  });

  it('works with and without leading question mark and with extra params', () => {
    expect(parseStudioView('view=builder')).toBe('builder');
    expect(parseStudioView('?view=builder')).toBe('builder');
    expect(parseStudioView('?foo=1&view=bridge&bar=2')).toBe('bridge');
    expect(parseStudioView('?foo=1&bar=2&view=import-freeze')).toBe('import-freeze');
  });

  it('returns null for unknown views', () => {
    expect(parseStudioView('?view=unknown')).toBeNull();
    expect(parseStudioView('?view=missing-workbench')).toBeNull();
    expect(parseStudioView('?view=build')).toBeNull();
    expect(parseStudioView('?view=BUILDER')).toBeNull();
    expect(parseStudioView('?view=Builder')).toBeNull();
    expect(parseStudioView('?view=builder%20')).toBeNull();
    expect(parseStudioView('?view=%20builder')).toBeNull();
  });

  it('returns null for empty / missing view', () => {
    expect(parseStudioView('')).toBeNull();
    expect(parseStudioView('?')).toBeNull();
    expect(parseStudioView('?view=')).toBeNull();
    expect(parseStudioView('?view')).toBeNull();
    expect(parseStudioView('?foo=bar')).toBeNull();
    expect(parseStudioView('?VIEW=builder')).toBeNull();
  });

  it('handles malformed search strings without throwing', () => {
    const malformed = [
      '%',
      '%%%%',
      '?view=%',
      '?view=%E0%A4%A',
      '?view=%zz',
      '??',
      '?=',
      '?&',
      '?&&&',
      'not-a-query',
      '?view=builder&',
      '?view=%3D',
      '\u0000',
      '?view=\u0000',
    ];
    for (const input of malformed) {
      expect(() => parseStudioView(input)).not.toThrow();
    }
    expect(parseStudioView('%')).toBeNull();
    expect(parseStudioView('?view=%')).toBeNull();
    expect(parseStudioView('?view=%E0%A4%A')).toBeNull();
    expect(parseStudioView('not-a-query')).toBeNull();
    // structurally valid despite trailing separator still parses
    expect(parseStudioView('?view=builder&')).toBe('builder');
  });

  it('handles non-string inputs at runtime without throwing', () => {
    expect(() => parseStudioView(null)).not.toThrow();
    expect(() => parseStudioView(undefined)).not.toThrow();
    expect(parseStudioView(null)).toBeNull();
    expect(parseStudioView(undefined)).toBeNull();
    // @ts-expect-error runtime defensive check
    expect(parseStudioView(123)).toBeNull();
    // @ts-expect-error runtime defensive check
    expect(parseStudioView({})).toBeNull();
  });

  it('uses the first view param when duplicated', () => {
    expect(parseStudioView('?view=builder&view=bom')).toBe('builder');
    expect(parseStudioView('?view=unknown&view=builder')).toBeNull();
  });

  it('decodes percent-encoded view ids', () => {
    expect(parseStudioView('?view=build%2Dtest%2Dpack')).toBe('build-test-pack');
  });
});

describe('buildStudioUrl', () => {
  it.each(NEW_VIEWS)('builds /studio?view=%s', (view) => {
    expect(buildStudioUrl(view)).toBe(`/studio?view=${view}`);
  });

  it('builds urls for classic and compatible views', () => {
    expect(buildStudioUrl('dashboard')).toBe('/studio?view=dashboard');
    expect(buildStudioUrl('master')).toBe('/studio?view=master');
    expect(buildStudioUrl('board-studio')).toBe('/studio?view=board-studio');
  });

  it('returns /studio without view param for invalid viewId', () => {
    expect(buildStudioUrl('unknown')).toBe('/studio');
    expect(buildStudioUrl('')).toBe('/studio');
    expect(buildStudioUrl('missing-workbench')).toBe('/studio');
    expect(buildStudioUrl('BUILDER')).toBe('/studio');
    expect(buildStudioUrl(null)).toBe('/studio');
    expect(buildStudioUrl(undefined)).toBe('/studio');
  });

  it('preserves unrelated params from currentSearch', () => {
    const url = buildStudioUrl('builder', '?foo=1&bar=hello%20world');
    expect(paramsOf(url).get('view')).toBe('builder');
    expect(paramsOf(url).get('foo')).toBe('1');
    expect(paramsOf(url).get('bar')).toBe('hello world');
    expect(url.startsWith('/studio?')).toBe(true);
  });

  it('replaces an existing view param and keeps unrelated params', () => {
    const url = buildStudioUrl('bridge', '?view=bom&foo=1');
    expect(paramsOf(url).get('view')).toBe('bridge');
    expect(paramsOf(url).getAll('view')).toHaveLength(1);
    expect(paramsOf(url).get('foo')).toBe('1');
  });

  it('drops view but keeps unrelated params when viewId is invalid', () => {
    const url = buildStudioUrl('nope', '?view=builder&foo=1&bar=2');
    expect(paramsOf(url).has('view')).toBe(false);
    expect(paramsOf(url).get('foo')).toBe('1');
    expect(paramsOf(url).get('bar')).toBe('2');
    expect(buildStudioUrl('nope', '?view=builder')).toBe('/studio');
    expect(buildStudioUrl('', '?view=builder')).toBe('/studio');
  });

  it('preserves repeated unrelated params', () => {
    const url = buildStudioUrl('bom', '?tag=a&tag=b');
    expect(paramsOf(url).getAll('tag')).toEqual(['a', 'b']);
    expect(paramsOf(url).get('view')).toBe('bom');
  });

  it('collapses duplicate view params from currentSearch to the new view', () => {
    const url = buildStudioUrl('builder', '?view=bom&view=bridge&x=1');
    expect(paramsOf(url).getAll('view')).toEqual(['builder']);
    expect(paramsOf(url).get('x')).toBe('1');
  });

  it('accepts currentSearch without leading question mark', () => {
    const url = buildStudioUrl('builder', 'foo=1');
    expect(paramsOf(url).get('foo')).toBe('1');
    expect(paramsOf(url).get('view')).toBe('builder');
  });

  it('handles empty / malformed currentSearch without throwing', () => {
    expect(buildStudioUrl('builder', '')).toBe('/studio?view=builder');
    expect(buildStudioUrl('builder', '?')).toBe('/studio?view=builder');
    expect(buildStudioUrl('builder', undefined)).toBe('/studio?view=builder');
    expect(buildStudioUrl('builder', null)).toBe('/studio?view=builder');
    for (const bad of ['%', '%%%%', '?view=%E0%A4%A', '??', '?&']) {
      expect(() => buildStudioUrl('builder', bad)).not.toThrow();
      expect(parseStudioView(searchOf(buildStudioUrl('builder', bad)))).toBe('builder');
    }
    expect(() => buildStudioUrl('nope', '%')).not.toThrow();
  });
});

describe('round-trip build -> parse', () => {
  it('round-trips every registry view (visible + compatible)', () => {
    for (const item of allNavigationItems) {
      const url = buildStudioUrl(item.id);
      expect(parseStudioView(searchOf(url))).toBe(item.id);
    }
  });

  it('round-trips new views with extra params preserved', () => {
    for (const view of NEW_VIEWS) {
      const url = buildStudioUrl(view, '?session=abc&tab=overview');
      expect(parseStudioView(searchOf(url))).toBe(view);
      expect(paramsOf(url).get('session')).toBe('abc');
      expect(paramsOf(url).get('tab')).toBe('overview');
    }
  });

  it('invalid build does not round-trip to a view', () => {
    expect(parseStudioView(searchOf(buildStudioUrl('unknown')))).toBeNull();
    expect(parseStudioView(searchOf(buildStudioUrl('')))).toBeNull();
    expect(parseStudioView(searchOf(buildStudioUrl('unknown', '?foo=1')))).toBeNull();
  });

  it('building from a parsed view is stable', () => {
    const first = buildStudioUrl('build-test-pack', '?foo=1');
    const parsed = parseStudioView(searchOf(first));
    expect(parsed).toBe('build-test-pack');
    const second = buildStudioUrl(parsed as string, searchOf(first));
    expect(parseStudioView(searchOf(second))).toBe('build-test-pack');
    expect(paramsOf(second).get('foo')).toBe('1');
    expect(paramsOf(second).getAll('view')).toHaveLength(1);
  });
});
