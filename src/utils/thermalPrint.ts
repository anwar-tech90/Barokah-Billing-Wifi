export type ThermalPaperWidth = '58mm' | '80mm';

export interface ThermalReceiptData {
  businessName: string;
  brandName?: string;
  customerName: string;
  customerId: string;
  packageLabel: string;
  billingPeriodLabel: string;
  usagePeriodLabel: string;
  amountFormatted: string;
  paymentMethodLabel: string;
  paidDateFormatted: string;
  collectorName: string;
  receiptNo: string;
  footerText: string;
  printedAtLabel: string;
}

interface BleGattServer {
  connected: boolean;
  connect: () => Promise<BleGattServer>;
  disconnect: () => void;
  getPrimaryService: (service: string) => Promise<BleGattService>;
  getPrimaryServices?: () => Promise<BleGattService[]>;
}

interface BleGattService {
  uuid: string;
  getCharacteristic: (characteristic: string) => Promise<BleGattCharacteristic>;
  getCharacteristics: () => Promise<BleGattCharacteristic[]>;
}

interface BleGattCharacteristic {
  uuid: string;
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

interface BleDevice {
  id: string;
  name?: string;
  gatt?: BleGattServer;
}

interface NavigatorWithBluetooth extends Navigator {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      filters?: Array<{ services?: string[]; namePrefix?: string }>;
      optionalServices?: string[];
    }) => Promise<BleDevice>;
  };
}

