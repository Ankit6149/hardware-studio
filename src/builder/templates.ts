import type { SignalWire } from './compose';

export interface ProductTemplate {
  id: string;
  name: string;
  description: string;
  blockIds: string[];
  wires: SignalWire[];
  nextStep: string;
}

/**
 * Templates are working starting points, not mockups: every one composes
 * cleanly with zero signal wires (power rails merge by name). The Create
 * flow then guides adding signal wires (LED/button to GPIO) from the
 * live endpoint list. A template test proves each composes OK.
 */
export const PRODUCT_TEMPLATES: ProductTemplate[] = [
  {
    id: 'sensor-node',
    name: 'Connected gadget',
    description: 'ESP32-C3 with USB-C power, a status LED and a push button. The fastest path to a real, freezable product.',
    blockIds: ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio', 'button-gpio'],
    wires: [],
    nextStep: 'Wire the LED and button to ESP32 GPIOs, then download the firmware skeleton.',
  },
  {
    id: 'usb-light',
    name: 'USB light',
    description: 'ESP32-C3 and one LED on USB-C power. Smallest useful board in the library.',
    blockIds: ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio'],
    wires: [],
    nextStep: 'Wire the LED resistor to a GPIO, then generate the enclosure panel.',
  },
  {
    id: 'core-board',
    name: 'ESP32-C3 core board',
    description: 'Just power and the MCU module — a clean base to design from.',
    blockIds: ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core'],
    wires: [],
    nextStep: 'Add blocks from the library on the left of Builder Mode.',
  },
];

export function findTemplate(id: string): ProductTemplate | undefined {
  return PRODUCT_TEMPLATES.find((t) => t.id === id);
}
