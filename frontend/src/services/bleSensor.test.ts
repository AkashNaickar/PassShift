import { describe, expect, it } from "vitest";
import {
  decodeHumidityPct, decodePressureHpa, decodeSensorValues, decodeTemperatureC, isBluetoothSupported,
  modelLagDelta, pressureSlopeFor, pressureTrendHpaPerHour, simulateSensorReading,
  SIMULATOR_VIRTUAL_SECONDS_PER_TICK, simulatorProfileFor
} from "./bleSensor";

function view(bytes: number[], signed = false) {
  const buffer = new ArrayBuffer(bytes.length);
  const data = new DataView(buffer);
  bytes.forEach((value, index) => data.setUint8(index, value));
  return { data, signed };
}

function int16(value: number) {
  const buffer = new ArrayBuffer(2);
  new DataView(buffer).setInt16(0, value, true);
  return new DataView(buffer);
}
function uint16(value: number) {
  const buffer = new ArrayBuffer(2);
  new DataView(buffer).setUint16(0, value, true);
  return new DataView(buffer);
}
function uint32(value: number) {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setUint32(0, value, true);
  return new DataView(buffer);
}

describe("BLE Environmental Sensing decoders", () => {
  it("decodes 0x2A6E temperature as int16 / 100 °C including negatives", () => {
    expect(decodeTemperatureC(int16(-320))).toBe(-3.2);
    expect(decodeTemperatureC(int16(2385))).toBe(23.85);
    expect(decodeTemperatureC(new DataView(new ArrayBuffer(1)))).toBeNull();
    expect(view([0])).toBeTruthy();
  });

  it("decodes 0x2A6F humidity as uint16 / 100 %", () => {
    expect(decodeHumidityPct(uint16(8600))).toBe(86);
    expect(decodeHumidityPct(uint16(12050))).toBe(100);
    expect(decodeHumidityPct(new DataView(new ArrayBuffer(1)))).toBeNull();
  });

  it("decodes 0x2A6D pressure as uint32 / 10 Pa → hPa", () => {
    // 850000 * 0.1 Pa = 85,000 Pa = 850 hPa
    expect(decodePressureHpa(uint32(850000))).toBe(850);
    expect(decodePressureHpa(uint32(1013250))).toBe(1013.25);
    expect(decodePressureHpa(new DataView(new ArrayBuffer(3)))).toBeNull();
  });

  it("combines characteristics into a reading and rejects short packets", () => {
    const reading = decodeSensorValues(int16(-320), uint16(8600), uint32(695000), 1234, 30);
    expect(reading).toEqual({ tempC: -3.2, humidityPct: 86, pressureHpa: 695, recordedAtMs: 1234, virtualSeconds: 30 });
    expect(decodeSensorValues(int16(-320), new DataView(new ArrayBuffer(1)), uint32(695000))).toBeNull();
  });
});

describe("deterministic car sensor simulator", () => {
  const storm = { tempC: -2.4, humidityPct: 82, windKmh: 46, snowCmPerHr: 3.4, visibilityM: 125, recentSnow24hCm: 16 };
  const clear = { tempC: 6, humidityPct: 40, windKmh: 8, snowCmPerHr: 0, visibilityM: 24000, recentSnow24hCm: 0 };

  it("models a named node with a local cold bias and falling pressure in storms", () => {
    expect(simulatorProfileFor("dhundi").node).toBe("Dhundi Dash Node");
    expect(pressureSlopeFor(storm)).toBe(-2.4);
    expect(pressureSlopeFor(clear)).toBe(0.2);
    const reading = simulateSensorReading(storm, "dhundi", 0, 1000);
    expect(reading).toMatchObject({ recordedAtMs: 1000, virtualSeconds: 0 });
    expect(reading.tempC).toBeGreaterThan(storm.tempC - 4);
    expect(reading.tempC).toBeLessThan(storm.tempC - 1.5);
    expect(reading.humidityPct).toBeGreaterThanOrEqual(85);
    expect(reading.pressureHpa).toBeGreaterThan(650);
    expect(reading.pressureHpa).toBeLessThan(760);
  });

  it("extrapolates the barometric trend per hour and detects the 1.5 hPa/hr squall threshold", () => {
    const readings = [0, 1, 2].map(tick => simulateSensorReading(storm, "dhundi", tick, 5000));
    const trend = pressureTrendHpaPerHour(readings);
    expect(trend).toBeLessThanOrEqual(-1.5);
    expect(trend).toBeCloseTo(-2.4, 1);
    expect(pressureTrendHpaPerHour(readings.slice(0, 1))).toBe(0);
    const calmer = [0, 1, 2].map(tick => simulateSensorReading(clear, "manali", tick, 5000));
    expect(pressureTrendHpaPerHour(calmer)).toBeGreaterThan(-1.5);
    expect(SIMULATOR_VIRTUAL_SECONDS_PER_TICK).toBe(30);
  });

  it("computes the model-lag delta against cloud forecast and is deterministic", () => {
    const first = simulateSensorReading(clear, "sissu", 4, 100);
    const second = simulateSensorReading(clear, "sissu", 4, 100);
    expect(first).toEqual(second);
    expect(modelLagDelta(first.tempC, clear.tempC)).toBeLessThan(0);
    expect(modelLagDelta(-3.2, -0.4)).toBe(-2.8);
  });

  it("reports Web Bluetooth unsupported outside a browser", () => {
    expect(isBluetoothSupported()).toBe(false);
  });
});
