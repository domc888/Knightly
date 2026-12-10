# Knightly Chess

A Chess.com-inspired chess platform with an original visual identity. The frontend is intentionally the main focus: responsive dashboard, a custom filled vector-style chess-piece PNG set, extensive appearance controls, board animations, synthesized move sounds, player profiles, social play and a dedicated coaching area.

## Requirements

- Node.js 20.19 or newer
- A Supabase project for accounts, friends, challenges, live games, spectating and rating storage
- Supabase CLI for deploying the Edge Functions

## Run locally

```bash
npm install
cp .env.example .env
```

Add your Supabase Project URL and publishable key to `.env`, then run:

```bash
npm run dev
```

The board, local two-player mode and built-in practice opponent can be used without Supabase. Social and account features require the backend.

## Supabase setup

1. Create a Supabase project.
2. Open **SQL Editor** and run the complete `supabase/schema.sql` file.
3. Copy the Project URL and **publishable** key into `.env`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
```

4. Install and authenticate the Supabase CLI, then link the project:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
```

5. Supabase provides the project URL and API keys to hosted Edge Functions automatically. The functions accept the current `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` environment values and the legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` names. For local Edge Function development, place the corresponding values in `supabase/functions/.env` and never commit that file. The file is ignored by Git. The secret/service-role key must never be placed in browser code, `.env` Vite variables or Vercel client environment variables.

6. Deploy all four Edge Functions:

```bash
supabase functions deploy login-by-username --no-verify-jwt
supabase functions deploy play-move
supabase functions deploy finish-game
supabase functions deploy matchmake
```

`login-by-username` maps a public username to the associated Auth account without returning the account email to the browser. `play-move` verifies turn ownership and legal movement, then atomically commits each online move. `finish-game` replays the saved move sequence and applies Elo through a service-role-only database function. `matchmake` pairs players with a nearby rating for the selected time control.

## Deploy to Vercel

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Use the default Vite settings: build command `npm run build`, output directory `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under **Project → Settings → Environment Variables**.
5. Deploy.

The included `vercel.json` rewrites client-side routes to `index.html`. There is no Netlify configuration in this project.

## Included features

- Custom dashboard and responsive navigation.
- Twelve custom transparent PNG chess pieces in a simple, solid-filled Staunton-inspired style with clean outlines.
- Appearance settings saved locally: four interface themes, five accent colors, nine board palettes, two piece styles, three piece sizes, three board sizes, compact/comfortable density, coordinates, legal-move hints, animations and sound.
- Legal chess movement, captures, castling, en passant, promotion, move list, clocks, board flip and terminal-position detection through `chess.js`.
- Built-in practice opponent using a lightweight two-ply heuristic. It is not Stockfish or a tournament-strength engine.
- Accounts with unique usernames, email sign-up, email login and username login.
- Public player profiles, editable usernames and display names, rapid/blitz ratings, game record and leaderboard.
- Friend requests, online presence, direct messages, friend challenges and live spectating through Supabase Realtime.
- Ranked matchmaking for 3+0, 5+0 and 10+0 games, pairing players within a 250-point rating band.
- Elo updates for verified online games: 3+0 and 5+0 use Blitz; 10+0 uses Rapid; the K-factor is 32.
- Coaching section with tactics, strategy and endgame lessons, plus brief rule-based move feedback during games.

## Important implementation notes

- The built-in computer opponent is a lightweight practice bot, not an engine-level opponent.
- Coaching feedback is heuristic guidance based on the move and position. It is not a full engine evaluation and should not be treated as a precise centipawn score.
- Online moves are validated against the current turn and legal move history by the `play-move` Edge Function before a database transaction commits them. Online ratings are awarded only when the server can replay and verify the stored legal move sequence and confirm checkmate, draw or a player's resignation. Client-side flag falls are marked abandoned and are not rated because clocks are not yet server-authoritative.
- Online clock values are currently local to each browser. Do not use this version for cash prizes, official tournaments or competitive anti-cheat play.
- The browser only receives the Supabase publishable key. Keep the service-role key in Supabase Edge Function secrets.

## Project structure

```text
knightly/
├── index.html
├── package.json
├── vite.config.js
├── vercel.json
├── public/
│   ├── knightly-mark.svg
│   └── assets/pieces/       # 12 transparent chess-piece PNGs
├── src/
│   ├── main.js
│   ├── styles.css
│   └── lib/supabase.js
└── supabase/
    ├── config.toml
    ├── schema.sql
    └── functions/
        ├── login-by-username/
        ├── play-move/
        └── finish-game/
```
