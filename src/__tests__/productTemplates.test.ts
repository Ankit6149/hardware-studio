import { describe, expect, it } from 'vitest';
import { compose } from '../builder/compose';
import { runErc } from '../checks/erc';
import { parseKiCadNetlist } from '../import/netlist';
import { PRODUCT_TEMPLATES } from '../builder/templates';
import { getNavigationItem, getWorkbenchForView } from '../lib/navigationRegistry';
import { getStudioPathForView, getStudioViewForPath } from '../lib/studioRoutes';

describe('product templates', () => {
  it('every template composes and ERC-passes with zero manual wiring', () => {
    for (const t of PRODUCT_TEMPLATES) {
      const composed = compose(t.blockIds, t.wires);
      expect(composed.ok, t.id).toBe(true);
      expect(composed.netlistText, t.id).not.toBe('');
      expect(runErc(parseKiCadNetlist(composed.netlistText)).ok, t.id).toBe(true);
    }
  });

  it('create is a routed home work surface', () => {
    expect(getNavigationItem('create')?.surface).toBe('create');
    expect(getWorkbenchForView('create')?.id).toBe('home');
    expect(getStudioPathForView('create')).toBe('/studio/create');
    expect(getStudioViewForPath('/studio/create')).toBe('create');
  });
});
