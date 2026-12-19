import { useEffect, useId, useRef, useState } from "react";
import { Activity, Bluetooth, Cpu, Gauge, Play, Square, Thermometer, Wind } from "lucide-react";
import {
  CORRIDOR_CHECKPOINTS, corridorCheckpoint, evaluateCheckpointRisk, findHourPoint,
  formatIstClock, getScenarioSummary, hourIso,
  type CorridorCheckpointId, type HourlyCorridorForecast, type ScenarioId, type VehicleClassId
} from "@passshift/shared";
import {
  isBluetoothSupported, modelLagDelta, pressureSlopeFor,
  pressureTrendHpaPerHour, requestEnvironmentalSensor, simulateSensorReading,
  type SensorCloudPoint, type SensorReading
} from "./services/bleSensor";
import { STATUS_LABEL, vehicleClassLabel } from "./ScenarioExperience";
import "./charts.css";

type Source = "IDLE" | "SIMULATED" | "BLE";

const SLOTS = 60;
const SEEDED_HISTORY_SAMPLES = 20;

function chartGeometry(values: number[], domainMin: number, domainMax: number) {
  const width = 640, height = 176, left = 48, right = 16, top = 16, bottom = 26;
  const span = Math.max(0.1, domainMax - domainMin);
  const plotW = width - left - right, plotH = height - top - bottom;
  const activeSpan = Math.max(1, values.length - 1);
  const x = (index: number) => left + (index / activeSpan) * plotW;
  const y = (value: number) => top + (1 - (value - domainMin) / span) * plotH;
  const points = values.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
  return { width, height, left, right, top, bottom, plotW, plotH, x, y, points };
}

function TemperatureSparkline({ readings, forecastTempC }: { readings: SensorReading[]; forecastTempC: number }) {
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const temps = readings.map(reading => reading.tempC);
  const all = [...temps, forecastTempC];
  const min = Math.floor(Math.min(...all) - 1.5);
  const max = Math.ceil(Math.max(...all) + 1.5);
  const geometry = chartGeometry(temps, min, max);
  const linePoints = readings.length >= 2 ? geometry.points
    : readings.length === 1 ? `${geometry.x(0).toFixed(1)},${geometry.y(temps[0]!).toFixed(1)} ${geometry.x(1).toFixed(1)},${geometry.y(temps[0]!).toFixed(1)}` : "";
  const forecastY = geometry.y(forecastTempC);
  const last = temps.at(-1);
  return <svg className="sensorChart" viewBox={`0 0 ${geometry.width} ${geometry.height}`} role="img"
    data-chart="temperature" data-points={readings.length}
    aria-label={`Rolling temperature sparkline over the last ${SLOTS} readings. Cloud forecast ${forecastTempC.toFixed(1)}°C${last !== undefined ? `, latest sensor ${last.toFixed(1)}°C` : ", no sensor readings yet"}.`}>
    <defs>
      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#64748B" stopOpacity=".18" /><stop offset="1" stopColor="#64748B" stopOpacity="0" />
      </linearGradient>
    </defs>
    <rect x={geometry.left} y={geometry.top} width={geometry.plotW} height={geometry.plotH} rx="8" fill="#F8FAFC" stroke="rgba(15,23,42,.08)" />
    {[min, Math.round((min + max) / 2), max].map(value => <g key={value}>
      <line x1={geometry.left} x2={geometry.width - geometry.right} y1={geometry.y(value)} y2={geometry.y(value)} stroke="#E2E8F0" strokeWidth="1" />
      <text x={geometry.left - 8} y={geometry.y(value) + 4} textAnchor="end" fontSize="11" fontWeight="500" fill="#64748B">{value}°</text>
    </g>)}
    <line x1={geometry.left} x2={geometry.width - geometry.right} y1={forecastY} y2={forecastY} stroke="#64748B" strokeWidth="1.6" strokeDasharray="6 5" />
    <text x={geometry.width - geometry.right - 4} y={forecastY - 6} textAnchor="end" fontSize="11" fontWeight="600" fill="#64748B">Cloud forecast {forecastTempC.toFixed(1)}°C</text>
    {readings.length >= 2 && <polygon points={`${geometry.left},${geometry.top + geometry.plotH} ${linePoints} ${geometry.x(readings.length - 1).toFixed(1)},${geometry.top + geometry.plotH}`} fill={`url(#${gradientId})`} />}
    {linePoints && <polyline points={linePoints} fill="none" stroke="#0F172A" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />}
    {readings.length > 0 && <circle cx={geometry.x(readings.length - 1)} cy={geometry.y(temps.at(-1)!)} r="3.8" fill="#fff" stroke="#0F172A" strokeWidth="2.2" />}
    {readings.length === 0 && <text x={geometry.left + geometry.plotW / 2} y={geometry.top + geometry.plotH / 2 + 4} textAnchor="middle" fontSize="11" fill="#64748B">Start the simulated sensor or pair a BLE device</text>}
  </svg>;
}

