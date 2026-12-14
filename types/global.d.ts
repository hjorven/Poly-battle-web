// Globale Werte, die das Spiel am window ablegt oder die per <script> kommen.
// Nur für die Typprüfung (npm run typecheck); wird nie ausgeliefert.
interface Window {
  /** supabase-js aus vendor/supabase/supabase.js */
  supabase?: any;
  /** Handy-Ansicht setzen (js/theme-init.js) */
  pbView?: (pref: string) => boolean;
  /** main.js hat gestartet (Fallback-Meldung in index.html) */
  pbBooted?: boolean;
  /** Zugriff für Tests und Admin-Werkzeuge */
  __pb?: any;
}
