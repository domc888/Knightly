import { createClient } from '@supabase/supabase-js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
function readKey(legacyName: string, keySetName: string): string | undefined {
  const legacy = Deno.env.get(legacyName);
  if (legacy) return legacy;
  try {
    const keySet = JSON.parse(Deno.env.get(keySetName) || '{}') as Record<string, string>;
    return keySet.default || Object.values(keySet)[0];
  } catch {
    return undefined;
  }
}
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);
  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in to use ranked matchmaking.' }, 401);
    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = readKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
    const serviceKey = readKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
    if (!url || !anonKey || !serviceKey) return respond({ error: 'Matchmaking service is not configured.' }, 500);

    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return respond({ error: 'Your session is invalid. Sign in again.' }, 401);
    const userId = authData.user.id;
    const { action = 'join', timeControl = '10+0' } = await request.json();
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    if (action === 'cancel') {
      const { data, error } = await admin.rpc('leave_matchmaking', { p_user_id: userId });
      if (error) return respond({ error: error.message }, 409);
      return respond({ status: 'cancelled', changed: data });
    }
    if (!['3+0', '5+0', '10+0'].includes(timeControl)) return respond({ error: 'Choose a supported time control.' }, 400);

    const { data: profile, error: profileError } = await admin.from('profiles').select('rating, blitz_rating').eq('id', userId).single();
    if (profileError || !profile) return respond({ error: 'Your player profile could not be loaded.' }, 404);
    const rating = timeControl === '10+0' ? profile.rating : profile.blitz_rating;
    const { data, error } = await admin.rpc('join_matchmaking', {
      p_user_id: userId,
      p_rating: rating || 1200,
      p_time_control: timeControl,
    });
    if (error) return respond({ error: error.message }, 409);
    return respond(data);
  } catch {
    return respond({ error: 'Unable to join matchmaking.' }, 400);
  }
});
