import type { Lang, Signal, VehicleProfile } from "@passshift/shared";
import type { TripSelection } from "./tripContext";

export type TripStatus = "saved" | "upcoming" | "completed";
export interface Preferences {
  language?: Lang;
  vehicle?: VehicleProfile;
  selection?: TripSelection;
}
export interface TripAssessment {
  publishedAtUtc: string;
  outbound: Signal;
  inbound?: Signal;
  snowfallCm?: number;
  lowC?: number;
}
export interface SavedTrip {
  id: string;
  name: string;
  selection: TripSelection;
  status: TripStatus;
  savedAt: string;
  assessment?: TripAssessment;
}
export interface GarageVehicle { id: string; name: string; vehicle: VehicleProfile }
export interface ProfileAlert {
  id: string;
  tripId: string;
  leg: "outbound" | "return";
  status: "active" | "cancelled";
  consent: boolean;
}
export interface ProfileChange { id: string; tripId: string; message: string; at: string }
export interface ProfileData {
  preferences: Preferences;
  trips: SavedTrip[];
  garage: GarageVehicle[];
  alerts: ProfileAlert[];
  changes: ProfileChange[];
}
export const guestKey = "passshift.guest.profile.v1";
export const emptyProfile = (): ProfileData => ({preferences:{},trips:[],garage:[],alerts:[],changes:[]});
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): value is string => typeof value === "string";
const vehicle = (value: unknown): value is VehicleProfile => value === "2WD" || value === "4X4";
const date = (value: unknown): value is string => str(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const slot = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 3;
const signal = (value: unknown): value is Signal => value === "GO" || value === "CAUTION" || value === "HOLD";
const timestamp = (value: unknown): value is string => str(value) && Number.isFinite(Date.parse(value));
function selection(value: unknown): value is TripSelection {
  return record(value) && (value.mode === "LIVE" || value.mode === "REPLAY" || value.mode === "WHIPSAW") && date(value.date) && slot(value.slot) && vehicle(value.vehicle) &&
    (value.direction === "MANALI_TO_SISSU" || value.direction === "SISSU_TO_MANALI") &&
    ((value.returnDate === undefined && value.returnSlot === undefined) || (date(value.returnDate) && slot(value.returnSlot)));
}
function assessment(value: unknown): value is TripAssessment {
  return record(value) && timestamp(value.publishedAtUtc) && signal(value.outbound) && (value.inbound === undefined || signal(value.inbound)) &&
    (value.snowfallCm === undefined || (typeof value.snowfallCm === "number" && Number.isFinite(value.snowfallCm))) &&
    (value.lowC === undefined || (typeof value.lowC === "number" && Number.isFinite(value.lowC)));
}
function list<T>(value: unknown, valid: (item: unknown) => item is T): T[] {
  return Array.isArray(value) ? value.filter(valid) : [];
}
export function parseProfile(value: unknown): ProfileData {
  if (!record(value)) return emptyProfile();
  const prefs = record(value.preferences) ? value.preferences : {};
  const preferences: Preferences = {};
  if (prefs.language === "en" || prefs.language === "hi") preferences.language = prefs.language;
  if (vehicle(prefs.vehicle)) preferences.vehicle = prefs.vehicle;
  if (selection(prefs.selection)) preferences.selection = prefs.selection;
  return {
    preferences,
    trips: list(value.trips, (item): item is SavedTrip => record(item) && str(item.id) && str(item.name) && selection(item.selection) &&
      (item.status === "saved" || item.status === "upcoming" || item.status === "completed") && timestamp(item.savedAt) && (item.assessment === undefined || assessment(item.assessment))),
    garage: list(value.garage, (item): item is GarageVehicle => record(item) && str(item.id) && str(item.name) && vehicle(item.vehicle)),
    alerts: list(value.alerts, (item): item is ProfileAlert => record(item) && str(item.id) && str(item.tripId) &&
      (item.leg === "outbound" || item.leg === "return") && (item.status === "active" || item.status === "cancelled") && typeof item.consent === "boolean"),
    changes: list(value.changes, (item): item is ProfileChange => record(item) && str(item.id) && str(item.tripId) && str(item.message) && timestamp(item.at))
  };
}
export function readGuest(storage: Pick<Storage,"getItem">, key=guestKey): ProfileData {
  try { return parseProfile(JSON.parse(storage.getItem(key) ?? "null")); }
  catch { return emptyProfile(); }
}
export function writeGuest(storage: Pick<Storage,"setItem">, data: ProfileData, key=guestKey): boolean {
  try { storage.setItem(key, JSON.stringify(data)); return true; }
  catch { return false; }
}
export function tripId(s: TripSelection) {
  return [s.mode,s.date,s.slot,s.direction,s.vehicle,s.returnDate ?? "",s.returnSlot ?? ""].join("|");
}
export function upsert<T extends {id:string}>(items: T[], item: T): T[] {
  return [...items.filter(existing => existing.id !== item.id), item];
}
function merge<T>(remote: T[], guest: T[], key: (item: T) => string): T[] {
  const keys = new Set(remote.map(key));
  return [...remote, ...guest.filter(item => {
    const id = key(item);
    if (keys.has(id)) return false;
    keys.add(id);
    return true;
  })];
}
export function hasGuestData(data: ProfileData) {
  return !!(Object.keys(data.preferences).length || data.trips.length || data.garage.length || data.alerts.length || data.changes.length);
}
export function importGuest(remote: ProfileData, guest: ProfileData): ProfileData {
  return {
    preferences: {...guest.preferences,...remote.preferences},
    trips: merge(remote.trips,guest.trips,t => tripId(t.selection)),
    garage: merge(remote.garage,guest.garage,v => `${v.vehicle}|${v.name.trim().toLowerCase()}`),
    alerts: remote.alerts,
    changes: merge(remote.changes,guest.changes,c => c.id)
  };
}
export type ProfileEdit = (current: ProfileData) => ProfileData;
export interface ProfileEnvelope {version:number;profile:unknown}
export async function syncEdits(edits: readonly ProfileEdit[], load: () => Promise<ProfileEnvelope>, save: (version:number,profile:ProfileData) => Promise<ProfileEnvelope>, active: () => boolean) {
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!active()) return null;
    try {
      const remote = await load();
      if (!active()) return null;
      const next = edits.reduce((profile, edit) => edit(profile), parseProfile(remote.profile));
      const result = await save(remote.version,next);
      return active() ? parseProfile(result.profile) : null;
    } catch (error) { failure = error; }
  }
  if (!active()) return null;
  throw failure;
}
