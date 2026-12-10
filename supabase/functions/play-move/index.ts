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
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in to play online.' }, 401);
    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = readKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
    const serviceKey = readKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
    if (!url || !anonKey || !serviceKey) return respond({ error: 'Game service is not configured.' }, 500);

    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return respond({ error: 'Your session is invalid. Sign in again.' }, 401);
    const userId = authData.user.id;
    const { gameId, uci } = await request.json();
    if (typeof gameId !== 'string' || typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      return respond({ error: 'Invalid move request.' }, 400);
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: game, error: gameError } = await admin.from('games').select('*').eq('id', gameId).single();
    if (gameError || !game) return respond({ error: 'Game not found.' }, 404);
    if (game.status !== 'active') return respond({ error: 'This game is no longer active.' }, 409);
    if (![game.white_player, game.black_player].includes(userId)) return respond({ error: 'You are not a player in this game.' }, 403);

    const { data: moveRows, error: movesError } = await admin.from('game_moves')
      .select('ply, player_id, uci, fen_after')
      .eq('game_id', gameId)
      .order('ply', { ascending: true });
    if (movesError) return respond({ error: 'Unable to verify the game history.' }, 500);

    const chess = new Chess();
    const rows = moveRows ?? [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const expectedPly = index + 1;
      const expectedPlayer = chess.turn() === 'w' ? game.white_player : game.black_player;
      if (row.ply !== expectedPly || row.player_id !== expectedPlayer || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(row.uci)) {
        return respond({ error: 'The existing move history is inconsistent.' }, 409);
      }
      const replayed = chess.move({
        from: row.uci.slice(0, 2),
        to: row.uci.slice(2, 4),
        promotion: row.uci[4] || 'q',
      });
      if (!replayed || chess.fen() !== row.fen_after) return respond({ error: 'The existing move history is not legal.' }, 409);
    }

    if (chess.fen() !== game.fen) return respond({ error: 'The board is out of sync. Reload this game.' }, 409);
    const expectedPlayer = chess.turn() === 'w' ? game.white_player : game.black_player;
    if (expectedPlayer !== userId) return respond({ error: 'It is not your turn.' }, 403);
    if (chess.isGameOver()) return respond({ error: 'This game has already ended.' }, 409);

    const beforeFen = chess.fen();
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    if (!move) return respond({ error: 'Illegal move.' }, 422);

    const { data: committed, error: commitError } = await admin.rpc('commit_game_move', {
      p_game_id: gameId,
      p_player_id: userId,
      p_expected_fen: beforeFen,
      p_uci: `${move.from}${move.to}${move.promotion || ''}`,
      p_san: move.san,
      p_fen_after: chess.fen(),
      p_pgn: chess.pgn(),
    });
    if (commitError) return respond({ error: commitError.message }, 409);
    return respond({ ...committed, san: move.san, isGameOver: chess.isGameOver(), isCheckmate: chess.isCheckmate(), isDraw: chess.isDraw() });
  } catch {
    return respond({ error: 'Unable to commit this move.' }, 400);
  }
});
