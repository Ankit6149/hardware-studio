/**
 * Builder Mode block catalog.
 *
 * Each block is a small, real circuit fragment: real part values and
 * footprints, manufacturer part numbers only where the part is a named
 * device (module / regulator). Generic passives carry `mpn: null` — no
 * stock, price, or ordering data is invented anywhere in this module.
 *
 * Nets are expressed as `netRole`s on pins. A netRole that exactly matches
 * a global rail (see `GLOBAL_RAILS`) merges across blocks; every other
 * netRole is private to one block instance and is namespaced by the
 * composer as `/BLK_<blockId>_<netRole>`. GPIO roles are therefore local:
 * an `led-gpio` resistor terminal is not silently shorted to an ESP32
 * GPIO pin just because both mention "GPIO4" — the user wires signals
 * explicitly later. Unwired single-pin signal nets are emitted as
 * KiCad `unconnected-…` nets by the composer.
 *
 * Pin `pinType` values use KiCad electrical types (`power_in`,
 * `power_out`, `input`, `bidirectional`, `passive`, …) so generated
 * netlists are ERC-checkable from pin data alone. A `power_out` pin on
 * a rail is that rail's source; any other pin on a rail consumes it.
 */

/** Rails that merge by name across every composed block instance. */
export const GLOBAL_RAILS = ['GND', '5V', '3V3', 'VBAT'] as const;

export type GlobalRail = (typeof GLOBAL_RAILS)[number];

export interface BlockPinDef {
  /** Physical pin designator as printed in the netlist (e.g. "1", "A4"). */
  pin: string;
  /** Rail name (global) or block-local signal role (namespaced on compose). */
  netRole: string;
  /** KiCad pin electrical type, emitted verbatim as `(pintype …)`. */
  pinType: string;
  /** Human pin name (e.g. "VBUS", "VOUT"), emitted as `(pinfunction …)`. */
  pinFunction?: string;
}

export interface BlockPartDef {
  /** Reference prefix; the composer appends a per-prefix counter (R1, R2…). */
  refPrefix: string;
  value: string;
  footprint: string;
  mpn: string | null;
  pins: BlockPinDef[];
}

export interface BlockDef {
  id: string;
  name: string;
  parts: BlockPartDef[];
  /** Global rails this block touches (subset of `GLOBAL_RAILS`). */
  rails: string[];
}

const R_0603 = 'Resistor_SMD:R_0603_1608Metric';
const C_0805 = 'Capacitor_SMD:C_0805_2012Metric';