function PressureSparkline({ readings }: { readings: SensorReading[] }) {
  const values = readings.map(reading => reading.pressureHpa);
  const min = values.length ? Math.floor((Math.min(...values) - 0.4) * 10) / 10 : 680;
  const max = values.length ? Math.ceil((Math.max(...values) + 0.4) * 10) / 10 : 720;
  const geometry = chartGeometry(values, min, max);
  const linePoints = values.length >= 2 ? geometry.points
    : values.length === 1 ? `${geometry.x(0).toFixed(1)},${geometry.y(values[0]!).toFixed(1)} ${geometry.x(1).toFixed(1)},${geometry.y(values[0]!).toFixed(1)}` : "";
  const slope = pressureTrendHpaPerHour(readings);
  const rapidDrop = slope <= -1.5;
  const lineColor = rapidDrop ? "#DC2626" : "#0F172A";
  return <svg className="sensorChart" viewBox={`0 0 ${geometry.width} ${geometry.height}`} role="img"
    data-chart="pressure" data-points={readings.length}
    aria-label={`Rolling barometric pressure sparkline over the last ${SLOTS} readings. Trend ${slope.toFixed(2)} hPa per hour.`}>
    <rect x={geometry.left} y={geometry.top} width={geometry.plotW} height={geometry.plotH} rx="8" fill="#F8FAFC" stroke="rgba(15,23,42,.08)" />
    {[min, (min + max) / 2, max].map(value => <g key={value}>
      <line x1={geometry.left} x2={geometry.width - geometry.right} y1={geometry.y(value)} y2={geometry.y(value)} stroke="#E2E8F0" strokeWidth="1" />
      <text x={geometry.left - 8} y={geometry.y(value) + 4} textAnchor="end" fontSize="11" fontWeight="500" fill="#64748B">{value.toFixed(1)}</text>
    </g>)}
    {values.length >= 1 && <polyline points={linePoints} fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />}
    {values.length > 0 && <circle cx={geometry.x(values.length - 1)} cy={geometry.y(values.at(-1)!)} r="3.8" fill="#fff" stroke={lineColor} strokeWidth="2.2" />}
    {values.length === 0 && <text x={geometry.left + geometry.plotW / 2} y={geometry.top + geometry.plotH / 2 + 4} textAnchor="middle" fontSize="11" fill="#64748B">Barometric pressure trend appears here</text>}
  </svg>;
}

