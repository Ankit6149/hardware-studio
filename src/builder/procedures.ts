import type { RequiredMeasurement, TestProcedure } from '../record/types';

export const BRINGUP_PROCEDURE_ID = 'proc-bringup-v1';

/**
 * Guided bring-up procedure derived from the blocks actually in the
 * design. Measurement limits are stated engineering tolerances:
 * 3.3 V rail at ±5% (3.135–3.465 V) and USB 5 V at ±5% (4.75–5.25 V).
 * Blocks without a measurable quantity contribute observation steps
 * only — no measurement is invented for them, and a run without
 * criteria-bearing measurements stays Blocked by the test-run gate.
 */
export function generateBringupProcedure(blockIds: string[], productId?: string): TestProcedure {
  const steps: string[] = [
    'Inspect the board for solder bridges and correct component orientation before powering.',
  ];
  const requiredMeasurements: RequiredMeasurement[] = [];
  const has = (id: string): boolean => blockIds.includes(id);

  if (has('usb-c-5v-input')) {
    steps.push('Connect USB-C power. Measure the 5V rail at the input test point with a multimeter.');
    requiredMeasurements.push({ name: '5V input rail', unit: 'V', min: 4.75, max: 5.25 });
  }
  if (has('ldo-3v3')) {
    steps.push('Measure the 3V3 rail at the regulator output. Confirm the ESP32-C3 module is not hot to the touch after 60 seconds.');
    requiredMeasurements.push({ name: '3V3 rail', unit: 'V', min: 3.135, max: 3.465 });
  }
  if (has('esp32c3-core')) {
    steps.push('Flash the generated firmware through the Device Bridge and capture the serial log showing boot output as evidence.');
  }
  if (has('led-gpio')) {
    steps.push('Run firmware that toggles the LED GPIO. Observe the LED switching on and off; attach a photo or serial log as evidence.');
  }
  if (has('button-gpio')) {
    steps.push('Press and release the button ten times. Confirm every press is reported in the serial log; attach the log as evidence.');
  }
  if (has('lipo-jst')) {
    steps.push('With USB disconnected, connect the battery and confirm the board boots. Measure VBAT under load and record it in the run notes.');
  }
  steps.push('Record all measurements above with units, plus evidence files, in Build/Test/Pack. A run without measurements and evidence cannot pass.');

  return {
    id: BRINGUP_PROCEDURE_ID,
    ...(productId ? { productId } : {}),
    name: 'Guided bring-up checks (generated from design blocks)',
    version: '1',
    steps,
    requiredMeasurements,
  };
}
