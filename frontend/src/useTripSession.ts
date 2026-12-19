import { REPLAY_DATE } from "@passshift/shared";
import { horizonDates } from "./history";
import type { Preferences } from "./profileStore";
import { tripParams, type TripSelection } from "./tripContext";
import { parseTripParams } from "./tripToolsHelpers";

type InitialTrip = Omit<TripSelection,"slot"> & {slot?:number};

export function initialTrip(search:string, preferences:Preferences, now:number):{selection:InitialTrip;notice:string;autoDay:boolean} {
  const query = new URLSearchParams(search);
  const shared = tripParams.some(param=>query.has(param));
  const mode = query.get("mode");
  const today = horizonDates(now)[0]!;
  let selection:InitialTrip = {
    mode:"LIVE", date:today, vehicle:preferences.vehicle ?? "2WD", direction:"MANALI_TO_SISSU"
  };
  let notice = "";
  let autoDay = true;
  if (shared) {
    const parsed = parseTripParams(query);
    if (parsed) {
      selection=parsed;
      autoDay=false;
    } else if (query.getAll("mode").length===1 && !tripParams.slice(1).some(param=>query.has(param)) &&
      (mode==="LIVE" || mode==="REPLAY" || mode==="WHIPSAW")) {
      selection={...selection,mode,date:mode==="LIVE" ? today : REPLAY_DATE};
      autoDay = mode === "LIVE";
    } else notice="Trip link inputs could not be restored. Review the selected day and windows.";
  } else if (preferences.selection) {
    selection={...preferences.selection,vehicle:preferences.vehicle ?? preferences.selection.vehicle};
  }
  return {selection,notice,autoDay};
}
