import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

describe('motion system contract', () => {
  it('ships a reduced-motion path for every CSS animation surface', () => {
    const css = read('src/app/globals.css');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('.hs-trace');
    expect(css).toContain('stroke-dashoffset: 0');
    expect(css).toContain('--hs-ease-out: cubic-bezier(0.16, 1, 0.3, 1)');
  });

  it('keeps JS motion reduced-motion aware and on one easing', () => {
    const motion = read('src/ui/motion.tsx');
    expect(motion).toContain('useReducedMotion');
    expect(motion).toContain('HS_EASE');
    expect(motion).toContain('export const Reveal');
    expect(motion).toContain('export const ViewTransition');
  });

  it('wires the landing trace draw-in onto real trace geometry only', () => {
    const page = read('src/app/page.tsx');
    expect(page).toContain('className="hs-trace" pathLength={1}');
    expect(page).toContain('className="hs-trace hs-trace-late" pathLength={1}');
    expect(page).toContain('className="hs-via"');
  });

  it('keeps studio view switches on the fast ViewTransition', () => {
    const shell = read('src/components/AppShell.tsx');
    expect(shell).toContain('<ViewTransition viewKey={activeView}');
    const rail = read('src/components/studio/LifecycleRail.tsx');
    expect(rail).toContain('layoutId="lifecycle-active-stage"');
    expect(rail).toContain('useReducedMotion');
  });
});
