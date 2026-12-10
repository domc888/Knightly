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
    const { identifier, password } = await request.json();
    const login = String(identifier ?? '').trim().toLowerCase();
    const secret = String(password ?? '');
    if (!login || !secret || secret.length > 200) return respond({ error: 'Invalid login credentials.' }, 400);

    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = readKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
    const serviceKey = readKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
    if (!url || !anonKey || !serviceKey) return respond({ error: 'Login service is not configured.' }, 500);

    const publicClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    let email = login;

    if (!login.includes('@')) {
      if (!/^[a-z0-9_]{3,20}$/.test(login)) return respond({ error: 'Invalid login credentials.' }, 401);
      const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: profile } = await admin.from('profiles').select('id').eq('username', login).maybeSingle();
      if (!profile?.id) return respond({ error: 'Invalid login credentials.' }, 401);
      const { data: userResult, error: userError } = await admin.auth.admin.getUserById(profile.id);
      if (userError || !userResult.user?.email) return respond({ error: 'Invalid login credentials.' }, 401);
      email = userResult.user.email;
    }

    const { data, error } = await publicClient.auth.signInWithPassword({ email, password: secret });
    if (error || !data.session) return respond({ error: 'Invalid login credentials.' }, 401);
    return respond({ session: data.session });
  } catch {
    return respond({ error: 'Invalid login credentials.' }, 400);
  }
});
