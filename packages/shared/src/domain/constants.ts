/* PassShift 100X domain constants — the single source of truth for both UI and Lambda. */

export const CORRIDOR_CHECKPOINTS = [
  {
    id: "manali", name: "Manali (Mall / Bahang)", shortName: "Manali",
    latitude: 32.2432, longitude: 77.1892, elevationM: 2050, km: 0,
    note: "Last major fuel & chain rental hub."
  },
  {
    id: "solang", name: "Solang Valley", shortName: "Solang",
    latitude: 32.3161, longitude: 77.1573, elevationM: 2560, km: 13,
    note: "~12 km before the South Portal approach."
  },
  {
    id: "dhundi", name: "Dhundi", shortName: "Dhundi",
    latitude: 32.3578, longitude: 77.1297, elevationM: 2840, km: 21,
    note: "Steep avalanche and black-ice approach."
  },
  {
    id: "south_portal", name: "Atal Tunnel South Portal", shortName: "South Portal",
    latitude: 32.3642, longitude: 77.1331, elevationM: 3060, km: 25,
    note: "Tunnel entry; 9.02 km single-tube tunnel under Pir Panjal."
  },
  {
    id: "north_portal", name: "Atal Tunnel North Portal (Teling)", shortName: "North Portal",
    latitude: 32.4385, longitude: 77.1642, elevationM: 3071, km: 34,
    note: "Microclimate shock zone: Lahaul often differs sharply from Kullu."
  },
  {
    id: "sissu", name: "Sissu Village", shortName: "Sissu",
    latitude: 32.4774, longitude: 77.1290, elevationM: 3120, km: 40,
    note: "~5 km past North Portal; nearest fuel is Tandi on the Lahaul side."
  }
] as const;

export type CorridorCheckpointId = typeof CORRIDOR_CHECKPOINTS[number]["id"];
export const CORRIDOR_CHECKPOINT_IDS = CORRIDOR_CHECKPOINTS.map(point => point.id) as CorridorCheckpointId[];

export function corridorCheckpoint(id: CorridorCheckpointId) {
  return CORRIDOR_CHECKPOINTS.find(point => point.id === id)!;
}

export const ATAL_TUNNEL_LENGTH_KM = 9.02;

export const VEHICLE_PROFILE_IDS = [
  "2WD_HATCHBACK", "2WD_SUV", "LOCAL_TAXI_4X4", "AWD_4X4_CHAINS"
] as const;
export type VehicleClassId = typeof VEHICLE_PROFILE_IDS[number];

export interface VehicleClassProfile {
  id: VehicleClassId;
  label: string;
  shortLabel: string;
  legacyProfile: "2WD" | "4X4";
  maxSnowCm: number;
  blackIceSafe: boolean;
  maxWindKmh: number;
  clearanceLabel: string;
}

export const VEHICLE_PROFILES: Record<VehicleClassId, VehicleClassProfile> = {
  "2WD_HATCHBACK": {
    id: "2WD_HATCHBACK", label: "2WD Hatchback", shortLabel: "Hatchback", legacyProfile: "2WD",
    maxSnowCm: 4, blackIceSafe: false, maxWindKmh: 45,
    clearanceLabel: "Bumper-deep above 10 cm; unsafe on packed snow/ice"
  },
  "2WD_SUV": {
    id: "2WD_SUV", label: "2WD SUV", shortLabel: "2WD SUV", legacyProfile: "2WD",
    maxSnowCm: 8, blackIceSafe: false, maxWindKmh: 55,
    clearanceLabel: "High clearance but zero front traction on black ice"
  },
  "LOCAL_TAXI_4X4": {
    id: "LOCAL_TAXI_4X4", label: "Local 4×4 Taxi", shortLabel: "Local Taxi", legacyProfile: "4X4",
    maxSnowCm: 18, blackIceSafe: true, maxWindKmh: 65,
    clearanceLabel: "Recommended winter standard; chains required >8 cm"
  },
  "AWD_4X4_CHAINS": {
    id: "AWD_4X4_CHAINS", label: "4×4 + Chains", shortLabel: "4×4 + Chains", legacyProfile: "4X4",
    maxSnowCm: 25, blackIceSafe: true, maxWindKmh: 70,
    clearanceLabel: "Capable until BRO/Police portal closure (>25 cm or whiteout)"
  }
};

export function vehicleProfileForLegacy(legacy: "2WD" | "4X4"): VehicleClassId {
  return legacy === "4X4" ? "AWD_4X4_CHAINS" : "2WD_HATCHBACK";
}

export const EMERGENCY_CONTACTS = [
  { id: "national", label: "National Emergency", number: "112" },
  { id: "police", label: "Police", number: "100" },
  { id: "ambulance", label: "Ambulance", number: "108" },
  { id: "hpsdma", label: "Himachal Disaster / DEOC", number: "1077" },
  { id: "kullu-deoc", label: "Kullu District Emergency Ops (DEOC)", number: "01902-225630" },
  { id: "sp-kullu", label: "SP Kullu", number: "01902-224700" },
  { id: "sp-lahaul-spiti", label: "SP Lahaul & Spiti (Keylong)", number: "01900-222226" }
] as const;

export const FUEL_WARNINGS = [
  "Manali is the last major fuel and chain-rental hub before the corridor.",
  "After Manali, the next fuel station on the Lahaul side is Tandi (~35 km past North Portal).",
  "Do not assume a fuel stop at Sissu or North Portal; top up in Manali."
] as const;

export const CORRIDOR_SEGMENTS = [
  { id: "manali-solang", from: "manali", to: "solang", km: 13, minutes: 35, tunnel: false },
  { id: "solang-dhundi", from: "solang", to: "dhundi", km: 8, minutes: 20, tunnel: false },
  { id: "dhundi-south", from: "dhundi", to: "south_portal", km: 4, minutes: 15, tunnel: false },
  { id: "tunnel", from: "south_portal", to: "north_portal", km: ATAL_TUNNEL_LENGTH_KM, minutes: 15, tunnel: true },
  { id: "north-sissu", from: "north_portal", to: "sissu", km: 6, minutes: 15, tunnel: false }
] as const;

export const ONE_WAY_TRAVEL_MINUTES = CORRIDOR_SEGMENTS.reduce((total, segment) => total + segment.minutes, 0);
export const ONE_WAY_TRAVEL_HOURS = Number((ONE_WAY_TRAVEL_MINUTES / 60).toFixed(4));

/** Order of checkpoints from Manali to Sissu. */
export const CORRIDOR_ORDER = CORRIDOR_CHECKPOINTS.map(point => point.id) as CorridorCheckpointId[];
