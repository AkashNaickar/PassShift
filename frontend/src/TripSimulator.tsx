import { useState } from "react";
import { ArrowLeftRight, Check, Clock, RotateCcw, ShieldAlert } from "lucide-react";
import {
  ONE_WAY_TRAVEL_HOURS, corridorCheckpoint, formatIstClock, formatIstRange,
  getScenarioSummary, hourIso, simulateRoundTrip,
  type CorridorCheckpointId, type HourlyCorridorForecast, type TripDirection, type VehicleClassId
} from "@passshift/shared";
import { STATUS_LABEL, humanizeStatusText, statusTone, vehicleClassLabel } from "./ScenarioExperience";

const DWELL_PRESETS = [
  { hours: 1, label: "1h" },
  { hours: 2, label: "2h" },
  { hours: 4, label: "4h" },
  { hours: 6, label: "6h" },
  { hours: 10, label: "Overnight" }
] as const;

function TimelineRow({ label, samples, directionLabel }: {
  label: string;
  samples: ReturnType<typeof simulateRoundTrip>["outbound"];
  directionLabel: string;
}) {
  return <div className="timelineRow" role="list" aria-label={label}>
    <div className="timelineRowHead"><b>{label}</b><span>{directionLabel}</span></div>
    <div className="timelineNodes">
      {samples.map((sample, index) => <div key={sample.checkpointId + index} className="timelineNode"
        role="listitem" data-status={sample.status} data-checkpoint={sample.checkpointId}
        data-ice={sample.blackIceRisk}>
        <span className="nodeTime">{formatIstClock(sample.timeIso)}</span>
        <span className="nodeDot" aria-hidden="true" />
        <b>{corridorCheckpoint(sample.checkpointId).shortName}</b>
        <span className="nodeStatus">{STATUS_LABEL[sample.status]}</span>
        <small>{sample.snowCmPerHr.toFixed(1)} cm/h · {sample.tempC.toFixed(1).replace("-", "−")}°C</small>
      </div>)}
    </div>
  </div>;
}

