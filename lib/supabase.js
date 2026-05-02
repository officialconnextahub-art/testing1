import { createClient } from '@supabase/supabase-js';

const FALLBACK_URL = 'https://hwgscisgrpvyvnienrin.supabase.co';
const FALLBACK_ANON_KEY = 'sb_publishable_czkyo7Cleb9B1RAv3O_Cmw_KjZT0cLU';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || FALLBACK_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || FALLBACK_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

