import { useEffect, useState } from "react";
import { windows, canPlan } from "@passshift/shared/driver";
import type { TripContext } from "./tripContext";

// Development stays uncached so Vite and fixture servers keep their normal behavior.
if (import.meta.env.PROD && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope:"/", updateViaCache:"none" })
      .catch(error => console.warn("PassShift offline shell unavailable",error));
  },{once:true});
}

export function useOfflineState() {
  const [offline,setOffline] = useState(()=>!navigator.onLine);
  useEffect(()=>{
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener("online",sync);
    window.addEventListener("offline",sync);
    sync();
    return ()=>{
      window.removeEventListener("online",sync);
      window.removeEventListener("offline",sync);
    };
  },[]);
  return offline;
}

export function lowDataSummary(context: Pick<TripContext,"model"|"trip"|"selection"|"preview">, offline:boolean) {
  const {model,trip,selection,preview} = context;
  const head = model.head;
  const fresh = !offline && !preview && !model.busy && !model.error && !!head && !head.isStale &&
    head.windowDate === selection.date && head.mode === selection.mode;
  return {
    route:trip.outbound,
    mode:selection.mode === "LIVE" ? "Live" : "Historical replay",
    date:selection.date,
    vehicle:selection.vehicle,
    verdict:fresh && !model.elapsed ? head.signal : "Unverified",
    publishedAt:fresh ? head.publishedAtUtc : undefined,
    windows:windows.map((window,index)=>{
      const leg = head?.windows[index];
      return {time:window.time,selected:index===selection.slot,
        verdict:fresh && leg && canPlan(leg,model.now) ? leg.signal : "Unverified"};
    })
  };
}
