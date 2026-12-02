'use client';

import React, { useMemo, useState } from 'react';
import type { SignalWire } from '../../builder/compose';
import { canvasSize, groupEndpoints, pinByEndpoint } from './wiringLayout';

interface WiringCanvasProps {
  endpoints: string[];
  wires: SignalWire[];
  onConnect: (from: string, to: string) => void;
  onDisconnect: (from: string, to: string) => void;
}

/**
 * Click-to-connect wiring over real composed endpoints. Click one pin,
 * then a pin on another component to wire them; click a drawn wire to
 * remove it. All mutations go through the caller's operation dispatch —
 * this component holds no design state of its own.
 */
export const WiringCanvas: React.FC<WiringCanvasProps> = ({ endpoints, wires, onConnect, onDisconnect }) => {
  const [pending, setPending] = useState<string | null>(null);
  const columns = useMemo(() => groupEndpoints(endpoints), [endpoints]);
  const size = useMemo(() => canvasSize(columns), [columns]);
  const pins = useMemo(() => pinByEndpoint(columns), [columns]);
  const wiredSet = useMemo(() => {
    const set = new Set<string>();
    for (const w of wires) { set.add(w.from); set.add(w.to); }
    return set;
  }, [wires]);

  const clickPin = (endpoint: string): void => {
    if (pending === null) {
      setPending(endpoint);
      return;
    }
    if (pending === endpoint) {
      setPending(null);
      return;
    }
    onConnect(pending, endpoint);
    setPending(null);
  };

  if (columns.length === 0) {
    return <p className="text-xs leading-5 text-slate-600">Add blocks first — their pins appear here for wiring.</p>;
  }

  return (
    <div>
      <div className="overflow-x-auto border border-slate-200 bg-white">
        <svg
          viewBox={`0 0 ${size.width} ${size.height}`}
          width={size.width}
          height={size.height}
          role="group"
          aria-label="Visual wiring canvas. Activate two pins on different components to connect them."
        >
          {wires.map((wire) => {
            const a = pins.get(wire.from);
            const b = pins.get(wire.to);
            if (!a || !b) return null;
            const midX = (a.x + b.x) / 2;
            return (
              <path
                key={`${wire.from}-${wire.to}`}
                d={`M ${a.x} ${a.y} C ${midX} ${a.y}, ${midX} ${b.y}, ${b.x} ${b.y}`}
                fill="none"
                stroke="#1d1c19"
                strokeWidth={5}
                strokeOpacity={0.12}
                style={{ cursor: 'pointer' }}
                onClick={() => onDisconnect(wire.from, wire.to)}
              >
                <title>{`Wire ${wire.from} to ${wire.to} — activate to remove`}</title>
              </path>
            );
          })}
          {wires.map((wire) => {
            const a = pins.get(wire.from);
            const b = pins.get(wire.to);
            if (!a || !b) return null;
            const midX = (a.x + b.x) / 2;
            return (
              <path
                key={`v-${wire.from}-${wire.to}`}
                d={`M ${a.x} ${a.y} C ${midX} ${a.y}, ${midX} ${b.y}, ${b.x} ${b.y}`}
                fill="none"
                stroke="#1d1c19"
                strokeWidth={1.6}
                pointerEvents="none"
              />
            );
          })}
          {columns.map((col) => (
            <g key={col.ref}>
              <text x={col.x + 10} y={17} fontSize={11} fontWeight={600} fill="#1d1c19">{col.ref}</text>
              {col.pins.map((pin) => {
                const isPending = pending === pin.endpoint;
                const isWired = wiredSet.has(pin.endpoint);
                return (
                  <g key={pin.endpoint}>
                    <circle
                      cx={pin.x}
                      cy={pin.y}
                      r={isPending ? 6 : 4.5}
                      fill={isPending ? '#1d1c19' : isWired ? '#047857' : '#fbfaf6'}
                      stroke="#1d1c19"
                      strokeWidth={1.2}
                      style={{ cursor: 'pointer' }}
                      tabIndex={0}
                      role="button"
                      aria-label={isPending ? `Pin ${pin.endpoint} selected; choose a second pin` : `Pin ${pin.endpoint}`}
                      onClick={() => clickPin(pin.endpoint)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          clickPin(pin.endpoint);
                        }
                      }}
                    />
                    <text x={pin.x + 9} y={pin.y + 3.5} fontSize={9.5} fill="#45413c">{pin.pin}</text>
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
      <p aria-live="polite" className="mt-1 text-xs leading-5 text-slate-600">
        {pending
          ? `${pending} selected — now choose a pin on another component. Activate it again to cancel.`
          : wires.length > 0
            ? `${wires.length} wire(s) connected. Activate a wire to remove it, or pick two pins to add another.`
            : 'Pick a pin, then a pin on another component (for example an ESP32 GPIO and the LED resistor). Power rails already merge by name.'}
      </p>
    </div>
  );
};
