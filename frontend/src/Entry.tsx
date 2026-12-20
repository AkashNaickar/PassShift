import { AlpineStage } from "./AlpineStage";
import { useRef, useState, type ReactNode, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight, Eye, EyeOff, MapPin, X } from "lucide-react";
import { authConfigured, googleConfigured, signIn } from "./accountAuth";
import { VEHICLE_PROFILE_IDS, type VehicleClassId } from "@passshift/shared";
import { clearChoice, enterGuest, initialTraveler, openDevice, type Traveler } from "./deviceProfile";


export function Avatar({name}:{name:string}) {
  const hat = ["#e77842","#268982","#6374b7","#b64251"][name.length%4];
  return <span className="passportAvatar" aria-hidden="true">
    <svg viewBox="0 0 64 64" width="64" height="64" fill="none">
      <circle cx="32" cy="32" r="32" fill="#cfe6f3"/>
      <path fill="#fff" d="M0 43 14 25 25 45 49 23 64 41V64H0Z"/>
      <path fill="#152a41" d="M6 64Q8 50 21 48C10 43 10 18 32 17S53 43 44 48Q57 50 58 64Z"/>
      <rect x="17" y="21" width="30" height="27" rx="13" fill="#f3b988"/>
      <path d="M25 34v2m14-2v2m-10 5q3 3 6 0" stroke="#30253a" strokeWidth="2.4" strokeLinecap="round"/>
      <path fill={hat} d="M13 26Q14 9 32 9T51 26Z"/>
      <circle cx="32" cy="8" r="5" fill="#ffedbf"/>
      <rect x="12" y="21" width="40" height="9" rx="4" fill={hat}/>
      <path d="m16 25 4 2 4-3 4 3 4-3 4 3 4-3 4 3 4-2" stroke="#ffebcd" strokeWidth="2"/>
      <path d="M19 48Q31 56 45 48M41 53l4 11" stroke="#e58e34" strokeWidth="8" strokeLinecap="round"/>
      <path d="M18 49q13 7 28 0" stroke="#fff0ca" strokeWidth="2" strokeDasharray="3 3"/>
    </svg>
  </span>;
}

export function EntryGate({children}:{children:(user:Traveler,welcome:()=>void)=>ReactNode}) {
  const [user,setUser]=useState(initialTraveler);
  function welcome(){
    clearChoice();
    history.replaceState(null,"",location.pathname+"?welcome=1");
    setUser(null);
  }
  if (user) return children(user,welcome);
  return <Welcome enter={next=>{
    const url=new URL(location.href);
    url.searchParams.delete("welcome");
    history.replaceState(null,"",url);
    setUser(next);
  }}/>;
}

