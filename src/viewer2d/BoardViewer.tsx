'use client';

import React from 'react';
import type { KiCadBoardResult } from '../import/kicadBoard';

/**
 * Board placement viewer from a parsed .kicad_pcb: true outline (mm) and
 * footprint positions. Markers are placement points with reference labels —
 * footprint body geometry is not in the parsed data and is not drawn.
 */
export const BoardViewer: React.FC<{ result: KiCadBoardResult; title: string }> = ({ result, title }) => {
  const outline = result.outlineMm;
  if (!outline) {
    return <p className="text-xs leading-5 text-rose-700">{title}: no Edge.Cuts outline to draw.</p>;
  }
  const pad = Math.max(outline.width, outline.height) * 0.06;
  const viewBox = `${outline.minX - pad} ${outline.minY - pad} ${outline.width + pad * 2} ${outline.height + pad * 2}`;
  const unit = Math.max(outline.width, outline.height) / 100;

  return (
    <figure className="mt-2">
      <svg viewBox={viewBox} className="h-64 w-full rounded border border-slate-200 bg-emerald-950" role="img" aria-label={`Board placement of ${title}`}>
        <rect x={outline.minX} y={outline.minY} width={outline.width} height={outline.height} fill="#065f46" stroke="#a7f3d0" strokeWidth={unit * 0.4} />
        {result.footprints.map((fp) => (
          <g key={fp.ref} transform={`translate(${fp.x} ${fp.y}) rotate(${fp.rotationDeg})`}>
            <rect x={-unit * 1.6} y={-unit} width={unit * 3.2} height={unit * 2} fill={fp.layer.startsWith('B') ? '#7c3aed' : '#f59e0b'} opacity={0.85} />
            <text x={unit * 2} y={unit * 0.5} fontSize={unit * 1.6} fill="#e2e8f0">
              {fp.ref}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="mt-1 text-[11px] leading-4 text-slate-600">
        {title} · outline {outline.width.toFixed(1)} × {outline.height.toFixed(1)} mm · {result.footprints.length} footprints
        (amber = front, violet = back; boxes are placement markers, not footprint bodies; KiCad Y-down shown as-is)
      </figcaption>
    </figure>
  );
};
