import { corridorCheckpoint, type CorridorCheckpointId } from "@passshift/shared";

// Web Bluetooth GATT UUIDs (Bluetooth SIG Environmental Sensing Service).
export const ENVIRONMENTAL_SENSING_SERVICE = "0000181a-0000-1000-8000-00805f9b34fb";
export const TEMPERATURE_CHARACTERISTIC = "00002a6e-0000-1000-8000-00805f9b34fb";
export const HUMIDITY_CHARACTERISTIC = "00002a6f-0000-1000-8000-00805f9b34fb";
export const PRESSURE_CHARACTERISTIC = "00002a6d-0000-1000-8000-00805f9b34fb";
export const PASSSHIFT_CUSTOM_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";

export interface SensorReading {
  tempC: number;
  humidityPct: number;
  pressureHpa: number;
  recordedAtMs: number;
  /** Virtual seconds elapsed for the simulated stream (30 s of weather per 1 Hz reading). */
  virtualSeconds: number;
}

const round2 = (value: number) => Number(value.toFixed(2));
const round1 = (value: number) => Number(value.toFixed(1));

/** Environmental Sensing temperature 0x2A6E: signed int16 in 0.01 °C. */
export function decodeTemperatureC(view: DataView): number | null {
  return view.byteLength >= 2 ? round2(view.getInt16(0, true) / 100) : null;
}

/** Environmental Sensing humidity 0x2A6F: unsigned uint16 in 0.01 %. */
export function decodeHumidityPct(view: DataView): number | null {
  return view.byteLength >= 2 ? round2(Math.min(100, Math.max(0, view.getUint16(0, true) / 100))) : null;
}

/** Environmental Sensing pressure 0x2A6D: uint32 in 0.1 Pa (raw / 10 = Pa, / 1000 = hPa). */
export function decodePressureHpa(view: DataView): number | null {
  return view.byteLength >= 4 ? round2(view.getUint32(0, true) / 1000) : null;
}

export function decodeSensorValues(temperature: DataView, humidity: DataView, pressure: DataView,
  recordedAtMs = Date.now(), virtualSeconds = 0): SensorReading | null {
  const tempC = decodeTemperatureC(temperature);
  const humidityPct = decodeHumidityPct(humidity);
  const pressureHpa = decodePressureHpa(pressure);
  if (tempC === null || humidityPct === null || pressureHpa === null) return null;
  return { tempC, humidityPct, pressureHpa, recordedAtMs, virtualSeconds };
}

export function isBluetoothSupported() {
  if (typeof navigator === "undefined") return false;
  return "bluetooth" in navigator && typeof (navigator as Navigator & { bluetooth?: { requestDevice?: unknown } }).bluetooth?.requestDevice === "function";
}

interface GattCharacteristicLike {
  readValue(): Promise<DataView>;
}
interface GattServiceLike {
  getCharacteristic(uuid: string): Promise<GattCharacteristicLike>;
}
interface GattServerLike {
  connected: boolean;
  connect(): Promise<GattServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<GattServiceLike>;
}
interface BluetoothDeviceLike {
  name?: string;
  gatt?: GattServerLike;
}
interface BluetoothLike {
  requestDevice(options: {
    filters: Array<{ services?: string[]; namePrefix?: string }>;
    optionalServices?: string[];
  }): Promise<BluetoothDeviceLike>;
}

export interface SensorConnection {
  deviceName: string;
  disconnect: () => void;
}

export async function requestEnvironmentalSensor(onReading: (reading: SensorReading) => void): Promise<SensorConnection> {
  if (!isBluetoothSupported()) throw new Error("Web Bluetooth is not available in this browser.");
  const bluetooth = (navigator as unknown as { bluetooth: BluetoothLike }).bluetooth;
  const device = await bluetooth.requestDevice({
    filters: [{ services: [ENVIRONMENTAL_SENSING_SERVICE] }, { namePrefix: "PassShift" }],
    optionalServices: [ENVIRONMENTAL_SENSING_SERVICE, PASSSHIFT_CUSTOM_SERVICE]
  });
  if (!device.gatt) throw new Error("The selected device does not expose a GATT server.");
  const server = await device.gatt.connect();
  let service: GattServiceLike;
  try {
    service = await server.getPrimaryService(ENVIRONMENTAL_SENSING_SERVICE);
  } catch {
    service = await server.getPrimaryService(PASSSHIFT_CUSTOM_SERVICE);
  }
  const [temperature, humidity, pressure] = await Promise.all([
    service.getCharacteristic(TEMPERATURE_CHARACTERISTIC),
    service.getCharacteristic(HUMIDITY_CHARACTERISTIC),
    service.getCharacteristic(PRESSURE_CHARACTERISTIC)
  ]);
  let tick = 0;
  async function readOnce() {
    try {
      const [t, h, p] = await Promise.all([temperature.readValue(), humidity.readValue(), pressure.readValue()]);
      const reading = decodeSensorValues(t, h, p, Date.now(), tick * 30);
      if (reading) onReading(reading);
      tick += 1;
    } catch {
      // Transient GATT read errors are ignored; the next poll retries.
    }
  }
  await readOnce();
  const timer = setInterval(() => void readOnce(), 1000);
  return {
    deviceName: device.name ?? "PassShift sensor",
    disconnect: () => {
      clearInterval(timer);
      try { server.disconnect(); } catch { /* already disconnected */ }
    }
  };
}