export function TripSimulator({ forecast, vehicleClass, direction, setDirection }: {
  forecast: HourlyCorridorForecast;
  vehicleClass: VehicleClassId;
  direction: TripDirection;
  setDirection: (next: TripDirection) => void;
}) {
  const [departureHour, setDepartureHour] = useState(3);
  const [dwellHours, setDwellHours] = useState(4);
  const [appliedNotice, setAppliedNotice] = useState("");
  const summary = getScenarioSummary(forecast.id as never);
  const result = simulateRoundTrip(forecast, {
    departureHourOffset: departureHour, dwellHours, vehicleProfile: vehicleClass, direction
  });
  const returnDirection: TripDirection = direction === "MANALI_TO_SISSU" ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";
  const outboundLabel = direction === "MANALI_TO_SISSU" ? "Manali → Sissu" : "Sissu → Manali";
  const inboundLabel = returnDirection === "MANALI_TO_SISSU" ? "Manali → Sissu" : "Sissu → Manali";
  const arrivalLabel = `${formatIstClock(hourIso(forecast.baseTimeIso, departureHour + ONE_WAY_TRAVEL_HOURS))} IST`;
  const departureLabel = `${formatIstClock(hourIso(forecast.baseTimeIso, departureHour))} IST`;
  const destination = corridorCheckpoint(result.dwell.at);
  const vehicleText = vehicleClassLabel(vehicleClass);

  function applySafeTurnback() {
    if (result.recommendedDwellHours === null) return;
    setDwellHours(result.recommendedDwellHours);
    setAppliedNotice(`Safe turn-back applied · ${result.recommendedDwellHours}h at ${destination.shortName} (return departs ${result.recommendedTurnbackTimeIso ? formatIstClock(result.recommendedTurnbackTimeIso) : "--:--"} IST).`);
  }
  function changeDeparture(next: number) {
    setDepartureHour(next);
    setAppliedNotice("");
  }
  function changeDwell(next: number) {
    setDwellHours(next);
    setAppliedNotice("");
  }
  function changeDirection(next: TripDirection) {
    setDirection(next);
    setAppliedNotice("");
  }

  return <section className="panel simulator" aria-label="Trip simulator">
    <div className="simulatorHead">
      <div>
        <h2>Round-trip simulator</h2>
        <p>{summary.label} · {vehicleText} · {Math.round(ONE_WAY_TRAVEL_HOURS * 60)} min each way across six checkpoints</p>
      </div>
    </div>

    <div className="simulatorControls">
      <div className="simDirection" role="group" aria-label="Trip direction">
        <button type="button" aria-pressed={direction === "MANALI_TO_SISSU"}
          onClick={() => changeDirection("MANALI_TO_SISSU")}>Manali → Sissu</button>
        <button type="button" aria-pressed={direction === "SISSU_TO_MANALI"}
          onClick={() => changeDirection("SISSU_TO_MANALI")}>Sissu → Manali</button>
      </div>
      <span className="simVehicleNote">Vehicle synced from route bar · {vehicleText}</span>
    </div>

    <div className="simControlsGrid">
      <label className="simSlider">
        <span className="simSliderHead"><b>Departure time</b><output data-departure-hour={departureHour}>{departureLabel} · +{departureHour}h</output></span>
        <input type="range" min={0} max={23} step={0.5} value={departureHour} aria-label="Departure time"
          onChange={event => changeDeparture(Number(event.target.value))} />
        <small>Next 24 hours in 30-minute steps from 05:30 IST</small>
      </label>
      <label className="simSlider">
        <span className="simSliderHead"><b>Dwell in {destination.shortName}</b><output data-dwell-hours={dwellHours}>{dwellHours}h</output></span>
        <input type="range" min={0} max={12} step={0.5} value={dwellHours} aria-label="Dwell time in destination"
          onChange={event => changeDwell(Number(event.target.value))} />
        <div className="dwellPresets" role="group" aria-label="Dwell presets">
          {DWELL_PRESETS.map(preset => <button key={preset.hours} type="button" aria-pressed={dwellHours === preset.hours}
            onClick={() => changeDwell(preset.hours)}>{preset.label}</button>)}
        </div>
      </label>
    </div>

    <div className={"returnTrapBanner" + (result.returnTripTrap ? " trap" : " clear")} role={result.returnTripTrap ? "alert" : "status"}
      data-trap={result.returnTripTrap}>
      <div className="trapHead">
        {result.returnTripTrap ? <ShieldAlert size={20} aria-hidden="true" /> : <Check size={19} aria-hidden="true" />}
        <div>
          <b>{result.returnTripTrap ? "Return-trip trap detected" : "No return-trip trap for this timing"}</b>
          <p>{humanizeStatusText(result.trapMessage)}</p>
          {result.returnTripTrap && result.trapCheckpoint && result.trapTimeIso && <small data-trap-checkpoint={result.trapCheckpoint}
            data-trap-time={result.trapTimeIso}>Return closes at {corridorCheckpoint(result.trapCheckpoint).shortName} · {formatIstClock(result.trapTimeIso)} IST</small>}
        </div>
      </div>
      {result.returnTripTrap && <button type="button" className="applyTurnback" disabled={result.recommendedDwellHours === null}
        onClick={applySafeTurnback}>
        <RotateCcw size={15} aria-hidden="true" />Apply safe turn-back time
      </button>}
      {appliedNotice && <p className="appliedNotice" role="status">{appliedNotice}</p>}
      {result.returnTripTrap && result.recommendedDwellHours === null &&
        <small className="noTurnback">No earlier dwell keeps the return below NO-GO. Choose an earlier departure window.</small>}
    </div>

    <div className="timelineBoard" aria-label="Round-trip timeline">
      <TimelineRow label="Outbound leg" samples={result.outbound} directionLabel={outboundLabel} />
      <div className="dwellBlock" data-hours={result.dwell.hours}>
        <Clock size={16} aria-hidden="true" />
        <div>
          <b>Dwell at {destination.shortName} · {result.dwell.hours}h</b>
          <span>{formatIstRange(result.dwell.startIso, result.dwell.endIso)} IST · arrived {arrivalLabel}</span>
        </div>
        <ArrowLeftRight size={15} aria-hidden="true" />
      </div>
      <TimelineRow label="Return leg" samples={result.inbound} directionLabel={inboundLabel} />
    </div>

    <div className="exposureGrid" aria-label="Net corridor exposure summary">
      <div className="exposureCard" data-exposure="peak-snow"><small>Peak snowfall</small><b>{result.exposure.peakSnowRateCmHr.toFixed(2)} <span>cm/hr</span></b></div>
      <div className="exposureCard" data-exposure="lowest-temp"><small>Lowest temperature</small><b>{result.exposure.lowestTempC.toFixed(1).replace("-", "−")} <span>°C</span></b></div>
      <div className="exposureCard" data-exposure="black-ice"><small>Black-ice exposure</small><b>{result.exposure.blackIceExposureMinutes} <span>min</span></b></div>
      <div className="exposureCard" data-exposure="providers"><small>Provider disagreement</small><b>{result.exposure.providerDisagreement}</b></div>
    </div>

    <p className="sectionCaption">Outbound <b data-status={result.outboundWorst}>{STATUS_LABEL[result.outboundWorst]}</b> · Return <b data-status={result.returnWorst}>{STATUS_LABEL[result.returnWorst]}</b> · Simulated replay, not an official road status.</p>
  </section>;
}

export function scenarioTrapAtDefault(forecast: HourlyCorridorForecast, vehicleClass: VehicleClassId) {
  const result = simulateRoundTrip(forecast, { departureHourOffset: 3, dwellHours: 4, vehicleProfile: vehicleClass, direction: "MANALI_TO_SISSU" });
  return { trap: result.returnTripTrap, checkpoint: result.trapCheckpoint as CorridorCheckpointId | null, status: statusTone(result.returnWorst) };
}