export function FieldSensor({ forecast, selectedCheckpoint, setSelectedCheckpoint, hourOffset, vehicleClass }: {
  forecast: HourlyCorridorForecast;
  selectedCheckpoint: CorridorCheckpointId;
  setSelectedCheckpoint: (next: CorridorCheckpointId) => void;
  hourOffset: number;
  vehicleClass: VehicleClassId;
}) {
  const [source, setSource] = useState<Source>("IDLE");
  const [running, setRunning] = useState(false);
  const [readings, setReadings] = useState<SensorReading[]>([]);
  const [notice, setNotice] = useState("");
  const [connectedName, setConnectedName] = useState("");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const disconnectRef = useRef<(() => void) | null>(null);
  const tickRef = useRef(0);
  const startMsRef = useRef(0);
  const summary = getScenarioSummary(forecast.id as ScenarioId);
  const checkpoint = corridorCheckpoint(selectedCheckpoint);
  const point = findHourPoint(forecast, selectedCheckpoint, hourOffset);
  const risk = evaluateCheckpointRisk(point, vehicleClass);
  const cloudPoint: SensorCloudPoint = {
    tempC: point.tempC, humidityPct: point.humidityPct, windKmh: point.windKmh,
    snowCmPerHr: point.snowCmPerHr, visibilityM: point.visibilityM, recentSnow24hCm: point.recentSnow24hCm
  };
  const clock = formatIstClock(hourIso(forecast.baseTimeIso, hourOffset));
  const latest = readings.at(-1) ?? null;
  const modelDelta = latest ? modelLagDelta(latest.tempC, cloudPoint.tempC) : null;
  const trend = pressureTrendHpaPerHour(readings);
  const squall = readings.length >= 3 && trend <= -1.5;
  const expectedSlope = pressureSlopeFor(cloudPoint);
  const bluetoothAvailable = typeof navigator !== "undefined" ? isBluetoothSupported() : false;
  const vehicleText = vehicleClassLabel(vehicleClass);

  function stopTimer() {
    if (timerRef.current !== null) { clearInterval(timerRef.current); timerRef.current = null; }
    setRunning(false);
  }
  function stopAll() {
    stopTimer();
    disconnectRef.current?.();
    disconnectRef.current = null;
    setConnectedName("");
    setSource("IDLE");
  }

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearInterval(timerRef.current);
      disconnectRef.current?.();
    };
  }, []);

  useEffect(() => {
    stopAll();
    setReadings([]);
    setNotice("");
    setSource("IDLE");
  }, [selectedCheckpoint, hourOffset, forecast.id]);

  function startSimulator() {
    stopAll();
    setNotice("");
    const nowMs = Date.now();
    startMsRef.current = nowMs - (SEEDED_HISTORY_SAMPLES - 1) * 1000;
    const history = Array.from({ length: SEEDED_HISTORY_SAMPLES }, (_, tick) =>
      simulateSensorReading(cloudPoint, selectedCheckpoint, tick, startMsRef.current));
    setReadings(history);
    tickRef.current = SEEDED_HISTORY_SAMPLES;
    setSource("SIMULATED");
    setRunning(true);
    timerRef.current = setInterval(() => {
      const tick = tickRef.current++;
      const reading = simulateSensorReading(cloudPoint, selectedCheckpoint, tick, startMsRef.current);
      setReadings(current => [...current, reading].slice(-SLOTS));
    }, 1000);
  }

  async function connectBle() {
    if (source === "BLE") {
      disconnectRef.current?.();
      disconnectRef.current = null;
      setConnectedName("");
      setSource("IDLE");
      setReadings([]);
      setNotice("BLE sensor disconnected.");
      return;
    }
    if (!isBluetoothSupported()) {
      setNotice("Web Bluetooth isn't available in this browser. Use the built-in simulated sensor instead.");
      return;
    }
    stopTimer();
    setReadings([]);
    setNotice("Requesting a Bluetooth Environmental Sensing device…");
    const request = requestEnvironmentalSensor(reading => {
      setReadings(current => [...current, reading].slice(-SLOTS));
      setSource("BLE");
    });
    // A dismissed or missing chooser can leave requestDevice pending; never trap the UI in a requesting state.
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("Bluetooth pairing timed out or was cancelled.")), 8000);
    });
    try {
      const connection = await Promise.race([request, timeout]);
      disconnectRef.current = connection.disconnect;
      setConnectedName(connection.deviceName);
      setSource("BLE");
      setNotice(`Connected to ${connection.deviceName} · Environmental Sensing 0x181A.`);
    } catch (error) {
      void request.then(connection => connection.disconnect()).catch(() => undefined);
      setNotice(error instanceof Error ? `Bluetooth pairing unavailable: ${error.message}` : "Bluetooth pairing unavailable. Use the simulator instead.");
    }
  }

  const sourceLabel = source === "SIMULATED" ? "Simulated sensor" : source === "BLE" ? "BLE sensor" : "Sensor idle";

  return <section className="panel fieldSensor" aria-label="Field sensor BLE and simulator"
    data-sensor-source={source} data-reading-count={readings.length} data-squall={squall}>
    <div className="sensorHead">
      <div>
        <h2>Field Sensor</h2>
        <p>{summary.label} · {clock} IST · {checkpoint.shortName} · {vehicleText} · Forecast {STATUS_LABEL[risk.status]}</p>
      </div>
      <span className={"sensorSourceBadge"} data-source={source}>{source === "BLE" ? <Bluetooth size={12} aria-hidden="true"/> : <Cpu size={12} aria-hidden="true"/>}{sourceLabel}</span>
    </div>

    <div className="sensorControls">
      <div className="sensorCheckpoints" role="group" aria-label="Sensor checkpoint">
        {CORRIDOR_CHECKPOINTS.map(item => <button key={item.id} type="button" data-checkpoint={item.id}
          aria-pressed={selectedCheckpoint === item.id} onClick={() => setSelectedCheckpoint(item.id)}>{item.shortName}</button>)}
      </div>
      <div className="sensorActions">
        <button type="button" className="sensorSimBtn" aria-pressed={running} onClick={() => {
          if (running) { stopTimer(); setNotice("Simulator paused. Readings stay on screen."); }
          else startSimulator();
        }}>
          {running ? <Square size={14} aria-hidden="true"/> : <Play size={14} aria-hidden="true"/>}
          {running ? "Stop simulator" : "Simulate car sensor"}
        </button>
        <button type="button" className="sensorBleBtn" aria-pressed={source === "BLE"} onClick={() => void connectBle()}>
          <Bluetooth size={14} aria-hidden="true"/>{source === "BLE" ? "Disconnect BLE sensor" : "Pair BLE sensor"}
        </button>
      </div>
    </div>
    <p className="sensorModeNote" role="status">
      {notice || (source === "SIMULATED"
        ? "Simulated 1 Hz stream · not measured conditions."
        : source === "BLE"
          ? `BLE device ${connectedName || "PassShift sensor"} streaming Environmental Sensing 0x181A.`
          : bluetoothAvailable
            ? "Pair a BLE sensor or run the built-in simulator."
            : "Web Bluetooth isn't available in this browser · use the simulated sensor.")}
    </p>

    <div className="sensorReadoutGrid">
      <div className="sensorReadout" data-sensor-metric="temperature">
        <small><Thermometer size={12} aria-hidden="true"/> Sensor temperature</small>
        <b data-latest-temp={latest?.tempC ?? ""}>{latest ? `${latest.tempC.toFixed(1).replace("-", "−")}°C` : "—"}</b>
        <span>Cloud forecast {cloudPoint.tempC.toFixed(1).replace("-", "−")}°C at +{hourOffset}h</span>
      </div>
      <div className="sensorReadout" data-sensor-metric="humidity">
        <small><Activity size={12} aria-hidden="true"/> Relative humidity</small>
        <b>{latest ? `${latest.humidityPct.toFixed(1)}%` : "—"}</b>
        <span>Cloud forecast {cloudPoint.humidityPct.toFixed(0)}%</span>
      </div>
      <div className="sensorReadout" data-sensor-metric="pressure">
        <small><Gauge size={12} aria-hidden="true"/> Barometric pressure</small>
        <b>{latest ? `${latest.pressureHpa.toFixed(2)} hPa` : "—"}</b>
        <span>Trend {readings.length >= 2 ? `${trend > 0 ? "+" : ""}${trend.toFixed(2)} hPa/hr` : "awaiting samples"} · model {expectedSlope.toFixed(1)} hPa/hr</span>
      </div>
      <div className="sensorReadout" data-sensor-metric="delta" data-model-delta-c={modelDelta ?? ""}>
        <small><Wind size={12} aria-hidden="true"/> Model lag delta</small>
        <b>{modelDelta === null ? "—" : `${modelDelta > 0 ? "+" : ""}${modelDelta.toFixed(1).replace("-", "−")}°C`}</b>
        <span>{modelDelta === null ? "Start a sensor stream to compare with the cloud forecast."
          : modelDelta <= -1.5 ? "Sensor colder than forecast · black ice risk."
          : modelDelta >= 1.5 ? "Sensor warmer than the cloud forecast." : "Within ±1.5°C of the cloud forecast."}</span>
      </div>
    </div>

    <div className={"squallBanner" + (squall ? " active" : "")} role={squall ? "alert" : "status"} data-squall={squall}>
      {squall ? <>
        <strong>Local squall / incoming snow front</strong>
        <span>Pressure falling {Math.abs(trend).toFixed(2)} hPa/hr · sensor {Math.abs(modelDelta ?? 0).toFixed(1)}°C colder than forecast.</span>
      </> : <>
        <strong>No rapid pressure drop detected</strong>
        <span>{readings.length >= 3 ? `Pressure trend ${trend.toFixed(2)} hPa/hr.` : "Collecting readings…"}</span>
      </>}
    </div>

    <div className="sensorCharts">
      <div className="sensorChartCard">
        <div className="sensorChartHead"><b>Temperature · sensor vs forecast</b><span>Last {SLOTS} · 1 Hz</span></div>
        <TemperatureSparkline readings={readings} forecastTempC={cloudPoint.tempC} />
      </div>
      <div className="sensorChartCard">
        <div className="sensorChartHead"><b>Pressure · rolling trend</b><span>{readings.length} / {SLOTS}</span></div>
        <PressureSparkline readings={readings} />
      </div>
    </div>
    <p className="sectionCaption">Simulated sensor · ESP32 BME280 reference sketch in <code>hardware/esp32_passshift_ble.ino</code> · readings never rewrite the forecast.</p>
  </section>;
}