// ---------------------------------------------------------------------------
// Deterministic built-in simulator (no hardware required)
// ---------------------------------------------------------------------------

export interface SensorCloudPoint {
  tempC: number;
  humidityPct: number;
  windKmh: number;
  snowCmPerHr: number;
  visibilityM: number;
  recentSnow24hCm: number;
}

export const SIMULATOR_VIRTUAL_SECONDS_PER_TICK = 30;

/** Deterministic barometric trend driven by the active forecast hazard. */
export function pressureSlopeFor(point: SensorCloudPoint) {
  if (point.snowCmPerHr >= 1.5 || point.windKmh >= 38) return -2.4;
  if (point.snowCmPerHr >= 0.3 || point.windKmh >= 24) return -0.9;
  return 0.2;
}

export function simulatorProfileFor(checkpointId: CorridorCheckpointId) {
  const offsets: Record<CorridorCheckpointId, { tempOffsetC: number; humidityOffsetPct: number; node: string }> = {
    manali: { tempOffsetC: -1.2, humidityOffsetPct: 4, node: "Manali Mall Node" },
    solang: { tempOffsetC: -1.8, humidityOffsetPct: 5, node: "Solang Meadow Node" },
    dhundi: { tempOffsetC: -2.8, humidityOffsetPct: 8, node: "Dhundi Dash Node" },
    south_portal: { tempOffsetC: -2.6, humidityOffsetPct: 7, node: "South Portal Node" },
    north_portal: { tempOffsetC: -3.0, humidityOffsetPct: 9, node: "North Portal Node" },
    sissu: { tempOffsetC: -2.2, humidityOffsetPct: 6, node: "Sissu Village Node" }
  };
  return offsets[checkpointId];
}

/** One deterministic simulated reading. Pressure is a standard-atmosphere baseline at elevation minus trend. */
export function simulateSensorReading(cloud: SensorCloudPoint, checkpointId: CorridorCheckpointId, tick: number,
  startMs = Date.now()): SensorReading {
  const point = corridorCheckpoint(checkpointId);
  const profile = simulatorProfileFor(checkpointId);
  const virtualSeconds = tick * SIMULATOR_VIRTUAL_SECONDS_PER_TICK;
  const pressureBase = 1013.25 * Math.pow(1 - 2.25577e-5 * point.elevationM, 5.25588);
  const slope = pressureSlopeFor(cloud);
  const pressure = pressureBase + slope * (virtualSeconds / 3600);
  const temp = cloud.tempC + profile.tempOffsetC + 0.25 * Math.sin(tick / 3);
  const humidity = Math.min(100, Math.max(5, cloud.humidityPct + profile.humidityOffsetPct + 1.2 * Math.cos(tick / 4)));
  return {
    tempC: round1(temp),
    humidityPct: round1(humidity),
    pressureHpa: round2(pressure),
    recordedAtMs: startMs + tick * 1000,
    virtualSeconds
  };
}

export function pressureTrendHpaPerHour(readings: readonly SensorReading[]) {
  if (readings.length < 2) return 0;
  const first = readings[0]!;
  const last = readings[readings.length - 1]!;
  const elapsedSeconds = last.virtualSeconds - first.virtualSeconds;
  if (elapsedSeconds <= 0) return 0;
  return round2((last.pressureHpa - first.pressureHpa) / (elapsedSeconds / 3600));
}

export function modelLagDelta(sensorTempC: number, forecastTempC: number) {
  return round1(sensorTempC - forecastTempC);
}
