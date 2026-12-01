'use client';

import React from 'react';
import type { GerberParseResult } from './gerber';

/**
 * Minimal true-scale SVG preview of parsed Gerber draws/flashes.
 * Coordinates come from parseGerber (mm). Y is flipped for screen space.
 * Aperture widths are not stroked to scale — centre lines only, stated in UI.
 */
export const GerberPreview: React.FC<{ result: GerberParseResult; title: string }> = ({ result, title }) => {
  if (!result.bounds) {
    return <p className="text-xs leading-5 text-rose-700">{title}: no drawable geometry parsed.</p>;
  }
  const { minX, minY, maxX, maxY } = result.bounds;
  const w = Math.max(maxX - minX, 0.001);
  const h = Math.max(maxY - minY, 0.001);
  const pad = Math.max(w, h) * 0.05;
  const viewBox = `${minX - pad} ${minY - pad} ${w + pad * 2} ${h + pad * 2}`;
  const stroke = Math.max(w, h) / 400;

  return (
    <figure className="mt-2">
      <svg
        viewBox={viewBox}
        className="h-56 w-full rounded border border-slate-200 bg-slate-950"
        role="img"
        aria-label={`Gerber preview of ${title}`}
        style={{ transform: 'scaleY(-1)' }}
      >
        {result.draws.map((d, i) => (
          <line key={i} x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke="#38bdf8" strokeWidth={stroke} />
        ))}
        {result.flashes.map((f, i) => (
          <circle key={i} cx={f.x} cy={f.y} r={stroke * 2} fill="#fbbf24" />
        ))}
      </svg>
      <figcaption className="mt-1 text-[11px] leading-4 text-slate-600">
        {title} · {result.draws.length} draws · {result.flashes.length} flashes · bounds{' '}
        {w.toFixed(2)} × {h.toFixed(2)} mm · centre lines only (aperture width not to scale)
      </figcaption>
    </figure>
  );
};
