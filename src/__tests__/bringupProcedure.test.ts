import { describe, expect, it } from 'vitest';
import { BRINGUP_PROCEDURE_ID, generateBringupProcedure } from '../builder/procedures';
import { evaluateTestRun } from '../record/testRun';
import type { TestRun } from '../record/types';

describe('guided bring-up procedure', () => {
  it('derives rail measurements only from power blocks actually present', () => {
    const full = generateBringupProcedure(['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio']);
    expect(full.id).toBe(BRINGUP_PROCEDURE_ID);
    expect(full.requiredMeasurements).toEqual([
      { name: '5V input rail', unit: 'V', min: 4.75, max: 5.25 },
      { name: '3V3 rail', unit: 'V', min: 3.135, max: 3.465 },
    ]);
    const ledOnly = generateBringupProcedure(['led-gpio']);
    expect(ledOnly.requiredMeasurements).toEqual([]);
    expect(ledOnly.steps?.join(' ')).toContain('LED');
    expect(ledOnly.steps?.join(' ')).not.toContain('multimeter');
  });

  it('a run recorded against it passes only with in-tolerance measurements and evidence', () => {
    const base: TestRun = {
      id: 'run-1',
      unitSerial: 'U-001',
      revisionId: 'rev-1',
      procedureId: BRINGUP_PROCEDURE_ID,
      firmwareHash: 'a'.repeat(64),
      measurements: [{ name: '3V3 rail', value: 3.31, unit: 'V', min: 3.135, max: 3.465 }],
      evidenceFileIds: ['file-evidence'],
      verdict: 'pass',
    };
    expect(evaluateTestRun(base).verdict).toBe('pass');
    expect(evaluateTestRun({
      ...base,
      measurements: [{ name: '3V3 rail', value: 3.01, unit: 'V', min: 3.135, max: 3.465 }],
    }).verdict).toBe('fail');
    expect(evaluateTestRun({ ...base, evidenceFileIds: [] }).verdict).toBe('blocked');
  });
});
