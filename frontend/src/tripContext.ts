import type { Mode } from "@passshift/shared";
import type { VehicleProfile } from "@passshift/shared/traveler";
import type { Direction, Journey } from "./journey";
import type { Corridor } from "./useCorridor";
import type { useProfile } from "./useProfile";

// Only inputs cross sessions or travel in links. Date is YYYY-MM-DD in IST,
// slots are zero-based indexes in shared/driver.windows. A missing return is one-way.
export interface TripSelection {
  mode: Mode;
  date: string;
  slot: number;
  vehicle: VehicleProfile;
  direction: Direction;
  returnDate?: string;
  returnSlot?: number;
}

// useCorridor(initial?) and select(mode, requested?) accept the requested live
// date/slot. A normal mode switch leaves them unset so the forecast picks an
// upcoming default. A resumed plan keeps its original slot for revalidation.
// autoDay is set by initialTrip and applySelection: implicit defaults and stored
// preferences resolve to the earliest verified day with an upcoming window, while
// explicit shared links and saved-trip resumes preserve their exact date.
export type CorridorSelection = Partial<Pick<TripSelection,"mode"|"date"|"slot"|"vehicle">> & {
  autoDay?: boolean;
};

// Named export useProfile() owns account state, guest storage, auth and sync.
// Its return type is the single source for profile, trips and alert actions.
export type TripProfile = ReturnType<typeof useProfile>;

export interface TripContext {
  model: Corridor;
  trip: Journey;
  selection: TripSelection;
  profile: TripProfile;
  preview: boolean;
  resume: (selection: TripSelection) => void;
  setReturn: (date: string | null, slot?: number) => void;
  openAccount: () => void;
  openWatch: () => void;
  openPlanner: () => void;
  openEvidence: () => void;
}

// Named exports <AccountPanel .../>, <TripTools .../> and <Planner .../>.
export interface TripToolsProps { context: TripContext }
export interface AccountPanelProps extends TripToolsProps { close: () => void }
export interface PlannerProps extends TripToolsProps {
  model: Corridor;
  trip: Journey;
  back: number;
  setBack: (slot: number) => void;
}

// main reads these URL parameters on launch. Never include profile fields.
export const tripParams = ["mode","date","slot","vehicle","direction","returnDate","returnSlot"] as const;