function Welcome({enter}:{enter:(user:Traveler)=>void}) {
  const cloud=authConfigured();
  const dialogRef=useRef<HTMLDialogElement>(null);
  const [signup,setSignup]=useState(false);
  const [visible,setVisible]=useState(false);
  const [vehicle,setVehicle]=useState<VehicleClassId>("2WD_HATCHBACK");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  function openAuth(mode:"signin"|"signup") {
    setSignup(mode==="signup");
    setError("");
    setVisible(false);
    setBusy(false);
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }
  async function submit(event:FormEvent<HTMLFormElement>,provider:"email"|"google"="email") {
    event.preventDefault();
    if (busy) return;
    const data=new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (cloud) { await signIn(provider); return; }
      const name=String(data.get("name")??"").trim();
      if (signup && !name) throw new Error("Enter a display name.");
      enter(await openDevice(String(data.get("email")),String(data.get("password")),signup ? {name,vehicle}:undefined));
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : "Unable to sign in here. You can continue as Guest.");
      setBusy(false);
    }
  }
  return <>
    <main className='summitWelcome'>
      <AlpineStage/>
      <header className='summitHeader'>
        <div className='summitBrand'><PortalMark/></div>
        <button type='button' className='summitSignIn' onClick={()=>openAuth("signin")}>Sign in <ArrowUpRight size={18} aria-hidden='true'/></button>
      </header>
      <section className='summitIntro'>
        <p className='summitRoute'><MapPin size={18} aria-hidden='true'/>Manali → Sissu · Atal Tunnel</p>
        <h1><span>When should</span><span className='summitAccent'>you cross?</span></h1>
        <p className='summitLead'>Compare snow, wind and road restrictions before you leave for the tunnel.</p>
        <p className='summitContext'>Dry in Manali? Snow and black ice can still block the road at 3,060 m.</p>
        <div className='summitActions'>
          <button type='button' className='summitGuest' onClick={()=>enter(enterGuest())}>Continue as Guest <ArrowRight size={20} aria-hidden='true'/></button>
          <small>No account needed</small>
        </div>
      </section>
      <footer className='summitFoot'>
        <span>Himachal Pradesh, India</span>
        <button type='button' className='summitAccount' onClick={()=>openAuth("signup")}>Create account</button>
      </footer>
    </main>
    <dialog
      ref={dialogRef}
      className='summitDialog'
      aria-labelledby='summitAuthTitle'
      onCancel={event=>{if(busy)event.preventDefault();}}
      onClose={event=>{event.currentTarget.querySelector('form')?.reset();setVisible(false);}}
      onClick={event=>{if(event.target===event.currentTarget&&!busy)event.currentTarget.close();}}
    >
      <button type='button' className='summitClose' aria-label='Close' disabled={busy} onClick={()=>dialogRef.current?.close()}><X size={18} aria-hidden='true'/></button>
      <form className='entryCard' onSubmit={event=>void submit(event,(event.nativeEvent as SubmitEvent).submitter?.id==="googleEntry"?"google":"email")}>
        <div className='entryHeading'>
          <h2 id='summitAuthTitle'>{signup?"Create your account":"Welcome back"}</h2>
        </div>
        {cloud ? <>
          <p>Sign in or create an account with our secure sign-in page.</p>
          <button disabled={busy} className='entryPrimary'>Continue with email <ArrowRight size={18}/></button>
          {googleConfigured() && <button disabled={busy} id='googleEntry' className='entryGuest'>Continue with Google</button>}
        </> : <>
          <div className='entrySwitch' data-create={signup}>{["Sign in","Create account"].map((label,i)=>
            <button type='button' key={label} disabled={busy} aria-pressed={signup===!!i} onClick={()=>{setSignup(!!i);setError("");setVisible(false);}}>{label}</button>)}</div>
          {signup && <label>Display name<input name='name' autoComplete='nickname' maxLength={40} required/></label>}
          <label>Email<input type='email' placeholder='you@example.com' name='email' autoComplete='username' required/></label>
          <label>Password<span className='entryPassword'><input placeholder='••••••••' name='password' autoComplete={signup?"new-password":"current-password"} minLength={8} required type={visible?"text":"password"}/>
            <button type='button' aria-label={visible?"Hide password":"Show password"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>
          {signup && <div role='group' aria-label='Default vehicle'>Default vehicle<div className='entryCars'>{VEHICLE_PROFILE_IDS.map((id,i)=>
            <button type='button' key={id} aria-pressed={vehicle===id} onClick={()=>setVehicle(id)}>{["2WD Hatch","2WD SUV","4×4","4×4+Chains"][i]}</button>)}</div></div>}
          {signup && <small>Use a unique device password of at least 8 characters.</small>}
          <button disabled={busy} className='entryPrimary'>{busy?"Opening…":signup?"Create account":"Sign in to PassShift"} <ArrowRight size={18}/></button>
        </>}
        {error && <p role='alert'>{error}</p>}
        <div className='entryQuick'>
          <button type='button' className='entryGuest' disabled={busy} onClick={()=>enter(enterGuest())}>
            <span>Continue as Guest</span><ArrowRight size={18}/>
          </button>
        </div>
      </form>
    </dialog>
  </>;
}

export function PortalMark() {
  return <>
    <img className="passEmblem" src="/pass.svg" width="32" height="32" alt=""/>
    <span className="passWordmark">PassShift</span>
  </>;
}
