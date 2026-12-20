import "./bhalu.css";

export function Bhalu({alert=false,size=48}:{alert?:boolean;size?:number}) {
  return (
    <svg
      className={alert ? "bhalu bhaluAlert" : "bhalu"}
      data-alert={alert ? "true" : "false"}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      {/* Crown fluff */}
      <path d="M28.6 9.4 C29.2 5.9 31.2 4.6 32.8 6.5 C34.6 4.4 37 5.8 37.4 9.4 Z" fill="#1e3454"/>

      {/* Asymmetrical ears: left is always folded, right raises in alert pose. */}
      <g>
        <path d="M16.5 11.8 C11.6 12.8 7.8 17.2 7.2 23.6 C6.9 27.4 8.8 30.6 12 31.8 C14 27.2 15.8 21.4 19.2 16.4 Z" fill="#1e3454"/>
        <path d="M14.2 15.6 C11 18.4 9.8 22.4 10.6 26.6 C12.4 23 14.6 19.8 17.2 17.4 Z" fill="#0f1e35"/>
        <path d="M16.8 12.8 C12.6 14.2 9.6 17.8 8.8 22.6" stroke="#456592" strokeWidth="1.15" strokeLinecap="round" opacity="0.85"/>
      </g>
      {alert ? (
        <g>
          <path d="M45.2 13.8 C45.6 9 48.2 5.2 52.2 3.8 C55.6 6.8 57.4 11.6 56.8 18 C56.4 21.8 54.8 25 52 27.4 C50.8 22.4 48.6 17.6 45.2 13.8 Z" fill="#1e3454"/>
          <path d="M48.6 13.2 C49.2 10 50.6 7.6 52.3 6.4 C54.4 8.8 55.6 12.2 55.2 16.4 C54.8 19.2 53.8 21.6 52.4 23.4 C51.6 19.6 50.4 16.2 48.6 13.2 Z" fill="#cf9462"/>
          <path d="M52.3 6.4 C54.4 8.8 55.6 12.2 55.2 16.4 C54.8 19.2 53.8 21.6 52.4 23.4 C52.7 18.4 52.5 12.4 50.8 8.2 Z" fill="#a86f44" opacity="0.75"/>
          <path d="M47.4 13.2 C47.8 9.4 49.8 6.4 52.2 5" stroke="#5a7da9" strokeWidth="1.15" strokeLinecap="round" opacity="0.9"/>
          <path d="M51.2 12.4 C52 14 52.8 15.8 53.2 17.8" stroke="#8f5d3a" strokeWidth="0.85" strokeLinecap="round" opacity="0.8"/>
        </g>
      ) : (
        <g>
          <path d="M47.2 12.4 C52.4 12.8 56.6 17.4 57.4 23.8 C57.8 27.4 56.2 30.6 53 32 C51.8 27.2 50.2 22 46 17 Z" fill="#1e3454"/>
          <path d="M50 15 C53.6 16.6 55.8 20.2 56.2 24.4 C55.4 21.8 53.2 18.8 50.2 16.8 Z" fill="#456592" opacity="0.75"/>
          <path d="M48.8 16 C51.8 19.2 53.8 23.6 54.9 28.6" stroke="#0c172a" strokeWidth="1.1" strokeLinecap="round" opacity="0.85"/>
          <path d="M47.4 13.2 C51.8 14.2 55.2 17.8 56.2 22.8" stroke="#456592" strokeWidth="1.1" strokeLinecap="round" opacity="0.8"/>
        </g>
      )}

      {/* Fluffy head silhouette */}
      <path d="M32 7.6 C34.8 5.8 38.6 6 41.2 8.4 C44.8 7.4 48.4 9.6 49.2 13.2 C52.4 14.4 54.4 17.6 53.8 21.2 C56 24 56.2 28.4 54.2 31.6 C55.4 35.4 53.8 39.6 50.6 41.8 C49.8 45.2 46.8 47.8 43.2 48 C40.6 50.4 36.6 51 32 49.8 C27.4 51 23.4 50.4 20.8 48 C17.2 47.8 14.2 45.2 13.4 41.8 C10.2 39.6 8.6 35.4 9.8 31.6 C7.8 28.4 8 24 10.2 21.2 C9.6 17.6 11.6 14.4 14.8 13.2 C15.6 9.6 19.2 7.4 22.8 8.4 C25.4 6 29.2 5.8 32 7.6 Z" fill="#1e3454"/>

      {/* Rim light and fur wisps */}
      <path d="M14.8 13.2 C15.6 9.6 19.2 7.4 22.8 8.4 C25.4 6 29.2 5.8 32 7.6 C34.8 5.8 38.6 6 41.2 8.4 C44.8 7.4 48.4 9.6 49.6 13.6" stroke="#5b7fae" strokeWidth="1.2" strokeLinecap="round" opacity="0.85"/>
      <path d="M28.4 14.8 C29.2 11.6 31.2 10.2 32 12.4 C32.8 10.2 34.8 11.6 35.6 14.8" stroke="#42638f" strokeWidth="1.45" strokeLinecap="round" opacity="0.9"/>
      <path d="M15.4 31.8 C17.4 31.2 19.4 32.2 20.2 34.2" stroke="#42638f" strokeWidth="1.4" strokeLinecap="round" opacity="0.85"/>
      <path d="M14.4 37.2 C16.2 37.1 17.9 38.2 18.7 40" stroke="#3a5a86" strokeWidth="1.3" strokeLinecap="round" opacity="0.75"/>
      <path d="M48.6 31.8 C46.6 31.2 44.6 32.2 43.8 34.2" stroke="#42638f" strokeWidth="1.4" strokeLinecap="round" opacity="0.8"/>
      <path d="M49.6 37.2 C47.8 37.1 46.1 38.2 45.3 40" stroke="#3a5a86" strokeWidth="1.3" strokeLinecap="round" opacity="0.7"/>

      {/* Cream muzzle */}
      <path d="M32 26.8 C29.4 26.8 27.2 28.2 26 30.4 C22.6 31.2 19.8 34.2 19.4 38 C19 42.4 21.8 45.8 25.8 46.4 C27.4 48.2 29.6 49 32 49 C34.4 49 36.6 48.2 38.2 46.4 C42.2 45.8 45 42.4 44.6 38 C44.2 34.2 41.4 31.2 38 30.4 C36.8 28.2 34.6 26.8 32 26.8 Z" fill="#f8ecd6"/>
      <path d="M20.2 39 C20.8 42.8 23.4 45.4 27.2 46.2 C24 46.2 21 44 20.2 39 Z" fill="#e5cfae" opacity="0.8"/>
      <path d="M43.8 39 C43.2 42.8 40.6 45.4 36.8 46.2 C40 46.2 43 44 43.8 39 Z" fill="#e5cfae" opacity="0.8"/>

      {/* Watchful eyes with highlights; group blinks unless alert. */}
      <g className="bhaluEyes">
        <ellipse cx="23.8" cy="25.4" rx="3.3" ry="3.6" fill="#0b1526"/>
        <ellipse cx="23.8" cy="25.8" rx="2.15" ry="2.25" fill="#6b452b"/>
        <ellipse cx="23.8" cy="25.4" rx="1.45" ry="1.7" fill="#0a1322"/>
        <circle cx="22.65" cy="24.15" r="1.05" fill="#ffffff"/>
        <circle cx="24.75" cy="26.55" r="0.42" fill="#ffeacb" fillOpacity="0.9"/>

        <ellipse cx="40.2" cy="25.4" rx="3.3" ry="3.6" fill="#0b1526"/>
        <ellipse cx="40.2" cy="25.8" rx="2.15" ry="2.25" fill="#6b452b"/>
        <ellipse cx="40.2" cy="25.4" rx="1.45" ry="1.7" fill="#0a1322"/>
        <circle cx="39.05" cy="24.15" r="1.05" fill="#ffffff"/>
        <circle cx="41.15" cy="26.55" r="0.42" fill="#ffeacb" fillOpacity="0.9"/>
      </g>

      {/* Tan eyebrows */}
      <path d="M20.2 21.4 C21.2 18.8 24 17.6 27.2 18.6 C28 18.9 28.2 19.8 27.4 20.2 C24.8 20.2 22.6 21.2 21.4 22.6 C20.6 22.4 20.2 22 20.2 21.4 Z" fill="#d79c5e"/>
      <path d="M43.8 21.4 C42.8 18.8 40 17.6 36.8 18.6 C36 18.9 35.8 19.8 36.6 20.2 C39.2 20.2 41.4 21.2 42.6 22.6 C43.4 22.4 43.8 22 43.8 21.4 Z" fill="#d79c5e"/>
      <path d="M21.6 20.4 C22.8 19.3 24.6 18.8 26.4 19.1" stroke="#f1c086" strokeWidth="0.75" strokeLinecap="round" opacity="0.85"/>
      <path d="M42.4 20.4 C41.2 19.3 39.4 18.8 37.6 19.1" stroke="#f1c086" strokeWidth="0.75" strokeLinecap="round" opacity="0.85"/>

      {/* Navy nose and gentle mouth */}
      <path d="M27.4 35.2 C27.6 33.2 29.6 32.2 32 32.2 C34.4 32.2 36.4 33.2 36.6 35.2 C36.8 37 34.8 39 33 40.3 C32.4 40.7 31.6 40.7 31 40.3 C29.2 39 27.2 37 27.4 35.2 Z" fill="#172b49"/>
      <ellipse cx="30.4" cy="34.4" rx="1.45" ry="0.7" fill="#5d7fa9" fillOpacity="0.9"/>
      <path d="M29.2 36.6 C29.8 36.3 30.4 36.4 30.8 36.8" stroke="#0c1a30" strokeWidth="0.8" strokeLinecap="round" opacity="0.75"/>
      <path d="M34.8 36.6 C34.2 36.3 33.6 36.4 33.2 36.8" stroke="#0c1a30" strokeWidth="0.8" strokeLinecap="round" opacity="0.75"/>
      <path d="M32 40.1 L32 43" stroke="#2a3d58" strokeWidth="1.2" strokeLinecap="round"/>
      <path d="M32 43 C30.6 44.8 28.4 45.1 26.8 43.8" stroke="#2a3d58" strokeWidth="1.2" strokeLinecap="round"/>
      <path d="M32 43 C33.4 44.8 35.6 45.1 37.2 43.8" stroke="#2a3d58" strokeWidth="1.2" strokeLinecap="round"/>
      <path d="M29.4 46.6 C30.6 47.3 33.4 47.3 34.6 46.6" stroke="#fff9ed" strokeWidth="0.9" strokeLinecap="round" opacity="0.85"/>

      {/* Warm amber scarf with stitched alpine diamonds */}
      <path d="M11.6 46.8 C18.8 51.4 45.2 51.4 52.4 46.8 C54 50.4 55.4 54.2 54.6 58.2 C45.2 63.4 18.8 63.4 9.4 58.2 C8.6 54.2 10 50.4 11.6 46.8 Z" fill="#e3a03b"/>
      <path d="M11.6 46.8 C18.8 51.4 45.2 51.4 52.4 46.8 C53.2 48.6 53.8 50.4 54.1 52.2 C45.4 56.8 18.6 56.8 9.9 52.2 C10.2 50.4 10.8 48.6 11.6 46.8 Z" fill="#f3bb58"/>
      <path d="M11.8 47.2 C19 51.8 45 51.8 52.2 47.2" stroke="#ffd68a" strokeWidth="0.9" strokeLinecap="round" opacity="0.8"/>
      <path d="M11 57.6 C20 61.6 44 61.6 53 57.6" stroke="#bc731e" strokeWidth="1.4" strokeLinecap="round" opacity="0.55"/>
      <path d="M14.2 49.8 C13.2 52.4 13 55.2 13.8 58" stroke="#b56b18" strokeWidth="1.2" strokeLinecap="round" opacity="0.6"/>
      <path d="M44.6 52 C48.8 53 52.4 56.4 53.2 62 L47.4 62.9 C47 58.6 45.8 55.6 43.2 53.5 Z" fill="#cf8727"/>
      <path d="M45.2 52.4 C48.8 53.4 51.8 56.4 52.6 61.2" stroke="#f4bd5c" strokeWidth="1.05" strokeLinecap="round" opacity="0.9"/>
      <path d="M44.2 52.8 C46.8 55.6 48.4 59 49.2 62.6" stroke="#b56b18" strokeWidth="1" strokeLinecap="round" opacity="0.55"/>

      {/* Tiny alpine stitched diamonds */}
      <g stroke="#fff1d6" strokeWidth="0.9" strokeLinejoin="round">
        <path d="M16.6 54.9 L18.7 57 L16.6 59.1 L14.5 57 Z"/>
        <path d="M23.4 56.1 L25.5 58.2 L23.4 60.3 L21.3 58.2 Z"/>
        <path d="M30.1 56.6 L32.2 58.7 L30.1 60.8 L28 58.7 Z"/>
        <path d="M36.8 56.4 L38.9 58.5 L36.8 60.6 L34.7 58.5 Z"/>
      </g>
      <g fill="#fff1d6">
        <circle cx="16.6" cy="57" r="0.55"/>
        <circle cx="23.4" cy="58.2" r="0.55"/>
        <circle cx="30.1" cy="58.7" r="0.55"/>
        <circle cx="36.8" cy="58.5" r="0.55"/>
      </g>
    </svg>
  );
}