const KNOWN_THERMAL_SERVICES: Array<{ service: string; characteristics: string[] }> = [
  {
    service: '000018f0-0000-1000-8000-00805f9b34fb',
    characteristics: ['00002af1-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    characteristics: ['bef8d6c9-9c21-4c9e-b632-bd58c1009f9f'],
  },
  {
    service: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    characteristics: [
      '49535343-8841-43f4-a8d4-ecbe34729bb3',
      '49535343-1e4d-4bd9-ba61-23c647249616',
    ],
  },
  {
    service: '0000ffe0-0000-1000-8000-00805f9b34fb',
    characteristics: ['0000ffe1-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: '0000ff00-0000-1000-8000-00805f9b34fb',
    characteristics: ['0000ff02-0000-1000-8000-00805f9b34fb'],
  },
  {
    service: '0000ae30-0000-1000-8000-00805f9b34fb',
    characteristics: ['0000ae01-0000-1000-8000-00805f9b34fb'],
  },
];

let cachedBleDevice: BleDevice | null = null;
let cachedBleChar: BleGattCharacteristic | null = null;

export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithBluetooth;
  return Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function');
}

function toAsciiSafe(text: string): string {
  return String(text || '')
    .replace(/[✓✔]/g, 'OK')
    .replace(/[•·]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapTextLines(text: string, maxCols: number): string[] {
  const clean = toAsciiSafe(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxCols);
    } else if (current.length + 1 + word.length <= maxCols) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word.slice(0, maxCols);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatKeyValueLine(label: string, value: string, cols: number): string[] {
  const cleanLabel = toAsciiSafe(label);
  const cleanValue = toAsciiSafe(value) || '-';
  const prefix = `${cleanLabel}: `;
  if (prefix.length + cleanValue.length <= cols) {
    const pad = ' '.repeat(cols - cleanLabel.length - cleanValue.length);
    return [`${cleanLabel}${pad}${cleanValue}`];
  }
  const wrapped = wrapTextLines(cleanValue, cols - 2);
  return [prefix, ...wrapped.map((line) => `  ${line}`)];
}

export function buildEscPosReceiptBytes(
  data: ThermalReceiptData,
  paperWidth: ThermalPaperWidth
): Uint8Array {
  const cols = paperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => {
    for (const b of bytes) chunks.push(b);
  };

  const pushText = (text: string) => {
    const safe = text.replace(/[^\x0A\x20-\x7E]/g, ' ');
    for (let i = 0; i < safe.length; i++) {
      chunks.push(safe.charCodeAt(i));
    }
  };

  const pushLine = (text = '') => {
    pushText(text + '\n');
  };

  // ESC @ : Initialize printer
  pushBytes(0x1b, 0x40);

  // Center align header
  pushBytes(0x1b, 0x61, 0x01);
  // Bold on + double height
  pushBytes(0x1b, 0x45, 0x01);
  pushBytes(0x1d, 0x21, 0x01);
  for (const line of wrapTextLines(data.businessName, cols)) {
    pushLine(line);
  }
  // Normal size, keep bold
  pushBytes(0x1d, 0x21, 0x00);
  if (data.brandName && data.brandName.trim().toLowerCase() !== data.businessName.trim().toLowerCase()) {
    pushBytes(0x1b, 0x45, 0x00);
    for (const line of wrapTextLines(data.brandName, cols)) {
      pushLine(line);
    }
    pushBytes(0x1b, 0x45, 0x01);
  }
  pushLine('STRUK PEMBAYARAN WIFI');
  pushBytes(0x1b, 0x45, 0x00);
  if (data.receiptNo) {
    pushLine(`No: ${toAsciiSafe(data.receiptNo)}`);
  }
  pushLine(doubleDivider);

  // Left align body
  pushBytes(0x1b, 0x61, 0x00);
  const rows: Array<[string, string]> = [
    ['Pelanggan', data.customerName],
    ['ID Pel.', data.customerId],
    ['Paket', data.packageLabel],
    ['Periode', data.billingPeriodLabel],
    ['Pemakaian', data.usagePeriodLabel],
    ['Metode', data.paymentMethodLabel],
    ['Tgl Bayar', data.paidDateFormatted],
    ['Petugas', data.collectorName],
  ];

  for (const [k, v] of rows) {
    for (const l of formatKeyValueLine(k, v, cols)) {
      pushLine(l);
    }
  }

  pushLine(divider);
  pushBytes(0x1b, 0x45, 0x01);
  for (const l of formatKeyValueLine('TOTAL BAYAR', data.amountFormatted, cols)) {
    pushLine(l);
  }
  for (const l of formatKeyValueLine('STATUS', 'LUNAS', cols)) {
    pushLine(l);
  }
  pushBytes(0x1b, 0x45, 0x00);
  pushLine(doubleDivider);

  // Center footer
  pushBytes(0x1b, 0x61, 0x01);
  for (const line of wrapTextLines(data.footerText, cols)) {
    pushLine(line);
  }
  pushLine(`Dicetak: ${toAsciiSafe(data.printedAtLabel)}`);
  pushText('\n\n\n');

  // GS V 66 0 : Partial feed & cut (safe no-op on printers without cutter)
  pushBytes(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(chunks);
}

async function resolveWritableCharacteristic(
  server: BleGattServer
): Promise<BleGattCharacteristic | null> {
  // 1. Try known ESC/POS BLE service & characteristic pairs first
  for (const entry of KNOWN_THERMAL_SERVICES) {
    try {
      const service = await server.getPrimaryService(entry.service);
      for (const charUuid of entry.characteristics) {
        try {
          const ch = await service.getCharacteristic(charUuid);
          if (ch.properties.writeWithoutResponse || ch.properties.write) {
            return ch;
          }
        } catch {
          // Try next characteristic
        }
      }
      const chars = await service.getCharacteristics();
      const writable = chars.find(
        (c) => c.properties.writeWithoutResponse || c.properties.write
      );
      if (writable) return writable;
    } catch {
      // Service not present on this printer
    }
  }

  // 2. Fallback: enumerate all primary services if browser supports getPrimaryServices
  if (typeof server.getPrimaryServices === 'function') {
    try {
      const services = await server.getPrimaryServices();
      for (const svc of services) {
        try {
          const chars = await svc.getCharacteristics();
          const writable = chars.find(
            (c) => c.properties.writeWithoutResponse || c.properties.write
          );
          if (writable) return writable;
        } catch {
          // Ignore protected service
        }
      }
    } catch {
      // Ignore enumeration errors
    }
  }

  return null;
}

async function writeCharacteristicChunked(
  char: BleGattCharacteristic,
  payload: Uint8Array
): Promise<void> {
  const chunkSize = 20;
  for (let offset = 0; offset < payload.length; offset += chunkSize) {
    const slice = payload.slice(offset, offset + chunkSize);
    if (char.properties.writeWithoutResponse && typeof char.writeValueWithoutResponse === 'function') {
      await char.writeValueWithoutResponse(slice);
    } else if (typeof char.writeValueWithResponse === 'function') {
      await char.writeValueWithResponse(slice);
    } else if (typeof char.writeValue === 'function') {
      await char.writeValue(slice);
    } else {
      throw new Error('Karakteristik Bluetooth printer tidak mendukung penulisan data');
    }
    if (offset + chunkSize < payload.length) {
      await new Promise((r) => setTimeout(r, 15));
    }
  }
}

export async function printViaWebBluetooth(
  data: ThermalReceiptData,
  paperWidth: ThermalPaperWidth
): Promise<
  | { ok: true; deviceName: string }
  | { ok: false; unsupportedOrBlocked?: boolean; cancelled?: boolean; message: string }
> {
  if (!isWebBluetoothSupported()) {
    return {
      ok: false,
      unsupportedOrBlocked: true,
      message: 'Web Bluetooth tidak didukung di browser/perangkat ini.',
    };
  }

  const nav = navigator as NavigatorWithBluetooth;
  const payload = buildEscPosReceiptBytes(data, paperWidth);

  try {
    // Reuse connected printer in current session if still active
    if (cachedBleDevice?.gatt?.connected && cachedBleChar) {
      try {
        await writeCharacteristicChunked(cachedBleChar, payload);
        return {
          ok: true,
          deviceName: cachedBleDevice.name || 'Printer Thermal Bluetooth',
        };
      } catch {
        cachedBleChar = null;
      }
    }

    const optionalServices = KNOWN_THERMAL_SERVICES.map((s) => s.service);
    const device = await nav.bluetooth!.requestDevice({
      acceptAllDevices: true,
      optionalServices,
    });

    if (!device.gatt) {
      return {
        ok: false,
        message: 'Perangkat Bluetooth tidak memiliki layanan GATT printer.',
      };
    }

    const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
    const char = await resolveWritableCharacteristic(server);

    if (!char) {
      return {
        ok: false,
        message:
          'Channel ESC/POS printer tidak ditemukan. Gunakan tombol Cetak Browser jika printer memakai aplikasi cetak bawaan HP.',
      };
    }

    cachedBleDevice = device;
    cachedBleChar = char;

    await writeCharacteristicChunked(char, payload);
    return {
      ok: true,
      deviceName: device.name || 'Printer Thermal Bluetooth',
    };
  } catch (err) {
    const errorObj = err as { name?: string; message?: string };
    const name = errorObj?.name || '';
    const msg = errorObj?.message || 'Gagal mencetak via Bluetooth';

    if (name === 'NotFoundError' || name === 'AbortError' || /cancel/i.test(msg)) {
      return {
        ok: false,
        cancelled: true,
        message: 'Pemilihan printer Bluetooth dibatalkan.',
      };
    }

    if (name === 'SecurityError' || name === 'NotSupportedError' || /permissions policy/i.test(msg)) {
      return {
        ok: false,
        unsupportedOrBlocked: true,
        message: 'Web Bluetooth diblokir atau tidak didukung di konteks browser ini.',
      };
    }

    return {
      ok: false,
      message: msg,
    };
  }
}

export interface HotspotVoucherPrintItem {
  username: string;
  password: string;
  profile: string;
  durationLabel: string;
  priceFormatted: string;
}

export async function printHotspotVouchersViaBluetooth(params: {
  businessName: string;
  footerText: string;
  printedAtLabel: string;
  vouchers: HotspotVoucherPrintItem[];
  paperWidth: ThermalPaperWidth;
}): Promise<
  | { ok: true; deviceName: string }
  | { ok: false; unsupportedOrBlocked?: boolean; cancelled?: boolean; message: string }
> {
  if (!isWebBluetoothSupported()) {
    return {
      ok: false,
      unsupportedOrBlocked: true,
      message: 'Web Bluetooth tidak didukung di browser/perangkat ini.',
    };
  }

  const cols = params.paperWidth === '80mm' ? 42 : 32;
  const sep = '-'.repeat(cols);
  const dbl = '='.repeat(cols);
  const lines: string[] = [];

  lines.push('\x1b\x40'); // init
  lines.push('\x1b\x61\x01'); // center
  lines.push('\x1b\x45\x01'); // bold on
  if (params.businessName?.trim()) {
    lines.push(`${toAsciiSafe(params.businessName.trim())}\n`);
  }
  lines.push('\x1b\x45\x00');
  lines.push('VOUCHER WIFI HOTSPOT\n');
  lines.push(`${dbl}\n`);

  for (const v of params.vouchers) {
    lines.push('\x1b\x61\x01');
    lines.push(`Profil: ${toAsciiSafe(v.profile)} (${toAsciiSafe(v.durationLabel)})\n`);
    lines.push('\x1b\x45\x01');
    lines.push(`USER: ${toAsciiSafe(v.username)}\n`);
    lines.push(`PASS: ${toAsciiSafe(v.password)}\n`);
    lines.push('\x1b\x45\x00');
    lines.push(`Harga: ${toAsciiSafe(v.priceFormatted)}\n`);
    lines.push(`${sep}\n`);
  }

  lines.push(`Cetak: ${toAsciiSafe(params.printedAtLabel)}\n`);
  if (params.footerText) {
    lines.push(`${toAsciiSafe(params.footerText)}\n`);
  }
  lines.push('\n\n\n');

  const encoder = new TextEncoder();
  const payload = encoder.encode(lines.join(''));
  const nav = navigator as NavigatorWithBluetooth;

  try {
    if (cachedBleDevice?.gatt?.connected && cachedBleChar) {
      try {
        await writeCharacteristicChunked(cachedBleChar, payload);
        return {
          ok: true,
          deviceName: cachedBleDevice.name || 'Printer Thermal Bluetooth',
        };
      } catch {
        cachedBleChar = null;
      }
    }

    const optionalServices = KNOWN_THERMAL_SERVICES.map((s) => s.service);
    const device = await nav.bluetooth!.requestDevice({
      acceptAllDevices: true,
      optionalServices,
    });
    if (!device.gatt) {
      return { ok: false, message: 'Perangkat Bluetooth tidak memiliki layanan GATT printer.' };
    }
    const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
    const char = await resolveWritableCharacteristic(server);
    if (!char) {
      return {
        ok: false,
        message: 'Channel ESC/POS printer tidak ditemukan. Gunakan tombol Cetak Browser.',
      };
    }
    cachedBleDevice = device;
    cachedBleChar = char;
    await writeCharacteristicChunked(char, payload);
    return {
      ok: true,
      deviceName: device.name || 'Printer Thermal Bluetooth',
    };
  } catch (err) {
    const errorObj = err as { name?: string; message?: string };
    const name = errorObj?.name || '';
    const msg = errorObj?.message || 'Gagal mencetak via Bluetooth';
    if (name === 'NotFoundError' || name === 'AbortError' || /cancel/i.test(msg)) {
      return { ok: false, cancelled: true, message: 'Pemilihan printer Bluetooth dibatalkan.' };
    }
    if (name === 'SecurityError' || name === 'NotSupportedError' || /permissions policy/i.test(msg)) {
      return { ok: false, unsupportedOrBlocked: true, message: 'Web Bluetooth diblokir di konteks ini.' };
    }
    return { ok: false, message: msg };
  }
}

