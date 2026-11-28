import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'placeholder-key';

export const supabaseAdmin = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false },
});

export async function verifySupabaseToken(token: string) {
  if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
    throw new Error('Supabase is not configured on the server');
  }
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) {
    throw new Error('Invalid or expired authentication session');
  }
  return {
    uid: user.id,
    email: user.email || '',
    emailVerified: Boolean(user.email_confirmed_at),
    name: user.user_metadata?.full_name || user.user_metadata?.name || user.email || '',
  };
}
