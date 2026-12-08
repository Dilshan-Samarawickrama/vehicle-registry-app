import { createClient } from '@supabase/supabase-js';

function resolveSupabaseUrl() {
  const raw = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

const supabaseUrl = resolveSupabaseUrl();
const supabaseAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const supabase = createClient(supabaseUrl, supabaseAnonKey);