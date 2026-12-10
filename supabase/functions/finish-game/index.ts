import { createClient } from '@supabase/supabase-js';
import { Chess } from 'chess.js';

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
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in to finish this game.' }, 401);
    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = readKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
    const serviceKey = readKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
    if (!url || !anonKey || !serviceKey) return respond({ error: 'Game service is not configured.' }, 500);

    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return respond({ error: 'Your session is invalid. Sign in again.' }, 401);
    const userId = authData.user.id;
    const { gameId, reason = 'board' } = await request.json();
    if (typeof gameId !== 'string' || !['board', 'resign'].includes(reason)) return respond({ error: 'Invalid game request.' }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: game, error: gameError } = await admin.from('games').select('*').eq('id', gameId).single();
    if (gameError || !game) return respond({ error: 'Game not found.' }, 404);
    if (![game.white_player, game.black_player].includes(userId)) return respond({ error: 'Only a player in this game can finish it.' }, 403);
    if (game.status === 'finished' && game.rating_applied) return respond({ error: 'This game has already been rated.' }, 409);
    if (game.status !== 'active') return respond({ error: 'This game is not active.' }, 409);

    const { data: moveRows, error: movesError } = await admin.from('game_moves')
      .select('ply, player_id, uci, fen_after')
      .eq('game_id', gameId)
      .order('ply', { ascending: true });
    if (movesError) return respond({ error: 'Unable to verify the move history.' }, 500);

    const chess = new Chess();
    const rows = moveRows ?? [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const expectedPly = index + 1;
      const expectedPlayer = chess.turn() === 'w' ? game.white_player : game.black_player;
      if (row.ply !== expectedPly || row.player_id !== expectedPlayer || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(row.uci)) {
        return respond({ error: 'The stored move history could not be verified. No rating was changed.' }, 409);
      }
      const move = chess.move({
        from: row.uci.slice(0, 2),
        to: row.uci.slice(2, 4),
        promotion: row.uci[4] || 'q',
      });
      if (!move || chess.fen() !== row.fen_after) {
        return respond({ error: 'The stored move history is not a legal game. No rating was changed.' }, 409);
      }
    }

    if (chess.fen() !== game.fen) return respond({ error: 'The final board does not match the verified move history.' }, 409);
    let result: '1-0' | '0-1' | '1/2-1/2';
    if (reason === 'resign') {
      result = userId === game.white_player ? '0-1' : '1-0';
    } else {
      if (!chess.isGameOver()) return respond({ error: 'The position is not finished yet.' }, 409);
      if (chess.isCheckmate()) result = chess.turn() === 'w' ? '0-1' : '1-0';
      else result = '1/2-1/2';
    }

    const { data: rating, error: ratingError } = await admin.rpc('apply_elo_result', {
      p_game_id: gameId,
      p_result: result,
    });
    if (ratingError) return respond({ error: ratingError.message }, 409);
    const ratingChange = userId === game.white_player ? rating.white_rating_change : rating.black_rating_change;
    return respond({ result, ratingType: rating.rating_type, ratingChange, rating });
  } catch {
    return respond({ error: 'Unable to finish this game.' }, 400);
  }
});