export const BLOCKS: BlockDef[] = [
  {
    id: 'esp32c3-core',
    name: 'ESP32-C3 core module',
    rails: ['3V3', 'GND'],
    parts: [
      {
        refPrefix: 'U',
        value: 'ESP32-C3-WROOM-02',
        footprint: 'RF_Module:ESP32-C3-WROOM-02',
        mpn: 'ESP32-C3-WROOM-02',
        pins: [
          { pin: '1', netRole: 'GND', pinType: 'power_in', pinFunction: 'GND' },
          { pin: '2', netRole: '3V3', pinType: 'power_in', pinFunction: '3V3' },
          { pin: '3', netRole: 'EN', pinType: 'input', pinFunction: 'EN' },
          { pin: '9', netRole: 'GPIO4', pinType: 'bidirectional', pinFunction: 'GPIO4' },
          { pin: '10', netRole: 'GPIO5', pinType: 'bidirectional', pinFunction: 'GPIO5' },
        ],
      },
      {
        // EN pull-up: holds the module enabled by default.
        refPrefix: 'R',
        value: '10k',
        footprint: R_0603,
        mpn: null,
        pins: [
          { pin: '1', netRole: '3V3', pinType: 'passive' },
          { pin: '2', netRole: 'EN', pinType: 'passive' },
        ],
      },
      {
        // Local supply decoupling for the module.
        refPrefix: 'C',
        value: '100nF',
        footprint: C_0805,
        mpn: null,
        pins: [
          { pin: '1', netRole: '3V3', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
    ],
  },
  {
    id: 'usb-c-5v-input',
    name: 'USB-C 5V input (sink, Rd on CC1/CC2)',
    rails: ['5V', 'GND'],
    parts: [
      {
        refPrefix: 'J',
        value: 'USB_C_Receptacle_16P',
        footprint: 'Connector_USB:USB_C_Receptacle_16P',
        mpn: null,
        pins: [
          { pin: 'A4', netRole: '5V', pinType: 'power_out', pinFunction: 'VBUS' },
          { pin: 'A1', netRole: 'GND', pinType: 'power_out', pinFunction: 'GND' },
          { pin: 'A5', netRole: 'CC1', pinType: 'passive', pinFunction: 'CC1' },
          { pin: 'B5', netRole: 'CC2', pinType: 'passive', pinFunction: 'CC2' },
        ],
      },
      {
        // Rd pull-downs advertise a USB-C power sink on both CC pins.
        refPrefix: 'R',
        value: '5.1k',
        footprint: R_0603,
        mpn: null,
        pins: [
          { pin: '1', netRole: 'CC1', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
      {
        refPrefix: 'R',
        value: '5.1k',
        footprint: R_0603,
        mpn: null,
        pins: [
          { pin: '1', netRole: 'CC2', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
    ],
  },
  {
    id: 'ldo-3v3',
    name: '3.3V LDO (AMS1117-3.3, 5V in)',
    rails: ['5V', '3V3', 'GND'],
    parts: [
      {
        refPrefix: 'U',
        value: 'AMS1117-3.3',
        footprint: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2',
        mpn: 'AMS1117-3.3',
        pins: [
          { pin: '1', netRole: 'GND', pinType: 'power_in', pinFunction: 'GND' },
          { pin: '2', netRole: '3V3', pinType: 'power_out', pinFunction: 'VOUT' },
          { pin: '3', netRole: '5V', pinType: 'power_in', pinFunction: 'VIN' },
        ],
      },
      {
        refPrefix: 'C',
        value: '10uF',
        footprint: C_0805,
        mpn: null,
        pins: [
          { pin: '1', netRole: '5V', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
      {
        // AMS1117 stability requires an output capacitor.
        refPrefix: 'C',
        value: '10uF',
        footprint: C_0805,
        mpn: null,
        pins: [
          { pin: '1', netRole: '3V3', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
    ],
  },
  {
    id: 'button-gpio',
    name: 'Push button to GPIO (active-low, 10k pull-up to 3V3)',
    rails: ['3V3', 'GND'],
    parts: [
      {
        refPrefix: 'SW',
        value: 'SW_Push',
        footprint: 'Button_Switch_SMD:SW_Push_6x6mm',
        mpn: null,
        pins: [
          { pin: '1', netRole: 'GPIO5', pinType: 'passive' },
          { pin: '2', netRole: 'GND', pinType: 'passive' },
        ],
      },
      {
        refPrefix: 'R',
        value: '10k',
        footprint: R_0603,
        mpn: null,
        pins: [
          { pin: '1', netRole: '3V3', pinType: 'passive' },
          { pin: '2', netRole: 'GPIO5', pinType: 'passive' },
        ],
      },
    ],
  },
  {
    id: 'led-gpio',
    name: 'LED from GPIO (330 ohm series, cathode to GND)',
    rails: ['GND'],
    parts: [
      {
        refPrefix: 'D',
        value: 'LED',
        footprint: 'LED_SMD:LED_0805_2012Metric',
        mpn: null,
        pins: [
          { pin: '1', netRole: 'LED_A', pinType: 'passive', pinFunction: 'A' },
          { pin: '2', netRole: 'GND', pinType: 'passive', pinFunction: 'K' },
        ],
      },
      {
        refPrefix: 'R',
        value: '330',
        footprint: R_0603,
        mpn: null,
        pins: [
          { pin: '1', netRole: 'GPIO4', pinType: 'passive' },
          { pin: '2', netRole: 'LED_A', pinType: 'passive' },
        ],
      },
    ],
  },
  {
    id: 'lipo-jst',
    name: 'LiPo battery input (JST-PH 2-pin, VBAT)',
    rails: ['VBAT', 'GND'],
    parts: [
      {
        refPrefix: 'BT',
        value: 'JST_PH_2P_LiPo',
        footprint: 'Connector_JST:JST_PH_S2B-PH-K_1x02_P2.00mm_Horizontal',
        mpn: null,
        pins: [
          { pin: '1', netRole: 'VBAT', pinType: 'power_out', pinFunction: 'VBAT+' },
          { pin: '2', netRole: 'GND', pinType: 'power_out', pinFunction: 'GND' },
        ],
      },
    ],
  },
];

export function findBlock(id: string): BlockDef | undefined {
  return BLOCKS.find((b) => b.id === id);
}

export function isGlobalRail(netRole: string): boolean {
  return (GLOBAL_RAILS as readonly string[]).includes(netRole);
}
