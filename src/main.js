import { Chess } from 'chess.js';
import { isSupabaseConfigured, supabase } from './lib/supabase.js';
import './styles.css';
import './redesign.css';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PIECES = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
};
const MATERIAL = { p: 100, n: 320, b: 335, r: 500, q: 900, k: 20000 };
const DEFAULT_SETTINGS = {
  theme: 'midnight', board: 'sage', accent: 'green', pieceStyle: 'porcelain',
  pieceScale: 'normal', density: 'comfortable',
  sound: true, animations: true, legalMoves: true, coordinates: true,
  boardSize: 'standard',
};
const savedSettings = (() => {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('knightly-settings') || '{}') }; }
  catch { return { ...DEFAULT_SETTINGS }; }
})();
const applySettings = settings => {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.board = settings.board;
  document.documentElement.dataset.boardSize = settings.boardSize;
  document.documentElement.dataset.accent = settings.accent || 'green';
  document.documentElement.dataset.pieceScale = settings.pieceScale || 'normal';
  document.documentElement.dataset.density = settings.density || 'comfortable';
  document.documentElement.dataset.animations = settings.animations ? 'on' : 'off';
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const initials = value => String(value || 'K').trim().split(/[\s_]+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase();
const fmtTime = seconds => `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`;

const state = {
  user: null,
  profile: null,
  page: 'home',
  friends: [],
  friendRequests: [],
  challenges: [],
  onlineUsers: new Set(),
  currentGame: null,
  currentGameId: null,
  gameMode: 'computer',
  playerColor: 'w',
  selected: null,
  lastMove: null,
  boardFlipped: false,
  moveHistory: [],
  gameMeta: null,
  isSpectating: false,
  activeChannel: null,
  presenceChannel: null,
  socialChannel: null,
  messageChannel: null,
  clockTimer: null,
  clocks: { w: 600, b: 600 },
  initialSeconds: 600,
  clockRunning: false,
  modal: null,
  messageFriend: null,
  messages: [],
  puzzleIndex: 0,
  puzzleGame: null,
  puzzleLine: [],
  puzzleStep: 0,
  toastTimer: null,
  matchmakingChannel: null,
  matchmakingOpening: false,
  matchmakingTimeControl: '10+0',
  settings: savedSettings,
  coachNote: 'Your coach is ready. Make a move and Knightly will give you a quick positional pointer.',
  audioContext: null,
};

function toast(message, kind = 'info') {
  let node = $('#toast');
  if (!node) {
    node = document.createElement('div');
    node.id = 'toast';
    document.body.append(node);
  }
  node.className = `toast toast-${kind} show`;
  node.textContent = message;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
}

function playSound(kind = 'move') {
  if (!state.settings.sound) return;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    state.audioContext ||= new AudioContext();
    const ctx = state.audioContext;
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime;
    const tones = kind === 'capture' ? [185, 130] : kind === 'check' ? [440, 554] : kind === 'finish' ? [523, 659, 784] : [310, 245];
    tones.forEach((frequency, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = kind === 'capture' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, now + index * 0.035);
      gain.gain.setValueAtTime(0.0001, now + index * 0.035);
      gain.gain.exponentialRampToValueAtTime(kind === 'capture' ? 0.055 : 0.035, now + index * 0.035 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.035 + (kind === 'finish' ? 0.19 : 0.11));
      oscillator.connect(gain); gain.connect(ctx.destination);
      oscillator.start(now + index * 0.035);
      oscillator.stop(now + index * 0.035 + 0.21);
    });
  } catch { /* Audio is optional; gameplay must never depend on it. */ }
}

function pieceMarkup(color, type, extraClass = '') {
  const key = `${color}${type}`;
  if (state.settings.pieceStyle === 'classic') return `<span class="piece ${color === 'w' ? 'white-piece' : 'black-piece'} ${extraClass}">${PIECES[key]}</span>`;
  return `<img class="piece-image ${color === 'w' ? 'white-piece' : 'black-piece'} ${extraClass}" src="/assets/pieces/${key}.png" alt="${color === 'w' ? 'White' : 'Black'} ${({k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn'})[type]}" draggable="false" />`;
}

function avatar(name, size = 'normal', online = false) {
  return `<span class="avatar avatar-${size}">${esc(initials(name))}${online ? '<i class="online-dot"></i>' : ''}</span>`;
}

function navItem(page, icon, label, badge = '') {
  return `<button class="nav-item ${state.page === page ? 'active' : ''}" data-page="${page}"><span class="nav-icon">${icon}</span><span>${label}</span>${badge ? `<span class="nav-badge">${badge}</span>` : ''}</button>`;
}

function getUsername() {
  return state.profile?.username || state.profile?.display_name || state.user?.email?.split('@')[0] || 'Guest';
}

function renderShell(content) {
  const username = getUsername();
  const isLoggedIn = Boolean(state.user);
  $('#app').innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <button class="brand" data-page="home" aria-label="Knightly home"><span class="brand-mark">♞</span><span>knightly</span></button>
        <button class="primary-play" data-action="new-computer"><span>＋</span> Play</button>
        <div class="nav-label">PLAY</div>
        <nav class="main-nav">
          ${navItem('home', '⌂', 'Home')}
          ${navItem('play', '♟', 'Play')}
          ${navItem('puzzles', '◈', 'Puzzles', 'NEW')}
          ${navItem('watch', '◉', 'Watch')}
          ${navItem('learn', '✦', 'Coach')}
          <button class="nav-item mobile-nav-item ${state.page === 'friends' ? 'active' : ''}" data-page="friends"><span class="nav-icon">♧</span><span>Friends</span></button>
        </nav>
        <div class="nav-label nav-label-spaced">SOCIAL</div>
        <nav class="main-nav">
          ${navItem('friends', '♧', 'Friends', state.friendRequests.length ? state.friendRequests.length : '')}
          ${navItem('leaderboard', '♜', 'Leaderboard')}
        </nav>
        <div class="sidebar-bottom">
          <div class="upgrade-card"><div class="upgrade-icon">✦</div><strong>Make every move count.</strong><p>Practice, play and improve your game.</p><button data-page="learn">Explore lessons <span>→</span></button></div>
          <button class="profile-mini" data-page="profile">${avatar(username, 'small', state.onlineUsers.has(state.user?.id))}<span class="profile-mini-text"><strong>${esc(username)}</strong><small>${isLoggedIn ? `${state.profile?.rating || 1200} rating` : 'Guest account'}</small></span><span class="more-dots">•••</span></button>
        </div>
      </aside>
      <div class="app-main">
        <header class="topbar">
          <div class="breadcrumbs"><span>KNIGHTLY</span><b>/</b><strong>${esc(state.page === 'home' ? 'HOME' : state.page.toUpperCase())}</strong></div>
          <div class="top-actions"><button class="icon-button settings-trigger" data-action="settings" title="Customize" aria-label="Customize">⚙</button><span class="connection-pill ${isSupabaseConfigured ? 'connected' : 'offline'}"><i></i>${isSupabaseConfigured ? (isLoggedIn ? 'Connected' : 'Backend ready') : 'Local mode'}</span>${isLoggedIn ? `<button class="user-top" data-page="profile">${avatar(username, 'tiny')}<span>${esc(username)}</span><b>${state.profile?.rating || 1200}</b></button><button class="icon-button" data-action="sign-out" title="Sign out">↪</button>` : `<button class="button button-quiet" data-action="auth">Log in</button><button class="button button-green" data-action="auth-signup">Sign up</button>`}</div>
        </header>
        <main class="content-area">${content}</main>
        <footer class="site-footer"><span>© ${new Date().getFullYear()} Knightly</span><span>Play fair. Think ahead.</span><span>Chess, made social.</span></footer>
      </div>
    </div>`;
}

function gameCard(title, subtitle, icon, action, tone = '') {
  return `<button class="mode-card ${tone}" data-action="${action}"><span class="mode-icon">${icon}</span><span class="mode-copy"><strong>${title}</strong><small>${subtitle}</small></span><span class="mode-arrow">→</span></button>`;
}

function homePage() {
  const name = getUsername();
  const friendsOnline = state.friends.filter(friend => state.onlineUsers.has(friend.id));
  const rating = state.profile?.rating || 1200;
  return `
    <section class="hero-card">
      <div class="hero-copy">
        <div class="eyebrow"><span class="eyebrow-pulse"></span> THE BOARD IS YOURS</div>
        <h1>Every move<br><em>means something.</em></h1>
        <p>Welcome ${esc(name)}. Find a match, build your rating, and make your next game count.</p>
        <div class="hero-actions"><button class="button button-accent button-large" data-action="new-computer">Play a game <span>↗</span></button><button class="button button-ghost button-large" data-page="learn">Meet your coach</button></div>
        <div class="hero-proof"><span class="proof-avatar">♞</span><span><strong>${state.user ? `${rating} ELO` : 'Your chess journey'}</strong><small>${state.user ? 'Rapid rating · keep climbing' : 'Create a profile to track every win'}</small></span></div>
      </div>
      <div class="hero-art" aria-hidden="true"><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><div class="hero-piece-glow"></div><img src="/assets/pieces/wk.png" alt="" class="hero-king"/><div class="hero-art-label"><span>01 / 64</span><b>Think ahead.</b></div><div class="hero-art-corner">KNIGHTLY<br>CHESS CLUB</div></div>
    </section>
    <section class="dashboard-layout">
      <div class="dashboard-main">
        <div class="section-heading"><div><span class="section-kicker">PICK YOUR PACE</span><h2>Start playing</h2></div><button class="text-link" data-page="play">All game modes <span>↗</span></button></div>
        <div class="quick-play-grid">
          <button class="quick-play-card quick-play-featured" data-action="ranked-match"><span class="quick-card-art"><img src="/assets/pieces/bn.png" alt=""/></span><span class="quick-card-copy"><small>RATED MATCHMAKING</small><strong>Play ranked</strong><em>Find an opponent near your Elo</em></span><span class="quick-card-arrow">↗</span></button>
          <button class="quick-play-card" data-action="open-challenge"><span class="quick-card-icon">⚔</span><span class="quick-card-copy"><small>YOUR PEOPLE</small><strong>Challenge a friend</strong><em>Send a private duel</em></span><span class="quick-card-arrow">↗</span></button>
          <button class="quick-play-card" data-page="puzzles"><span class="quick-card-icon">✳</span><span class="quick-card-copy"><small>TACTICS</small><strong>Solve a puzzle</strong><em>Train your calculation</em></span><span class="quick-card-arrow">↗</span></button>
          <button class="quick-play-card" data-page="watch"><span class="quick-card-icon">◉</span><span class="quick-card-copy"><small>LIVE ARENA</small><strong>Watch games</strong><em>Follow the community</em></span><span class="quick-card-arrow">↗</span></button>
        </div>
        <div class="section-heading section-heading-spaced"><div><span class="section-kicker">LEVEL UP YOUR GAME</span><h2>Build better habits</h2></div><button class="text-link" data-page="learn">Open coaching <span>↗</span></button></div>
        <div class="training-strip"><div class="training-symbol">✦</div><div class="training-copy"><small>KNIGHTLY COACH</small><strong>Understand the why behind every move.</strong><span>Short lessons, tactical themes and practical feedback after your games.</span></div><button class="button button-light" data-page="learn">Explore coaching <span>↗</span></button></div>
      </div>
      <aside class="dashboard-side">
        <section class="surface-card rating-card"><div class="surface-card-head"><span class="section-kicker">YOUR RAPID RATING</span><span class="rating-trend">ELO</span></div><strong class="rating-big">${state.user ? rating : '—'}</strong><div class="rating-foot"><span>${state.user ? 'Provisional profile rating' : 'Sign in to start tracking'}</span><button data-page="profile">View profile ↗</button></div><div class="rating-track"><i style="width:${Math.max(8, Math.min(96, (rating - 600) / 18))}%"></i></div><div class="rating-levels"><span>600</span><span>1200</span><span>1800+</span></div></section>
        <section class="surface-card community-card"><div class="surface-card-head"><div><span class="section-kicker">YOUR COMMUNITY</span><h3>Friends online <span class="count-pill">${friendsOnline.length}</span></h3></div><button class="small-icon-button" data-page="friends">＋</button></div>
          ${!state.user ? `<div class="empty-state compact"><strong>Build your chess circle</strong><p>Create an account to add friends, see who's online and send duels.</p><button class="button button-accent button-full" data-action="auth-signup">Create account</button></div>` : friendsOnline.length ? `<div class="friend-list">${friendsOnline.slice(0,4).map(friend => `<div class="friend-row">${avatar(friend.username,'normal',true)}<span class="friend-name"><strong>${esc(friend.username)}</strong><small>Online · ${friend.rating || 1200} ELO</small></span><button class="small-icon-button" data-action="challenge" data-id="${friend.id}" title="Challenge">⚔</button></div>`).join('')}</div>` : `<div class="empty-state compact"><strong>No friends online yet</strong><p>Add friends to see them here and start a duel.</p><button class="text-link" data-page="friends">Find players ↗</button></div>`}
        </section>
        <section class="surface-card live-card"><div class="surface-card-head"><div><span class="section-kicker">IN THE ARENA</span><h3>Live games</h3></div><button class="text-link" data-page="watch">Watch all</button></div><div id="home-live-games"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></section>
      </aside>
    </section>`;
}


function playPage() {
  return `<section class="page-heading"><div><span class="section-kicker">PLAY CHESS</span><h1>Choose your match.</h1><p>Play a relaxed game, test your rating or invite someone to the board.</p></div></section>
    <div class="play-mode-grid">
      ${gameCard('Play ranked', 'Find an opponent near your rating', '⚡', 'ranked-match', 'mode-featured')}
      ${gameCard('Play vs computer', 'Practice against a tactical opponent', '♞', 'new-computer')}
      ${gameCard('Challenge a friend', 'Private live duel with your friends', '⚔', 'open-challenge')}
      ${gameCard('Local two-player', 'Share one board on this device', '♟', 'new-local')}
      ${gameCard('Watch live games', 'Spectate matches in real time', '◉', 'view-watch')}
    </div>
    <section class="surface-card recent-games"><div class="panel-heading"><div><span class="section-kicker">YOUR MATCH LOG</span><h3>Recent games</h3></div><span class="muted-label">LATEST RESULTS</span></div><div id="play-recent-games">${state.user ? '<div class="empty-state"><strong>Loading your games…</strong></div>' : '<div class="empty-state"><strong>Sign in to keep your game history</strong><p>Your rated matches and results will appear here.</p><button class="text-link" data-action="auth">Log in ↗</button></div>'}</div></section>`;
}


function friendsPage() {
  if (!isSupabaseConfigured) return backendPrompt('Friends need a connected backend', 'Connect Supabase to create accounts, send friend requests and keep online status in sync.');
  if (!state.user) return authPrompt('Sign in to build your chess circle', 'Your friends list, online presence and direct challenges are attached to your account.');
  const accepted = state.friends.map(friend => `<div class="friend-card">${avatar(friend.username, 'large', state.onlineUsers.has(friend.id))}<div class="friend-card-info"><strong>${esc(friend.username)}</strong><span>${state.onlineUsers.has(friend.id) ? '<i class="status-dot"></i> Online' : 'Offline'} · ${friend.rating || 1200} rating</span></div><div class="friend-card-actions"><button class="button button-outline button-small" data-action="message" data-id="${friend.id}" data-name="${esc(friend.username)}">Message</button><button class="button button-green button-small" data-action="challenge" data-id="${friend.id}">Challenge</button></div></div>`).join('');
  const requests = state.friendRequests.map(request => `<div class="friend-card request-card">${avatar(request.username, 'large')}<div class="friend-card-info"><strong>${esc(request.username)}</strong><span>Wants to connect</span></div><div class="friend-card-actions"><button class="button button-outline button-small" data-action="decline-friend" data-id="${request.requestId}">Decline</button><button class="button button-green button-small" data-action="accept-friend" data-id="${request.requestId}">Accept</button></div></div>`).join('');
  const challenges = state.challenges.map(challenge => `<div class="friend-card challenge-card">${avatar(challenge.senderName || 'Player', 'large')}<div class="friend-card-info"><strong>${esc(challenge.senderName || 'Player')} challenged you</strong><span>${esc(challenge.time_control || '10+0')} · ${challenge.senderRating || 1200} rating</span></div><div class="friend-card-actions"><button class="button button-outline button-small" data-action="decline-challenge" data-id="${challenge.id}">Decline</button><button class="button button-green button-small" data-action="accept-challenge" data-id="${challenge.id}">Accept</button></div></div>`).join('');
  return `<section class="page-heading heading-with-action"><div><span class="section-kicker">YOUR COMMUNITY</span><h1>Friends.</h1><p>Find your people, send a challenge and make it a good game.</p></div><button class="button button-green" data-action="add-friend">＋ Add friend</button></section>
    ${challenges ? `<section class="panel-card list-panel"><div class="panel-heading"><div><span class="section-kicker">YOUR INVITATIONS</span><h3>Game challenges</h3></div><span class="count-pill">${state.challenges.length}</span></div><div class="social-list">${challenges}</div></section>` : ''}
    ${requests ? `<section class="panel-card list-panel"><div class="panel-heading"><div><span class="section-kicker">CONNECTIONS</span><h3>Friend requests</h3></div><span class="count-pill">${state.friendRequests.length}</span></div><div class="social-list">${requests}</div></section>` : ''}
    <section class="panel-card list-panel"><div class="panel-heading"><div><span class="section-kicker">YOUR CHESS CIRCLE</span><h3>All friends <span class="count-pill">${state.friends.length}</span></h3></div><button class="button button-outline button-small" data-action="add-friend">＋ Add friend</button></div>${accepted ? `<div class="social-list">${accepted}</div>` : `<div class="empty-state"><span class="empty-symbol">♧</span><strong>No friends yet</strong><p>Search for a Knightly username and send a friend request.</p><button class="button button-green" data-action="add-friend">Find a friend</button></div>`}</section>`;
}

function watchPage() {
  return `<section class="page-heading"><div><span class="section-kicker">SPECTATOR LOUNGE</span><h1>Watch the action.</h1><p>Follow live games and see every move as it happens.</p></div></section><div id="watch-games" class="watch-grid"><div class="panel-card loading-card">Loading live games…</div></div>`;
}

function leaderboardPage() {
  return `<section class="page-heading"><div><span class="section-kicker">THE LADDER</span><h1>Leaderboard.</h1><p>See who's making the strongest moves.</p></div></section><section class="panel-card leaderboard-panel"><div class="panel-heading"><div><span class="section-kicker">GLOBAL RANKINGS</span><h3>Top players</h3></div><span class="muted-label">RAPID RATING</span></div><div id="leaderboard-rows"><div class="empty-state"><span class="empty-symbol">♜</span><strong>Loading players</strong></div></div></section>`;
}

const PUZZLES = [
  { fen: '6k1/8/8/8/8/5Q2/8/6K1 w - - 0 1', line: ['f3a8'], title: 'Find the finish', description: 'White to move. Find the strongest move.' },
  { fen: '6k1/8/8/8/8/4Q3/8/6K1 w - - 0 1', line: ['e3e8'], title: 'A queen invasion', description: 'Look for the move that puts Black in trouble.' },
];

function puzzlesPage() {
  const puzzle = PUZZLES[state.puzzleIndex % PUZZLES.length];
  return `<section class="page-heading"><div><span class="section-kicker">TACTICS TRAINING</span><h1>One puzzle. One step sharper.</h1><p>Look for checks, captures and threats before you move.</p></div></section><section class="puzzle-layout"><div class="panel-card puzzle-board-panel"><div class="puzzle-topline"><span class="tag tag-gold">DAILY PUZZLE</span><span class="muted-label">PRACTICE MODE</span></div><div id="puzzle-board-host"></div></div><aside class="panel-card puzzle-info"><span class="section-kicker">THE CHALLENGE</span><h2>${esc(puzzle.title)}</h2><p>${esc(puzzle.description)}</p><div class="puzzle-hint"><span>TIP</span> Look at forcing moves first: checks, captures and direct threats.</div><div id="puzzle-feedback" class="puzzle-feedback">White to move.</div><button class="button button-green button-full" data-action="reset-puzzle">Reset puzzle</button><button class="button button-outline button-full" data-action="next-puzzle">Next puzzle</button></aside></section>`;
}

function learnPage() {
  return `<section class="page-heading"><div><span class="section-kicker">KNIGHTLY COACH</span><h1>Play with a plan.</h1><p>Learn practical chess ideas, improve your decisions and build a repeatable training routine.</p></div></section>
    <section class="coach-hero surface-card"><div class="coach-hero-copy"><span class="coach-badge">✦ YOUR TRAINING ROOM</span><h2>Good chess is built<br>one decision at a time.</h2><p>Work through focused lessons, then bring the ideas into your next game. Knightly also gives quick feedback on your moves during play.</p><button class="button button-accent" data-action="coach-session">Start a guided session <span>↗</span></button></div><div class="coach-hero-mark"><span>♘</span><i>KNOW<br>YOUR<br>POSITION</i></div></section>
    <div class="coach-stats-row"><div class="coach-stat"><small>01 / TACTICS</small><strong>See the forcing move</strong><p>Checks, captures and threats. Train your eye to look for moves that demand a response.</p><button class="text-link" data-action="learn-basics">Explore tactics ↗</button></div><div class="coach-stat"><small>02 / STRATEGY</small><strong>Improve your pieces</strong><p>Develop with purpose, contest the center and avoid moving the same piece without a reason.</p><button class="text-link" data-action="learn-castling">Explore strategy ↗</button></div><div class="coach-stat"><small>03 / ENDGAMES</small><strong>Convert an advantage</strong><p>Activate your king, create passed pawns and learn the practical priorities of simplified positions.</p><button class="text-link" data-action="learn-endgame">Explore endgames ↗</button></div></div>
    <section class="surface-card coaching-note"><div class="coach-note-icon">✧</div><div><span class="section-kicker">HOW COACHING WORKS</span><h3>Useful feedback, not magic answers.</h3><p>Move comments use the board position and material changes to point out tactical and strategic themes. Treat them as training prompts, not engine-certified evaluations.</p></div></section>`;
}


function profilePage() {
  const username = getUsername();
  const rating = state.profile?.rating || 1200;
  return `<section class="profile-hero surface-card"><div class="profile-cover"></div><div class="profile-main">${avatar(username, 'profile-avatar')}<div class="profile-identity"><span class="section-kicker">PLAYER PROFILE</span><h1>${esc(state.profile?.display_name || username)}</h1><p>@${esc(state.profile?.username || username.toLowerCase())} · Knightly member</p></div><button class="button button-secondary" data-action="edit-profile">Edit profile</button></div></section>
    <div class="profile-stats-grid"><div class="surface-card profile-stat"><span>RAPID ELO</span><strong>${state.user ? rating : '—'}</strong><small>Starting rating: 1200</small></div><div class="surface-card profile-stat"><span>BLITZ ELO</span><strong>${state.user ? (state.profile?.blitz_rating || 1200) : '—'}</strong><small>Fast time controls</small></div><div class="surface-card profile-stat"><span>GAMES PLAYED</span><strong>${state.profile?.games_played || '0'}</strong><small>Recorded matches</small></div><div class="surface-card profile-stat"><span>WIN RATE</span><strong>${state.profile?.win_rate ? `${Number(state.profile.win_rate).toFixed(1)}%` : '—'}</strong><small>Across rated games</small></div></div>
    <section class="surface-card profile-history"><div class="panel-heading"><div><span class="section-kicker">YOUR JOURNEY</span><h3>Recent games</h3></div><button class="text-link" data-page="leaderboard">Leaderboard ↗</button></div><div id="profile-history-list"><div class="empty-state"><strong>Your story starts with a game</strong><p>Play, learn and keep track of your progress.</p><button class="button button-accent" data-action="new-computer">Play a game</button></div></div></section>`;
}


function backendPrompt(title, description) {
  return `<section class="connect-panel panel-card"><div class="connect-emblem">♞</div><span class="section-kicker">KNIGHTLY SOCIAL</span><h1>${title}</h1><p>${description}</p><div class="connect-steps"><span><b>01</b> Create a Supabase project</span><span><b>02</b> Run <code>supabase/schema.sql</code></span><span><b>03</b> Add your environment keys</span></div><button class="button button-green" data-action="show-setup">View setup instructions <span>→</span></button></section>`;
}
function authPrompt(title, description) {
  return `<section class="connect-panel panel-card"><div class="connect-emblem">♞</div><span class="section-kicker">YOUR CHESS COMMUNITY</span><h1>${title}</h1><p>${description}</p><button class="button button-green" data-action="auth-signup">Create an account</button><button class="button button-outline" data-action="auth">Log in</button></section>`;
}

function squareName(file, rank) { return `${'abcdefgh'[file]}${rank}`; }
function chessFromGameRow(game) {
  const chess = new Chess();
  if (game.pgn) {
    try { chess.loadPgn(game.pgn); return chess; } catch { /* Fall back to the latest FEN if PGN is incomplete. */ }
  }
  return new Chess(game.fen || START_FEN);
}
function renderBoard(chess, options = {}) {
  const { orientation = 'w', interactive = true, selected = null, lastMove = null, boardId = 'game-board' } = options;
  const files = orientation === 'w' ? [0,1,2,3,4,5,6,7] : [7,6,5,4,3,2,1,0];
  const ranks = orientation === 'w' ? [8,7,6,5,4,3,2,1] : [1,2,3,4,5,6,7,8];
  const legalTargets = selected && interactive && state.settings.legalMoves ? chess.moves({ square: selected, verbose: true }).map(move => move.to) : [];
  let squares = '';
  ranks.forEach((rank, rowIndex) => files.forEach((file, colIndex) => {
    const square = squareName(file, rank);
    const piece = chess.get(square);
    const isLight = (file + rank) % 2 === 0;
    const isLast = lastMove?.includes(square);
    const isSelected = selected === square;
    const isTarget = legalTargets.includes(square);
    const animate = state.settings.animations && lastMove?.[1] === square;
    squares += `<button class="square ${isLight ? 'light' : 'dark'} ${isLast ? 'last-move' : ''} ${isSelected ? 'selected' : ''} ${animate ? 'move-animate' : ''}" data-square="${square}" data-board="${boardId}" ${interactive ? '' : 'disabled'} aria-label="${square}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : ''}">${piece ? pieceMarkup(piece.color, piece.type) : ''}${isTarget ? `<i class="move-dot ${piece ? 'capture-dot' : ''}"></i>` : ''}${state.settings.coordinates && colIndex === 0 ? `<small class="rank-label">${rank}</small>` : ''}${state.settings.coordinates && rowIndex === 7 ? `<small class="file-label">${'abcdefgh'[file]}</small>` : ''}</button>`;
  }));
  return `<div class="board-frame"><div class="chessboard" id="${boardId}">${squares}</div></div>`;
}


function clockMarkup(color, label) {
  const active = state.currentGame && state.currentGame.turn() === color && state.clockRunning;
  const isBlitz = Number(String(state.gameMeta?.timeControl || '10+0').split('+')[0]) <= 5;
  const rating = state.gameMode === 'online' ? (color === 'w' ? (isBlitz ? state.gameMeta?.whiteBlitzRating : state.gameMeta?.whiteRating) : (isBlitz ? state.gameMeta?.blackBlitzRating : state.gameMeta?.blackRating)) : color === state.playerColor ? state.profile?.rating : 1200;
  return `<div class="player-strip"><div class="player-meta"><span class="player-piece-dot ${color === 'w' ? 'dot-white' : 'dot-black'}"></span><div><strong>${esc(label)}</strong><small>${color === 'w' ? 'White' : 'Black'} · ${rating || 1200} ELO</small></div></div><div class="clock-box ${active ? 'clock-active' : ''}" data-clock="${color}">${state.isSpectating ? 'LIVE' : fmtTime(state.clocks[color])}</div></div>`;
}

function gamePage() {
  if (!state.currentGame) return playPage();
  const isOnline = state.gameMode === 'online';
  const orientation = state.isSpectating ? 'w' : (state.boardFlipped ? (state.playerColor === 'w' ? 'b' : 'w') : state.playerColor);
  const topColor = orientation === 'w' ? 'b' : 'w';
  const nameForColor = color => {
    if (isOnline) return (color === 'w' ? state.gameMeta?.whiteName : state.gameMeta?.blackName) || 'Player';
    if (state.gameMode === 'computer') return color === state.playerColor ? getUsername() : 'Knightly Bot';
    return color === 'w' ? 'Player 1' : 'Player 2';
  };
  const topName = nameForColor(topColor);
  const bottomName = nameForColor(orientation);
  const topClock = clockMarkup(topColor, topName);
  const bottomClock = clockMarkup(orientation, bottomName);
  const moves = state.currentGame.history({ verbose: true });
  const status = state.gameMeta?.status === 'finished'
    ? `Game finished · ${state.gameMeta?.result === '1-0' ? 'White wins' : state.gameMeta?.result === '0-1' ? 'Black wins' : 'Draw'}`
    : state.gameMeta?.status === 'abandoned'
      ? 'Game ended · clock not rated'
      : state.currentGame.isCheckmate() ? `Checkmate · ${state.currentGame.turn() === 'w' ? 'Black' : 'White'} wins`
      : state.currentGame.isDraw() ? 'Game drawn'
      : `${state.currentGame.turn() === 'w' ? 'White' : 'Black'} to move${state.currentGame.isCheck() ? ' · Check' : ''}`;
  const moveRows = moves.length
    ? moves.map((move, index) => index % 2 === 0
      ? `<div class="move-pair"><span class="move-number">${Math.floor(index / 2) + 1}.</span><span>${esc(move.san)}</span><span>${moves[index + 1] ? esc(moves[index + 1].san) : '…'}</span></div>`
      : '').join('')
    : '<div class="move-empty">Your moves will appear here.</div>';
  const gameControls = state.isSpectating
    ? '<div class="spectator-note">You are watching this game live. Moves update automatically.</div>'
    : `<div class="game-control-buttons"><button class="button button-secondary button-small" data-action="undo-move" ${state.gameMode === 'online' || !moves.length ? 'disabled' : ''}>↶ Undo</button><button class="button button-secondary button-small" data-action="flip-board">⇅ Flip board</button><button class="button button-danger button-small" data-action="resign">Resign</button></div>`;
  return `<section class="game-page">
    <div class="game-main-column">
      <div class="game-topline"><div><span class="section-kicker">${state.isSpectating ? 'LIVE SPECTATING' : isOnline ? (state.gameMeta?.gameType === 'ranked' ? 'RANKED MATCH' : 'FRIEND DUEL') : 'PRACTICE BOARD'}</span><h1>${state.isSpectating ? 'The arena, live.' : state.gameMode === 'computer' ? 'Your next move.' : state.gameMode === 'local' ? 'Pass the board.' : 'Your match.'}</h1></div><button class="button button-secondary button-small" data-action="leave-game">← Exit game</button></div>
      <div class="board-shell">${topClock}${renderBoard(state.currentGame, { orientation, interactive: !state.isSpectating && (state.gameMode !== 'online' || state.currentGame.turn() === state.playerColor), selected: state.selected, lastMove: state.lastMove })}${bottomClock}</div>
      <div class="game-status-line"><span class="status-dot ${state.currentGame.isGameOver() ? 'status-finished' : ''}"></span><span>${esc(status)}</span>${state.isSpectating ? '<span class="spectator-count">◉ Spectating live</span>' : ''}</div>
    </div>
    <aside class="game-side-column">
      <div class="surface-card game-controls"><div class="panel-heading"><div><span class="section-kicker">NOTATION</span><h3>Move list</h3></div><span class="tag tag-live">${state.isSpectating ? 'LIVE' : 'IN PLAY'}</span></div><div class="move-list" id="move-list">${moveRows}</div>${gameControls}</div>
      <div class="surface-card coach-feedback-card"><div class="coach-feedback-head"><span class="coach-note-icon">✦</span><div><span class="section-kicker">KNIGHTLY COACH</span><strong>Position insight</strong></div><span class="coach-live-dot"></span></div><p>${esc(state.coachNote)}</p><button class="text-link" data-page="learn">Study with your coach ↗</button></div>
      <div class="surface-card game-info-card"><span class="section-kicker">MATCH DETAILS</span><div class="detail-row"><span>Time control</span><strong>${state.gameMeta?.timeControl || '10 + 0'}</strong></div><div class="detail-row"><span>Game type</span><strong>${state.isSpectating ? 'Spectator' : isOnline ? (state.gameMeta?.gameType === 'ranked' ? 'Ranked matchmaking' : 'Friend duel') : state.gameMode === 'computer' ? 'Vs computer' : 'Local'}</strong></div><div class="detail-row"><span>Moves played</span><strong>${moves.length}</strong></div></div>
    </aside>
  </section>`;
}


function renderCurrentPage() {
  if (state.page === 'game') return gamePage();
  const renderers = { home: homePage, play: playPage, friends: friendsPage, watch: watchPage, leaderboard: leaderboardPage, puzzles: puzzlesPage, learn: learnPage, profile: profilePage };
  return (renderers[state.page] || homePage)();
}

function render() {
  renderShell(renderCurrentPage());
  if (state.page === 'watch') loadWatchGames();
  if (state.page === 'leaderboard') loadLeaderboard();
  if (state.page === 'puzzles') initPuzzleBoard();
  if (state.page === 'home') loadHomeLiveGames();
  if (state.page === 'play') loadRecentGames('play-recent-games');
  if (state.page === 'profile') loadRecentGames('profile-history-list');
}

function setPage(page) {
  state.page = page;
  state.selected = null;
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function newGame(mode = 'computer', timeControl = '10+0') {
  clearInterval(state.clockTimer);
  const minutes = Number(timeControl.split('+')[0]) || 10;
  state.currentGame = new Chess();
  state.currentGameId = null;
  state.gameMode = mode;
  state.playerColor = 'w';
  state.selected = null;
  state.lastMove = null;
  state.boardFlipped = false;
  state.moveHistory = [];
  state.gameMeta = { timeControl: timeControl.replace('+', ' + ') };
  state.isSpectating = false;
  state.coachNote = 'Find a move that improves a piece, controls the center or creates a concrete threat.';
  state.initialSeconds = minutes * 60;
  state.clocks = { w: state.initialSeconds, b: state.initialSeconds };
  state.clockRunning = true;
  startClock();
  setPage('game');
  if (mode === 'computer') toast('Game started. You are White.');
  else if (mode === 'local') toast('Local game started. White moves first.');
}

function startClock() {
  clearInterval(state.clockTimer);
  state.clockTimer = setInterval(() => {
    if (!state.clockRunning || !state.currentGame || state.currentGame.isGameOver()) return;
    const turn = state.currentGame.turn();
    state.clocks[turn] = Math.max(0, state.clocks[turn] - 1);
    const clock = $(`[data-clock="${turn}"]`);
    if (clock) clock.textContent = fmtTime(state.clocks[turn]);
    if (state.clocks[turn] <= 0) {
      state.clockRunning = false;
      toast(`${turn === 'w' ? 'White' : 'Black'} ran out of time.`, 'warning');
      const statusLine = $('.game-status-line');
      if (statusLine) statusLine.innerHTML = `<span class="status-dot status-finished"></span><span>${turn === 'w' ? 'Black' : 'White'} wins on time.</span>`;
      if (state.gameMode === 'online' && state.currentGameId) {
        // Clocks are currently client-side, so flag falls are ended as abandoned and are not rated.
        if (state.gameMeta) state.gameMeta.status = 'abandoned';
        supabase.rpc('abandon_game', { p_game_id: state.currentGameId }).then(({ error }) => {
          if (error) toast(error.message, 'warning');
        });
      }
    }
  }, 1000);
}

async function makeMove(from, to, promotion = 'q', force = false) {
  if (!state.currentGame || state.currentGame.isGameOver() || state.isSpectating) return;
  if (state.gameMode === 'online' && state.gameMeta?.status !== 'active') return;
  if ((state.gameMode === 'online' || state.gameMode === 'computer') && state.currentGame.turn() !== state.playerColor && !force) return;
  const before = new Chess(state.currentGame.fen());
  let move;
  try { move = state.currentGame.move({ from, to, promotion }); } catch { return; }
  if (!move) return;
  state.lastMove = [move.from, move.to];
  state.selected = null;
  playSound(move.captured ? 'capture' : state.currentGame.isCheck() ? 'check' : 'move');
  if (!force && (state.gameMode !== 'computer' || move.color === state.playerColor)) {
    state.coachNote = coachCommentary(before, state.currentGame, move);
  } else if (force) {
    state.coachNote = `Knightly Bot played ${move.san}. Look for the next forcing move before choosing a reply.`;
  }
  if (state.gameMode === 'online') {
    try { await syncOnlineMove(move); }
    catch (error) {
      state.currentGame.undo();
      const previous = state.currentGame.history({ verbose: true }).at(-1);
      state.lastMove = previous ? [previous.from, previous.to] : null;
      state.coachNote = 'Move could not be synchronized. Check your connection and try again.';
      render(); toast(`Move was not saved: ${error.message}`, 'warning'); return;
    }
  }
  if (state.currentGame.isGameOver()) {
    state.clockRunning = false;
    clearInterval(state.clockTimer);
    playSound('finish');
    toast(state.currentGame.isCheckmate() ? `${move.color === 'w' ? 'White' : 'Black'} wins by checkmate.` : 'Game drawn.');
    if (state.gameMode === 'online') await finishOnlineGame('board');
  }
  render();
  if (state.gameMode === 'computer' && state.currentGame.turn() === 'b' && !state.currentGame.isGameOver()) {
    setTimeout(computerMove, 420);
  }
}

function coachCommentary(before, after, move) {
  if (after.isCheckmate()) return 'Checkmate. You converted the attack into a finished game.';
  if (after.isDraw()) return 'The position is drawn. Review the sequence to see where the advantage disappeared.';
  if (after.isCheck()) return 'You gave check. Before moving on, confirm whether the king has safe squares or can block or capture.';
  if (move.promotion) return `Promotion: your pawn became a ${move.promotion}. Look for forcing continuations while the new piece is active.`;
  if (move.captured) return `You won a ${move.captured === 'p' ? 'pawn' : ({n:'knight',b:'bishop',r:'rook',q:'queen'})[move.captured]}. Check whether the recapture or a stronger follow-up is available.`;
  const mover = move.color;
  const change = evaluatePosition(after, mover) - evaluatePosition(before, mover);
  if (change < -260) return 'Pause and scan for opponent threats. This move appears to give up material or concede an important square in the quick positional check.';
  if (['e4','d4','e5','d5'].includes(move.to)) return 'A central move. Central control gives your pieces more routes and makes it harder for the opponent to coordinate.';
  if (['n','b'].includes(move.piece) && move.from[0] === (move.color === 'w' ? 'b' : 'g') && ['3','6'].includes(move.to[1])) return 'Good development. Bring your pieces into the game before starting a flank attack.';
  if (move.piece === 'k') return 'King move. In the opening and middlegame, check king safety carefully before spending a tempo on the king.';
  if (change > 170) return 'Your position improved in the quick material-and-activity check. Keep looking for forcing moves and undefended pieces.';
  return 'A playable move. Ask what your opponent is threatening, then check whether you have a forcing check, capture or threat.';
}
function handleBoardClick(square, boardId) {
  if (boardId === 'puzzle-board') return handlePuzzleClick(square);
  if (!state.currentGame || state.isSpectating) return;
  if (state.gameMode === 'online' && state.gameMeta?.status !== 'active') return;
  if ((state.gameMode === 'online' || state.gameMode === 'computer') && state.currentGame.turn() !== state.playerColor) return;
  const piece = state.currentGame.get(square);
  if (state.selected) {
    const moves = state.currentGame.moves({ square: state.selected, verbose: true }).filter(move => move.to === square);
    if (moves.length) {
      const move = moves[0];
      if (move.flags.includes('p')) { showPromotion(state.selected, square); return; }
      makeMove(state.selected, square);
      return;
    }
  }
  if (piece && piece.color === state.currentGame.turn()) {
    state.selected = state.selected === square ? null : square;
  } else state.selected = null;
  render();
}

function showPromotion(from, to) {
  const color = state.currentGame.turn();
  const choices = ['q','r','b','n'];
  openModal(`<div class="modal-head"><div><span class="section-kicker">PROMOTION</span><h2>Choose a piece</h2></div><button class="modal-close" data-action="close-modal">×</button></div><div class="promotion-options">${choices.map(piece => `<button data-action="promote" data-from="${from}" data-to="${to}" data-piece="${piece}"><span>${pieceMarkup(color, piece)}</span><small>${({q:'Queen',r:'Rook',b:'Bishop',n:'Knight'})[piece]}</small></button>`).join('')}</div>`);
}

function computerMove() {
  if (!state.currentGame || state.currentGame.turn() !== 'b' || state.currentGame.isGameOver()) return;
  const moves = state.currentGame.moves({ verbose: true });
  if (!moves.length) return;
  let bestMove = null;
  let bestScore = -Infinity;
  const shuffled = moves.sort(() => Math.random() - .5);
  for (const candidate of shuffled) {
    const next = new Chess(state.currentGame.fen());
    next.move({ from: candidate.from, to: candidate.to, promotion: candidate.promotion || 'q' });
    let score = evaluatePosition(next, 'b');
    if (next.isCheckmate()) score += 100000;
    const replies = next.moves({ verbose: true });
    if (replies.length) {
      let worstReply = Infinity;
      for (const reply of replies) {
        const afterReply = new Chess(next.fen());
        afterReply.move({ from: reply.from, to: reply.to, promotion: reply.promotion || 'q' });
        let replyScore = evaluatePosition(afterReply, 'b');
        if (afterReply.isCheckmate()) replyScore -= 100000;
        worstReply = Math.min(worstReply, replyScore);
      }
      score = (score * 0.35) + (worstReply * 0.65);
    }
    score += Math.random() * 7;
    if (score > bestScore) { bestScore = score; bestMove = candidate; }
  }
  if (bestMove) makeMove(bestMove.from, bestMove.to, bestMove.promotion || 'q', true);
}

function evaluatePosition(chess, color) {
  const sign = color === 'w' ? 1 : -1;
  const board = chess.board();
  let score = 0;
  board.forEach((row, r) => row.forEach((piece, f) => {
    if (!piece) return;
    const direction = piece.color === color ? 1 : -1;
    const advance = piece.color === 'w' ? 6 - r : r - 1;
    const center = 3.5 - Math.abs(3.5 - f) + 3.5 - Math.abs(3.5 - r);
    let positional = 0;
    if (piece.type === 'p') positional = advance * 7 + center * 1.4;
    if (['n','b'].includes(piece.type)) positional = center * 5;
    if (piece.type === 'q') positional = center * 1.5;
    if (piece.type === 'k' && chess.isGameOver()) positional = 0;
    score += direction * (MATERIAL[piece.type] + positional);
  }));
  score += sign * (chess.moves().length * 1.4);
  return score;
}

function openModal(content, wide = false) {
  state.modal = true;
  $('#modal-root').innerHTML = `<div class="modal-backdrop" data-action="backdrop"><section class="modal-card ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">${content}</section></div>`;
}
function closeModal() { state.modal = null; $('#modal-root').innerHTML = ''; if (state.messageChannel && supabase) { supabase.removeChannel(state.messageChannel); state.messageChannel = null; } }

function authModal(tab = 'login') {
  const signUp = tab === 'signup';
  openModal(`<div class="auth-brand"><span class="brand-mark">♞</span><span>KNIGHTLY ACCOUNT</span></div><div class="modal-head"><div><span class="section-kicker">${signUp ? 'JOIN THE CHESS CLUB' : 'GOOD TO SEE YOU AGAIN'}</span><h2>${signUp ? 'Create your profile.' : 'Welcome back.'}</h2><p class="modal-subtitle">${signUp ? 'Choose a username and start building your chess identity.' : 'Sign in with your email address or Knightly username.'}</p></div><button class="modal-close" data-action="close-modal">×</button></div>${!isSupabaseConfigured ? `<div class="notice-box"><strong>Backend not connected yet</strong><p>Add your Supabase URL and publishable key to <code>.env</code>, run the SQL setup, and deploy the required Edge Functions.</p><button class="text-link" data-action="show-setup">View setup steps →</button></div>` : ''}<form id="auth-form" class="form-stack">${signUp ? `<label>Username<input name="username" minlength="3" maxlength="20" pattern="[A-Za-z0-9_]+" placeholder="your_chess_name" autocomplete="username" required /><small>3–20 characters. Letters, numbers and underscores.</small></label><label>Email address<input name="email" type="email" placeholder="you@example.com" autocomplete="email" required /></label>` : `<label>Email or username<input name="identifier" placeholder="you@example.com or knight_fox" autocomplete="username" required /></label>`}<label>Password<input name="password" type="password" minlength="8" placeholder="${signUp ? 'At least 8 characters' : 'Your password'}" autocomplete="${signUp ? 'new-password' : 'current-password'}" required /></label><button class="button button-accent button-full button-large" type="submit" ${!isSupabaseConfigured ? 'disabled' : ''}>${signUp ? 'Create free account' : 'Log in'} <span>↗</span></button><p class="form-foot">${signUp ? 'Already have an account?' : 'New to Knightly?'} <button type="button" class="inline-link" data-action="auth-${signUp ? 'login' : 'signup'}">${signUp ? 'Log in' : 'Create an account'}</button></p><div class="form-message" id="auth-message"></div></form>`);
}


function settingsModal() {
  const s = state.settings;
  openModal(`<div class="modal-head"><div><span class="section-kicker">MAKE IT YOURS</span><h2>Appearance & sound.</h2><p class="modal-subtitle">Tune the board, pieces and feedback to your preference.</p></div><button class="modal-close" data-action="close-modal">×</button></div>
    <form id="settings-form" class="settings-form">
      <div class="settings-section"><div><strong>Interface theme</strong><small>Change the complete site appearance.</small></div><select name="theme"><option value="midnight" ${s.theme==='midnight'?'selected':''}>Midnight green</option><option value="light" ${s.theme==='light'?'selected':''}>Light</option><option value="deep" ${s.theme==='deep'?'selected':''}>Deep teal</option><option value="espresso" ${s.theme==='espresso'?'selected':''}>Espresso</option></select></div>
      <div class="settings-section"><div><strong>Accent color</strong><small>Set the highlight color used across the interface.</small></div><select name="accent"><option value="green" ${(s.accent||'green')==='green'?'selected':''}>Chess green</option><option value="blue" ${s.accent==='blue'?'selected':''}>Blue</option><option value="purple" ${s.accent==='purple'?'selected':''}>Purple</option><option value="amber" ${s.accent==='amber'?'selected':''}>Amber</option><option value="rose" ${s.accent==='rose'?'selected':''}>Rose</option></select></div>
      <div class="settings-section"><div><strong>Board palette</strong><small>Choose from nine board color combinations.</small></div><select name="board"><option value="sage" ${s.board==='sage'?'selected':''}>Classic wood & green</option><option value="ocean" ${s.board==='ocean'?'selected':''}>Ocean blue</option><option value="plum" ${s.board==='plum'?'selected':''}>Plum</option><option value="walnut" ${s.board==='walnut'?'selected':''}>Walnut</option><option value="rose" ${s.board==='rose'?'selected':''}>Rose</option><option value="graphite" ${s.board==='graphite'?'selected':''}>Graphite</option><option value="emerald" ${s.board==='emerald'?'selected':''}>Emerald</option><option value="lavender" ${s.board==='lavender'?'selected':''}>Lavender</option><option value="sand" ${s.board==='sand'?'selected':''}>Sand</option></select></div>
      <div class="settings-section"><div><strong>Chess pieces</strong><small>Solid, minimal PNG artwork or traditional symbols.</small></div><select name="pieceStyle"><option value="porcelain" ${s.pieceStyle==='porcelain'?'selected':''}>Filled PNG set</option><option value="classic" ${s.pieceStyle==='classic'?'selected':''}>Classic symbols</option></select></div>
      <div class="settings-section"><div><strong>Piece size</strong><small>Adjust how large pieces appear inside each square.</small></div><select name="pieceScale"><option value="compact" ${(s.pieceScale||'normal')==='compact'?'selected':''}>Compact</option><option value="normal" ${(s.pieceScale||'normal')==='normal'?'selected':''}>Standard</option><option value="large" ${s.pieceScale==='large'?'selected':''}>Large</option></select></div>
      <div class="settings-section"><div><strong>Board size</strong><small>Adjust the play area.</small></div><select name="boardSize"><option value="compact" ${s.boardSize==='compact'?'selected':''}>Compact</option><option value="standard" ${s.boardSize==='standard'?'selected':''}>Standard</option><option value="large" ${s.boardSize==='large'?'selected':''}>Large</option></select></div>
      <div class="settings-section"><div><strong>Interface density</strong><small>Choose more breathing room or a compact layout.</small></div><select name="density"><option value="comfortable" ${(s.density||'comfortable')==='comfortable'?'selected':''}>Comfortable</option><option value="compact" ${s.density==='compact'?'selected':''}>Compact</option></select></div>
      <div class="settings-toggles"><label><span><strong>Move sounds</strong><small>Soft taps, captures and check tones.</small></span><input type="checkbox" name="sound" ${s.sound?'checked':''}></label><label><span><strong>Move animations</strong><small>Subtle piece and board transitions.</small></span><input type="checkbox" name="animations" ${s.animations?'checked':''}></label><label><span><strong>Legal move hints</strong><small>Show available destination squares.</small></span><input type="checkbox" name="legalMoves" ${s.legalMoves?'checked':''}></label><label><span><strong>Board coordinates</strong><small>Show file and rank labels.</small></span><input type="checkbox" name="coordinates" ${s.coordinates?'checked':''}></label></div>
      <div class="settings-footer"><button type="button" class="button button-secondary" data-action="test-sound">Test sound</button><button type="submit" class="button button-accent">Save preferences</button></div>
    </form>`);
}

function addFriendModal() {
  openModal(`<div class="modal-head"><div><span class="section-kicker">GROW YOUR CHESS CIRCLE</span><h2>Add a friend.</h2></div><button class="modal-close" data-action="close-modal">×</button></div><form id="add-friend-form" class="form-stack"><label>Knightly username<input name="username" placeholder="Enter their username" autocomplete="off" required /></label><button class="button button-green button-full" type="submit">Send friend request</button><div class="form-message" id="friend-message"></div></form>`);
}

function rankedMatchModal() {
  openModal(`<div class="modal-head"><div><span class="section-kicker">RATED MATCHMAKING</span><h2>Find your next rival.</h2><p class="modal-subtitle">Knightly matches you with an available player in a similar rating range.</p></div><button class="modal-close" data-action="close-modal">×</button></div>
    <form id="matchmaking-form" class="form-stack"><label>Time control<select name="timeControl"><option value="3+0">3 + 0 · Blitz</option><option value="5+0">5 + 0 · Blitz</option><option value="10+0" selected>10 + 0 · Rapid</option></select></label><div class="notice-box"><strong>Rated games</strong><p>Verified online results update your Rapid or Blitz Elo. Moves are validated on the server before they are saved.</p></div><button class="button button-accent button-full button-large" type="submit">Find an opponent <span>↗</span></button><div class="form-message" id="matchmaking-message"></div></form>`);
}

function matchmakingSearchingModal(timeControl) {
  openModal(`<div class="matchmaking-search"><div class="search-radar"><span></span><i></i><b>♞</b></div><span class="section-kicker">RATED ${timeControl === '10+0' ? 'RAPID' : 'BLITZ'} QUEUE</span><h2>Finding your opponent.</h2><p>Searching for a player with a similar rating. You can cancel at any time.</p><div class="queue-meta"><span>YOUR ${timeControl === '10+0' ? 'RAPID' : 'BLITZ'} ELO</span><strong>${timeControl === '10+0' ? state.profile?.rating : state.profile?.blitz_rating || 1200}</strong></div><button class="button button-secondary button-full" data-action="cancel-matchmaking">Cancel search</button></div>`);
}

async function handleMatchFound(gameId) {
  if (!gameId || state.matchmakingOpening || state.currentGameId === gameId) return;
  state.matchmakingOpening = true;
  if (state.matchmakingChannel && supabase) supabase.removeChannel(state.matchmakingChannel);
  state.matchmakingChannel = null;
  closeModal();
  try {
    const { data: game, error } = await supabase.from('games').select('*').eq('id', gameId).single();
    if (error) throw error;
    toast('Opponent found. Your rated game is ready.');
    await openOnlineGame(game, false);
  } catch (error) {
    toast(error.message || 'Unable to open the matched game.', 'warning');
  } finally {
    state.matchmakingOpening = false;
  }
}

async function checkMatchmakingQueue() {
  if (!supabase || !state.user) return;
  const { data, error } = await supabase.from('matchmaking_queue').select('status, game_id').eq('user_id', state.user.id).maybeSingle();
  if (!error && data?.status === 'matched' && data.game_id) await handleMatchFound(data.game_id);
}

function subscribeToMatchmaking() {
  if (!supabase || !state.user) return;
  if (state.matchmakingChannel) supabase.removeChannel(state.matchmakingChannel);
  state.matchmakingChannel = supabase.channel(`matchmaking-${state.user.id}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matchmaking_queue', filter: `user_id=eq.${state.user.id}` }, payload => {
      if (payload.new.status === 'matched' && payload.new.game_id) handleMatchFound(payload.new.game_id);
    })
    .subscribe(status => { if (status === 'SUBSCRIBED') checkMatchmakingQueue(); });
}

async function joinMatchmaking(timeControl) {
  if (!supabase || !state.user) { authModal('login'); return; }
  state.matchmakingTimeControl = timeControl;
  const { data, error } = await supabase.functions.invoke('matchmake', { body: { action: 'join', timeControl } });
  if (error) throw new Error(error.message || 'Matchmaking is unavailable.');
  if (data?.error) throw new Error(data.error);
  if (data?.status === 'matched' && data.game_id) { await handleMatchFound(data.game_id); return; }
  matchmakingSearchingModal(timeControl);
  subscribeToMatchmaking();
  await checkMatchmakingQueue();
}

async function cancelMatchmaking() {
  if (!supabase || !state.user) { closeModal(); return; }
  const { data, error } = await supabase.functions.invoke('matchmake', { body: { action: 'cancel' } });
  if (error) { toast('The queue could not be cancelled. Please try again.', 'warning'); return; }
  if (data?.changed === false) {
    const { data: queued } = await supabase.from('matchmaking_queue').select('status, game_id').eq('user_id', state.user.id).maybeSingle();
    if (queued?.status === 'matched' && queued.game_id) { await handleMatchFound(queued.game_id); return; }
  }
  if (state.matchmakingChannel) supabase.removeChannel(state.matchmakingChannel);
  state.matchmakingChannel = null;
  closeModal();
  toast('Matchmaking cancelled.');
}

function challengeModal(friendId = null) {
  const friend = state.friends.find(item => item.id === friendId);
  openModal(`<div class="modal-head"><div><span class="section-kicker">FRIEND DUEL</span><h2>${friend ? `Challenge ${esc(friend.username)}.` : 'Choose your opponent.'}</h2></div><button class="modal-close" data-action="close-modal">×</button></div>${friend ? `<div class="challenge-opponent">${avatar(friend.username, 'large', state.onlineUsers.has(friend.id))}<div><strong>${esc(friend.username)}</strong><small>${friend.rating || 1200} rating</small></div></div>` : `<div class="form-stack"><label>Friend<select id="challenge-friend">${state.friends.map(item => `<option value="${item.id}">${esc(item.username)}</option>`).join('')}</select></label></div>`}<div class="form-stack"><label>Time control<select id="challenge-time"><option value="3+0">3 + 0 · Blitz</option><option value="5+0">5 + 0 · Blitz</option><option value="10+0" selected>10 + 0 · Rapid</option></select></label><button class="button button-green button-full" data-action="send-challenge" data-id="${friendId || ''}">Send challenge</button><div class="form-message" id="challenge-message"></div></div>`);
}

function setupModal() {
  openModal(`<div class="modal-head"><div><span class="section-kicker">BACKEND SETUP</span><h2>Connect Knightly.</h2></div><button class="modal-close" data-action="close-modal">×</button></div><div class="setup-copy"><p>Online accounts, friends, duels and spectating use Supabase. The chessboard and vs-computer mode work without it.</p><ol><li>Create a Supabase project.</li><li>Open the SQL Editor and run the complete contents of <code>supabase/schema.sql</code>.</li><li>Copy the Project URL and publishable key from Project Settings → API.</li><li>Create a <code>.env</code> file from <code>.env.example</code> and fill in the values.</li><li>Deploy <code>login-by-username</code>, <code>play-move</code>, <code>finish-game</code> and <code>matchmake</code> from <code>supabase/functions</code> using the Supabase CLI.</li><li>For Vercel, add the same public values under Project → Settings → Environment Variables.</li></ol><div class="notice-box"><strong>Security note</strong><p>Only the Supabase publishable key belongs in the browser. Never add a service-role or secret key to <code>VITE_*</code> variables.</p></div><a class="button button-green button-full" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Open Supabase dashboard ↗</a></div>`);
}

async function handleAuthSubmit(form) {
  const message = $('#auth-message');
  const formData = new FormData(form);
  const password = String(formData.get('password') || '');
  const username = String(formData.get('username') || '').trim().toLowerCase();
  message.textContent = 'Connecting…';
  const submit = $('button[type="submit"]', form);
  submit.disabled = true;
  try {
    if (!supabase) throw new Error('Connect Supabase before creating an account.');
    const isSignUp = Boolean(formData.get('username'));
    if (isSignUp && !/^[a-z0-9_]{3,20}$/.test(username)) throw new Error('Username must be 3–20 characters using letters, numbers or underscores.');
    if (password.length < 8) throw new Error('Password must contain at least 8 characters.');
    let result;
    if (isSignUp) {
      const email = String(formData.get('email') || '').trim().toLowerCase();
      result = await supabase.auth.signUp({ email, password, options: { data: { username, display_name: username } } });
      if (result.error) throw result.error;
      if (!result.data.session) {
        message.textContent = 'Account created. Confirm your email, then log in with your username or email.';
        submit.disabled = false;
        return;
      }
    } else {
      const identifier = String(formData.get('identifier') || '').trim();
      if (identifier.includes('@')) {
        result = await supabase.auth.signInWithPassword({ email: identifier.toLowerCase(), password });
      } else {
        const { data, error } = await supabase.functions.invoke('login-by-username', { body: { identifier: identifier.toLowerCase(), password } });
        if (error) {
          const status = error.context?.status;
          if (status === 401 || status === 400) throw new Error('Invalid login credentials.');
          if (status === 404) throw new Error('Username login is not deployed. Deploy supabase/functions/login-by-username or sign in with your email.');
          throw new Error(error.message || 'Username sign-in is unavailable.');
        }
        if (!data?.session) throw new Error(data?.error || 'Invalid login credentials.');
        result = await supabase.auth.setSession(data.session);
      }
      if (result.error) throw result.error;
    }
    message.textContent = 'Success. Loading your account…';
    closeModal();
    await refreshAccount();
    toast('You are signed in.');
  } catch (error) {
    message.textContent = error.message || 'Unable to authenticate.';
    submit.disabled = false;
  }
}

async function refreshAccount() {
  if (!supabase) return;
  const { data: { session } } = await supabase.auth.getSession();
  state.user = session?.user || null;
  state.profile = null;
  state.friends = [];
  state.friendRequests = [];
  state.challenges = [];
  if (state.user) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', state.user.id).maybeSingle();
    if (!error && data) state.profile = data;
    await Promise.all([loadFriends(), loadFriendRequests(), loadChallenges()]);
    setupPresence();
    setupSocialSubscriptions();
  } else {
    if (state.presenceChannel) supabase.removeChannel(state.presenceChannel);
    if (state.activeChannel) supabase.removeChannel(state.activeChannel);
    if (state.socialChannel) supabase.removeChannel(state.socialChannel);
    if (state.messageChannel) supabase.removeChannel(state.messageChannel);
    if (state.matchmakingChannel) supabase.removeChannel(state.matchmakingChannel);
    state.matchmakingChannel = null;
    state.onlineUsers = new Set();
  }
  render();
}

async function loadFriends() {
  if (!supabase || !state.user) return;
  const { data, error } = await supabase.from('friendships').select('id, requester_id, addressee_id, status').eq('status', 'accepted').or(`requester_id.eq.${state.user.id},addressee_id.eq.${state.user.id}`);
  if (error) { console.warn(error); return; }
  const friendIds = (data || []).map(row => row.requester_id === state.user.id ? row.addressee_id : row.requester_id);
  if (!friendIds.length) { state.friends = []; return; }
  const { data: profiles } = await supabase.from('profiles').select('id, username, display_name, rating').in('id', friendIds);
  state.friends = (profiles || []).map(profile => ({ ...profile, username: profile.username || profile.display_name || 'Player' }));
}

async function loadFriendRequests() {
  if (!supabase || !state.user) return;
  const { data } = await supabase.from('friendships').select('id, requester_id').eq('addressee_id', state.user.id).eq('status', 'pending');
  if (!data?.length) { state.friendRequests = []; return; }
  const { data: profiles } = await supabase.from('profiles').select('id, username, display_name').in('id', data.map(item => item.requester_id));
  state.friendRequests = data.map(item => ({ requestId: item.id, ...(profiles || []).find(profile => profile.id === item.requester_id), username: (profiles || []).find(profile => profile.id === item.requester_id)?.username || 'Player' }));
}

async function loadChallenges() {
  if (!supabase || !state.user) return;
  const { data } = await supabase.from('challenges').select('id, sender_id, game_id, time_control').eq('recipient_id', state.user.id).eq('status', 'pending');
  if (!data?.length) { state.challenges = []; return; }
  const { data: profiles } = await supabase.from('profiles').select('id, username, rating').in('id', data.map(item => item.sender_id));
  state.challenges = data.map(item => ({ ...item, senderName: profiles?.find(profile => profile.id === item.sender_id)?.username || 'Player', senderRating: profiles?.find(profile => profile.id === item.sender_id)?.rating || 1200 }));
}

function setupPresence() {
  if (!supabase || !state.user) return;
  if (state.presenceChannel) supabase.removeChannel(state.presenceChannel);
  state.presenceChannel = supabase.channel('knightly-online', { config: { presence: { key: state.user.id } } });
  state.presenceChannel.on('presence', { event: 'sync' }, () => {
    const presence = state.presenceChannel.presenceState();
    state.onlineUsers = new Set(Object.keys(presence));
    if (state.page === 'friends' || state.page === 'home') render();
  }).subscribe(async status => {
    if (status === 'SUBSCRIBED') await state.presenceChannel.track({ username: getUsername(), online_at: new Date().toISOString() });
  });
}

function setupSocialSubscriptions() {
  if (!supabase || !state.user) return;
  if (state.socialChannel) supabase.removeChannel(state.socialChannel);
  state.socialChannel = supabase.channel(`social-${state.user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${state.user.id}` }, async () => {
      await Promise.all([loadFriends(), loadFriendRequests()]);
      if (state.page === 'friends' || state.page === 'home') render();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `requester_id=eq.${state.user.id}` }, async () => {
      await Promise.all([loadFriends(), loadFriendRequests()]);
      if (state.page === 'friends' || state.page === 'home') render();
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'challenges', filter: `recipient_id=eq.${state.user.id}` }, async () => {
      await loadChallenges();
      if (state.page === 'friends') render();
      toast('You have a new game invitation.');
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'challenges', filter: `sender_id=eq.${state.user.id}` }, async payload => {
      if (payload.new.status === 'accepted') {
        toast('Your challenge was accepted.');
        try { await startChallengeGame(payload.new.game_id); } catch (error) { toast(error.message, 'warning'); }
      } else if (payload.new.status === 'declined') toast('Your challenge was declined.');
    })
    .subscribe();
}

async function sendFriendRequest(username) {
  if (!supabase || !state.user) throw new Error('Sign in first.');
  const cleaned = username.trim().toLowerCase();
  if (cleaned === state.profile?.username) throw new Error('You cannot add yourself.');
  const { data: target, error: findError } = await supabase.from('profiles').select('id, username').eq('username', cleaned).maybeSingle();
  if (findError) throw findError;
  if (!target) throw new Error('No player found with that username.');
  const { data: existing } = await supabase.from('friendships').select('id, status, requester_id, addressee_id').or(`and(requester_id.eq.${state.user.id},addressee_id.eq.${target.id}),and(requester_id.eq.${target.id},addressee_id.eq.${state.user.id})`).limit(1);
  if (existing?.length) {
    const relation = existing[0];
    if (relation.status === 'accepted') throw new Error('You are already friends.');
    if (relation.status === 'pending' && relation.addressee_id === state.user.id) throw new Error('This player already sent you a request. Check your requests.');
    throw new Error('A friend request is already pending.');
  }
  const { error } = await supabase.from('friendships').insert({ requester_id: state.user.id, addressee_id: target.id, status: 'pending' });
  if (error) throw new Error(error.code === '23505' ? 'A request already exists.' : error.message);
}

async function acceptFriendRequest(id, accepted) {
  const { error } = await supabase.from('friendships').update({ status: accepted ? 'accepted' : 'declined' }).eq('id', id).eq('addressee_id', state.user.id);
  if (error) throw error;
  await Promise.all([loadFriends(), loadFriendRequests()]);
  render();
}

async function sendChallenge(friendId, timeControl) {
  if (!supabase || !state.user) throw new Error('Sign in first.');
  const friend = state.friends.find(item => item.id === friendId);
  if (!friend) throw new Error('Choose a friend first.');
  const gameInsert = await supabase.from('games').insert({ white_player: state.user.id, black_player: friendId, fen: START_FEN, pgn: '', status: 'waiting', time_control: timeControl, is_public: true }).select().single();
  if (gameInsert.error) throw gameInsert.error;
  const challengeInsert = await supabase.from('challenges').insert({ sender_id: state.user.id, recipient_id: friendId, game_id: gameInsert.data.id, time_control: timeControl, status: 'pending' });
  if (challengeInsert.error) {
    await supabase.from('games').delete().eq('id', gameInsert.data.id);
    throw challengeInsert.error;
  }
  return gameInsert.data;
}

async function answerChallenge(challengeId, accepted) {
  const { data, error } = await supabase.rpc('respond_to_challenge', {
    p_challenge_id: challengeId,
    p_accept: accepted,
  });
  if (error) throw error;
  await loadChallenges();
  if (accepted) {
    const { data: game, error: gameError } = await supabase.from('games').select('*').eq('id', data.game_id).single();
    if (gameError) throw gameError;
    await openOnlineGame(game, false);
  } else {
    render();
    toast('Challenge declined.');
  }
}
async function startChallengeGame(gameId) {
  const { data: game, error } = await supabase.from('games').select('*').eq('id', gameId).single();
  if (error) throw error;
  await openOnlineGame(game, false);
}

async function openOnlineGame(game, spectating = false) {
  clearInterval(state.clockTimer);
  if (state.matchmakingChannel && supabase) supabase.removeChannel(state.matchmakingChannel);
  state.matchmakingChannel = null;
  const [white, black] = await Promise.all([
    supabase.from('profiles').select('username, display_name, rating, blitz_rating').eq('id', game.white_player).maybeSingle(),
    supabase.from('profiles').select('username, display_name, rating, blitz_rating').eq('id', game.black_player).maybeSingle(),
  ]);
  state.currentGame = chessFromGameRow(game);
  state.currentGameId = game.id;
  state.gameMode = 'online';
  state.isSpectating = spectating;
  state.playerColor = spectating ? 'w' : game.white_player === state.user?.id ? 'w' : 'b';
  state.selected = null;
  state.lastMove = state.currentGame.history({ verbose: true }).at(-1) ? [state.currentGame.history({ verbose: true }).at(-1).from, state.currentGame.history({ verbose: true }).at(-1).to] : null;
  state.boardFlipped = false;
  state.gameMeta = {
    timeControl: game.time_control || '10+0',
    gameType: game.game_type || 'friend',
    whiteName: white.data?.username || white.data?.display_name || 'White',
    blackName: black.data?.username || black.data?.display_name || 'Black',
    whiteRating: white.data?.rating || 1200,
    blackRating: black.data?.rating || 1200,
    whiteBlitzRating: white.data?.blitz_rating || 1200,
    blackBlitzRating: black.data?.blitz_rating || 1200,
    status: game.status,
    result: game.result,
  };
  const minutes = Number((game.time_control || '10+0').split('+')[0]) || 10;
  state.initialSeconds = minutes * 60;
  state.clocks = { w: state.initialSeconds, b: state.initialSeconds };
  state.clockRunning = !spectating && game.status === 'active';
  subscribeToGame(game.id);
  if (state.clockRunning) startClock();
  setPage('game');
}

function subscribeToGame(gameId) {
  if (state.activeChannel) supabase.removeChannel(state.activeChannel);
  state.activeChannel = supabase.channel(`game-${gameId}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, payload => {
      const updated = payload.new;
      const fenChanged = Boolean(state.currentGame && updated.fen && updated.fen !== state.currentGame.fen());
      const statusChanged = state.gameMeta?.status !== updated.status || state.gameMeta?.result !== updated.result;
      if (state.gameMeta) {
        state.gameMeta.status = updated.status;
        state.gameMeta.result = updated.result;
      }
      if (fenChanged) {
        const previousMoves = state.currentGame.history({ verbose: true });
        state.currentGame = chessFromGameRow(updated);
        const newMoves = state.currentGame.history({ verbose: true });
        if (newMoves.length) state.lastMove = [newMoves.at(-1).from, newMoves.at(-1).to];
        if (newMoves.length > previousMoves.length) {
          toast(`Opponent played ${newMoves.at(-1).san}.`);
          playSound(newMoves.at(-1).captured ? 'capture' : 'move');
        }
      }
      if (updated.status === 'finished' || updated.status === 'abandoned' || state.currentGame?.isGameOver()) {
        state.clockRunning = false;
        clearInterval(state.clockTimer);
      }
      if (state.page === 'game' && (fenChanged || statusChanged)) render();
    })
    .subscribe();
}

async function syncOnlineMove(move) {
  if (!supabase || !state.currentGameId) return;
  const uci = `${move.from}${move.to}${move.promotion || ''}`;
  const { data, error } = await supabase.functions.invoke('play-move', {
    body: { gameId: state.currentGameId, uci },
  });
  if (error) throw new Error(error.message || 'The move could not be sent to the game server.');
  if (data?.error) throw new Error(data.error);
  if (data?.fen !== state.currentGame.fen()) throw new Error('The server returned a different board position. Reload the game.');
  return data;
}
async function finishOnlineGame(reason = 'board') {
  if (!supabase || !state.currentGameId) return;
  const { data, error } = await supabase.functions.invoke('finish-game', {
    body: { gameId: state.currentGameId, reason },
  });
  if (error) {
    toast(`Game ended, but rating was not updated: ${error.message}`, 'warning');
    return;
  }
  if (data?.error) {
    toast(`Game ended, but rating was not updated: ${data.error}`, 'warning');
    return;
  }
  await refreshAccount();
  const change = data?.ratingChange;
  if (change !== undefined && change !== null) toast(`Game recorded. Rating ${change >= 0 ? '+' : ''}${change} ELO.`, change >= 0 ? 'success' : 'info');
}

async function loadWatchGames() {
  const host = $('#watch-games');
  if (!host) return;
  if (!supabase || !state.user) { host.innerHTML = backendPrompt('Live games are one click away', 'Sign in and connect your friends to watch active games in real time.'); return; }
  const { data, error } = await supabase.from('games').select('*').eq('status', 'active').eq('is_public', true).order('updated_at', { ascending: false }).limit(24);
  if (error) { host.innerHTML = `<div class="panel-card empty-state">${esc(error.message)}</div>`; return; }
  if (!data?.length) { host.innerHTML = `<div class="panel-card empty-state"><span class="empty-symbol">◉</span><strong>No live games right now</strong><p>When players start public matches, they will appear here.</p></div>`; return; }
  const ids = [...new Set(data.flatMap(game => [game.white_player, game.black_player]))];
  const { data: profiles } = await supabase.from('profiles').select('id, username, rating').in('id', ids);
  host.innerHTML = data.map(game => {
    const white = profiles?.find(p => p.id === game.white_player);
    const black = profiles?.find(p => p.id === game.black_player);
    const chess = new Chess(game.fen);
    return `<article class="watch-card"><div class="watch-card-top"><span class="tag tag-live"><i></i> LIVE</span><span>${esc(game.time_control || '10+0')}</span></div><div class="watch-matchup"><div>${avatar(white?.username || 'W', 'normal')}<strong>${esc(white?.username || 'White')}</strong><small>${white?.rating || 1200}</small></div><span class="versus">VS</span><div>${avatar(black?.username || 'B', 'normal')}<strong>${esc(black?.username || 'Black')}</strong><small>${black?.rating || 1200}</small></div></div><div class="watch-card-bottom"><span>${chess.history().length} moves played</span><button class="button button-green button-small" data-action="spectate" data-id="${game.id}">Watch game →</button></div></article>`;
  }).join('');
}

async function loadHomeLiveGames() {
  const host = $('#home-live-games');
  if (!host) return;
  if (!supabase || !state.user) { host.innerHTML = `<div class="empty-inline">Sign in to see live games from the community.</div>`; return; }
  const { data } = await supabase.from('games').select('id, white_player, black_player, time_control').eq('status', 'active').eq('is_public', true).limit(3);
  if (!data?.length) { host.innerHTML = `<div class="empty-inline">No public games live right now.</div>`; return; }
  const ids = [...new Set(data.flatMap(game => [game.white_player, game.black_player]))];
  const { data: profiles } = await supabase.from('profiles').select('id, username').in('id', ids);
  host.innerHTML = data.map(game => `<div class="live-row"><span class="live-dot"></span><span>${esc(profiles?.find(p => p.id === game.white_player)?.username || 'White')} vs ${esc(profiles?.find(p => p.id === game.black_player)?.username || 'Black')}</span><button data-action="spectate" data-id="${game.id}">Watch →</button></div>`).join('');
}

async function loadRecentGames(containerId) {
  const host = document.getElementById(containerId);
  if (!host) return;
  if (!supabase || !state.user) {
    host.innerHTML = '<div class="empty-state"><span class="empty-symbol">♜</span><strong>Sign in to save your match history</strong></div>';
    return;
  }
  const { data, error } = await supabase.from('games').select('id, white_player, black_player, result, status, time_control, updated_at, rating_applied, rating_type, white_rating_change, black_rating_change').or(`white_player.eq.${state.user.id},black_player.eq.${state.user.id}`).order('updated_at', { ascending: false }).limit(8);
  if (error) { host.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; return; }
  if (!data?.length) {
    host.innerHTML = '<div class="empty-state"><span class="empty-symbol">♜</span><strong>Your story starts with a game</strong><p>Challenge a friend or play the computer to get started.</p></div>';
    return;
  }
  const opponentIds = [...new Set(data.map(game => game.white_player === state.user.id ? game.black_player : game.white_player))];
  const { data: profiles } = await supabase.from('profiles').select('id, username').in('id', opponentIds);
  host.innerHTML = `<div class="history-list">${data.map(game => {
    const playerIsWhite = game.white_player === state.user.id;
    const opponentId = playerIsWhite ? game.black_player : game.white_player;
    const opponent = profiles?.find(profile => profile.id === opponentId)?.username || 'Player';
    const outcome = game.status === 'abandoned' ? 'Abandoned' : game.status !== 'finished' ? 'In progress' : game.result === '1/2-1/2' ? 'Draw' : (game.result === '1-0') === playerIsWhite ? 'Won' : 'Lost';
    const outcomeClass = outcome === 'Won' ? 'result-win' : outcome === 'Lost' ? 'result-loss' : 'result-draw';
    const date = game.updated_at ? new Date(game.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
    const ratingChange = game.rating_applied ? (playerIsWhite ? game.white_rating_change : game.black_rating_change) : null;
    const ratingMeta = ratingChange === null || ratingChange === undefined ? '' : `<small class="rating-delta ${ratingChange >= 0 ? 'rating-up' : 'rating-down'}">${ratingChange >= 0 ? '+' : ''}${ratingChange} ${game.rating_type || 'ELO'}</small>`;
    return `<div class="history-row"><span class="history-opponent">${avatar(opponent, 'small')}<span><strong>${esc(opponent)}</strong><small>${esc(game.time_control || '10+0')} · ${date}</small></span></span><span class="history-outcome"><span class="history-result ${outcomeClass}">${outcome}</span>${ratingMeta}</span></div>`;
  }).join('')}</div>`;
}

async function loadLeaderboard() {
  const host = $('#leaderboard-rows');
  if (!host) return;
  if (!supabase) { host.innerHTML = `<div class="empty-state"><strong>Connect to see the leaderboard</strong><p>Player ratings are stored in Supabase.</p></div>`; return; }
  const { data, error } = await supabase.from('profiles').select('id, username, rating, games_played').order('rating', { ascending: false }).limit(50);
  if (error) { host.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; return; }
  host.innerHTML = `<div class="leaderboard-header"><span>RANK</span><span>PLAYER</span><span>GAMES</span><span>RATING</span></div>${(data || []).map((player, index) => `<div class="leaderboard-row ${player.id === state.user?.id ? 'you-row' : ''}"><span class="rank-number">${String(index + 1).padStart(2, '0')}</span><span class="leader-player">${avatar(player.username, 'small')}<strong>${esc(player.username || 'Player')}${player.id === state.user?.id ? ' (you)' : ''}</strong></span><span>${player.games_played || 0}</span><strong class="rating-number">${player.rating || 1200}</strong></div>`).join('') || '<div class="empty-state">No rated players yet.</div>'}`;
}

function initPuzzleBoard() {
  const host = $('#puzzle-board-host');
  if (!host) return;
  const puzzle = PUZZLES[state.puzzleIndex % PUZZLES.length];
  state.puzzleGame = new Chess(puzzle.fen);
  state.puzzleLine = puzzle.line;
  state.puzzleStep = 0;
  state.puzzleSelected = null;
  host.innerHTML = renderBoard(state.puzzleGame, { orientation: 'w', interactive: true, boardId: 'puzzle-board' });
}
function handlePuzzleClick(square) {
  if (!state.puzzleGame || state.puzzleStep >= state.puzzleLine.length) return;
  const piece = state.puzzleGame.get(square);
  if (piece?.color === state.puzzleGame.turn() && (!state.puzzleSelected || square !== state.puzzleSelected)) {
    state.puzzleSelected = square;
  } else if (state.puzzleSelected && state.puzzleSelected !== square) {
    const from = state.puzzleSelected;
    state.puzzleSelected = null;
    try {
      const move = state.puzzleGame.move({ from, to: square, promotion: 'q' });
      if (move) {
        playSound(move.captured ? 'capture' : 'move');
        const expected = state.puzzleLine[state.puzzleStep];
        if (`${move.from}${move.to}${move.promotion || ''}` === expected) {
          state.puzzleStep++;
          $('#puzzle-feedback').textContent = state.puzzleStep < state.puzzleLine.length ? 'Good move. Keep going.' : 'Puzzle solved.';
          if (state.puzzleStep >= state.puzzleLine.length) playSound('finish');
        } else {
          state.puzzleGame.undo();
          $('#puzzle-feedback').textContent = 'Not quite. Look for a forcing move.';
        }
      }
    } catch { $('#puzzle-feedback').textContent = 'Try another move.'; }
  } else if (state.puzzleSelected === square) state.puzzleSelected = null;
  const board = $('#puzzle-board-host');
  if (board) board.innerHTML = renderBoard(state.puzzleGame, { orientation: 'w', interactive: true, selected: state.puzzleSelected, boardId: 'puzzle-board' });
}

async function openMessages(friendId, friendName) {
  if (!supabase || !state.user) return toast('Sign in to message friends.');
  state.messageFriend = { id: friendId, username: friendName };
  const { data } = await supabase.from('messages').select('*').or(`and(sender_id.eq.${state.user.id},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${state.user.id})`).order('created_at', { ascending: true }).limit(100);
  state.messages = data || [];
  renderMessageModal();
  if (state.messageChannel) supabase.removeChannel(state.messageChannel);
  state.messageChannel = supabase.channel(`dm-${state.user.id}-${friendId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `recipient_id=eq.${state.user.id}` }, async payload => {
      if (payload.new.sender_id === friendId) await reloadCurrentMessages();
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `sender_id=eq.${state.user.id}` }, async payload => {
      if (payload.new.recipient_id === friendId) await reloadCurrentMessages();
    })
    .subscribe();
}
async function reloadCurrentMessages() {
  if (!state.messageFriend || !supabase || !state.user) return;
  const friendId = state.messageFriend.id;
  const { data } = await supabase.from('messages').select('*').or(`and(sender_id.eq.${state.user.id},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${state.user.id})`).order('created_at', { ascending: true }).limit(100);
  state.messages = data || [];
  if (state.modal && $('#message-list')) {
    const list = $('#message-list');
    list.innerHTML = state.messages.map(message => `<div class="chat-bubble ${message.sender_id === state.user.id ? 'mine' : ''}">${esc(message.body)}<small>${new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>`).join('') || '<div class="empty-inline">Start the conversation.</div>';
    list.scrollTop = list.scrollHeight;
  }
}
function renderMessageModal() {
  const friend = state.messageFriend;
  openModal(`<div class="modal-head"><div class="message-title">${avatar(friend.username, 'normal')}<div><span class="section-kicker">DIRECT MESSAGE</span><h2>${esc(friend.username)}</h2></div></div><button class="modal-close" data-action="close-modal">×</button></div><div class="message-list" id="message-list">${state.messages.map(message => `<div class="chat-bubble ${message.sender_id === state.user.id ? 'mine' : ''}">${esc(message.body)}<small>${new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>`).join('') || '<div class="empty-inline">Start the conversation.</div>'}</div><form id="message-form" class="message-form"><input name="body" maxlength="1000" placeholder="Write a message…" autocomplete="off" required /><button class="button button-green" type="submit">Send</button></form>`);
  const list = $('#message-list');
  if (list) list.scrollTop = list.scrollHeight;
}

async function sendMessage(form) {
  const body = String(new FormData(form).get('body') || '').trim();
  if (!body || !state.messageFriend || !supabase) return;
  const { error } = await supabase.from('messages').insert({ sender_id: state.user.id, recipient_id: state.messageFriend.id, body });
  if (error) return toast(error.message, 'warning');
  await openMessages(state.messageFriend.id, state.messageFriend.username);
}

function showLesson(topic) {
  const lessons = {
    basics: ['Control the center', 'Central pawns and active pieces make it easier to control important squares. Begin by fighting for e4, d4, e5 and d5.'],
    castling: ['Castle with purpose', 'Castling moves your king to safety and brings a rook toward the center. Develop your minor pieces first, then castle when the position allows it.'],
    endgame: ['Make your king active', 'When queens and many pieces come off, the king becomes a powerful active piece. Bring it toward passed pawns and key squares.'],
  };
  const [title, body] = lessons[topic] || lessons.basics;
  openModal(`<div class="modal-head"><div><span class="section-kicker">KNIGHTLY STUDY ROOM</span><h2>${title}.</h2></div><button class="modal-close" data-action="close-modal">×</button></div><p class="lesson-copy">${body}</p><button class="button button-green button-full" data-action="close-modal">Got it</button>`);
}

function leaveGame() {
  clearInterval(state.clockTimer);
  if (state.matchmakingChannel && supabase) supabase.removeChannel(state.matchmakingChannel);
  state.matchmakingChannel = null;
  if (state.activeChannel && supabase) supabase.removeChannel(state.activeChannel);
  state.activeChannel = null;
  state.currentGame = null;
  state.currentGameId = null;
  state.isSpectating = false;
  state.clockRunning = false;
  state.page = 'play';
  render();
}

// Single delegated event handlers keep the interface responsive after page renders.
document.addEventListener('click', async event => {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { setPage(pageButton.dataset.page); return; }
  const boardSquare = event.target.closest('[data-square]');
  if (boardSquare) { handleBoardClick(boardSquare.dataset.square, boardSquare.dataset.board); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  try {
    switch (action) {
      case 'auth': authModal('login'); break;
      case 'auth-signup': authModal('signup'); break;
      case 'auth-login': authModal('login'); break;
      case 'close-modal': closeModal(); break;
      case 'backdrop': if (event.target === button) { if (state.matchmakingChannel) await cancelMatchmaking(); else closeModal(); } break;
      case 'show-setup': setupModal(); break;
      case 'settings': settingsModal(); break;
      case 'test-sound': playSound('finish'); break;
      case 'coach-session': openModal(`<div class="modal-head"><div><span class="section-kicker">GUIDED COACHING</span><h2>Read the position.</h2><p class="modal-subtitle">Use the same scan before every move.</p></div><button class="modal-close" data-action="close-modal">×</button></div><div class="coach-checklist"><div><b>01</b><span><strong>What changed?</strong><small>Check every capture, check and new attack from your opponent.</small></span></div><div><b>02</b><span><strong>What is forcing?</strong><small>Look at checks, captures and direct threats first.</small></span></div><div><b>03</b><span><strong>What becomes loose?</strong><small>Before playing, verify that your destination square and pieces are safe.</small></span></div></div><button class="button button-accent button-full" data-action="close-modal">Start using the checklist</button>`, true); break;
      case 'sign-out': if (state.gameMode === 'online') leaveGame(); await supabase.auth.signOut(); await refreshAccount(); toast('Signed out.'); break;
      case 'new-computer': newGame('computer'); break;
      case 'ranked-match': if (!state.user) authModal('login'); else rankedMatchModal(); break;
      case 'cancel-matchmaking': await cancelMatchmaking(); break;
      case 'new-local': newGame('local'); break;
      case 'quick-match': toast('Challenge a friend to start an online game.', 'warning'); break;
      case 'view-watch': setPage('watch'); break;
      case 'open-challenge': if (!state.user) authModal('login'); else if (!state.friends.length) setPage('friends'); else challengeModal(); break;
      case 'add-friend': if (!state.user) authModal('login'); else addFriendModal(); break;
      case 'challenge': if (!state.user) authModal('login'); else challengeModal(button.dataset.id); break;
      case 'send-challenge': {
        const friendId = button.dataset.id || $('#challenge-friend')?.value;
        const time = $('#challenge-time')?.value || '10+0';
        const message = $('#challenge-message');
        button.disabled = true;
        try { await sendChallenge(friendId, time); closeModal(); toast('Challenge sent.'); }
        catch (error) { if (message) message.textContent = error.message; button.disabled = false; }
        break;
      }
      case 'accept-friend': await acceptFriendRequest(button.dataset.id, true); toast('Friend request accepted.'); break;
      case 'decline-friend': await acceptFriendRequest(button.dataset.id, false); toast('Request declined.'); break;
      case 'accept-challenge': await answerChallenge(button.dataset.id, true); break;
      case 'decline-challenge': await answerChallenge(button.dataset.id, false); break;
      case 'spectate': {
        const { data, error } = await supabase.from('games').select('*').eq('id', button.dataset.id).single();
        if (error) throw error;
        await openOnlineGame(data, true);
        break;
      }
      case 'message': await openMessages(button.dataset.id, button.dataset.name); break;
      case 'edit-profile': openModal(`<div class="modal-head"><div><span class="section-kicker">PLAYER SETTINGS</span><h2>Edit your profile.</h2><p class="modal-subtitle">Your username is how other players find you.</p></div><button class="modal-close" data-action="close-modal">×</button></div><form id="profile-form" class="form-stack"><label>Username<input name="username" minlength="3" maxlength="20" pattern="[A-Za-z0-9_]+" value="${esc(state.profile?.username || getUsername())}" required /><small>3–20 characters. Letters, numbers and underscores.</small></label><label>Display name<input name="display_name" maxlength="32" value="${esc(state.profile?.display_name || getUsername())}" /></label><button class="button button-accent button-full" type="submit">Save profile</button><div class="form-message" id="profile-message"></div></form>`); break;
      case 'undo-move': if (state.currentGame && state.gameMode !== 'online' && state.currentGame.history().length) { state.currentGame.undo(); if (state.gameMode === 'computer' && state.currentGame.turn() === 'b') state.currentGame.undo(); state.lastMove = state.currentGame.history({ verbose: true }).at(-1) ? [state.currentGame.history({ verbose: true }).at(-1).from, state.currentGame.history({ verbose: true }).at(-1).to] : null; render(); } break;
      case 'flip-board': state.boardFlipped = !state.boardFlipped; render(); break;
      case 'resign': {
        state.clockRunning = false; clearInterval(state.clockTimer);
        if (state.gameMode === 'online' && state.currentGameId) await finishOnlineGame('resign');
        toast('You resigned.'); leaveGame(); break;
      }
      case 'leave-game': leaveGame(); break;
      case 'promote': closeModal(); await makeMove(button.dataset.from, button.dataset.to, button.dataset.piece); break;
      case 'reset-puzzle': initPuzzleBoard(); { const feedback = $('#puzzle-feedback'); if (feedback) feedback.textContent = 'White to move.'; } break;
      case 'next-puzzle': state.puzzleIndex = (state.puzzleIndex + 1) % PUZZLES.length; render(); break;
      case 'learn-basics': showLesson('basics'); break;
      case 'learn-castling': showLesson('castling'); break;
      case 'learn-endgame': showLesson('endgame'); break;
      default: break;
    }
  } catch (error) { toast(error.message || 'Something went wrong.', 'warning'); }
});

document.addEventListener('submit', async event => {
  event.preventDefault();
  if (event.target.id === 'auth-form') return handleAuthSubmit(event.target);
  if (event.target.id === 'add-friend-form') {
    const message = $('#friend-message');
    try { await sendFriendRequest(new FormData(event.target).get('username')); message.textContent = 'Friend request sent.'; event.target.reset(); await loadFriendRequests(); }
    catch (error) { message.textContent = error.message; }
  }
  if (event.target.id === 'message-form') await sendMessage(event.target);
  if (event.target.id === 'matchmaking-form') {
    const message = $('#matchmaking-message');
    const button = $('button[type="submit"]', event.target);
    const timeControl = String(new FormData(event.target).get('timeControl') || '10+0');
    button.disabled = true; message.textContent = 'Joining the queue…';
    try { await joinMatchmaking(timeControl); } catch (error) { message.textContent = error.message; button.disabled = false; }
  }
  if (event.target.id === 'profile-form') {
    const message = $('#profile-message');
    const formData = new FormData(event.target);
    const username = String(formData.get('username') || '').trim().toLowerCase();
    const display_name = String(formData.get('display_name') || '').trim();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) { message.textContent = 'Username must be 3–20 characters using letters, numbers or underscores.'; return; }
    const { data, error } = await supabase.from('profiles').update({ username, display_name }).eq('id', state.user.id).select().single();
    if (error) message.textContent = error.code === '23505' ? 'That username is already taken.' : error.message;
    else { state.profile = data; closeModal(); render(); toast('Profile updated.'); }
  }
  if (event.target.id === 'settings-form') {
    const values = new FormData(event.target);
    state.settings = {
      theme: String(values.get('theme') || 'midnight'), board: String(values.get('board') || 'sage'),
      accent: String(values.get('accent') || 'green'), pieceStyle: String(values.get('pieceStyle') || 'porcelain'),
      pieceScale: String(values.get('pieceScale') || 'normal'), density: String(values.get('density') || 'comfortable'),
      boardSize: String(values.get('boardSize') || 'standard'),
      sound: values.get('sound') === 'on', animations: values.get('animations') === 'on',
      legalMoves: values.get('legalMoves') === 'on', coordinates: values.get('coordinates') === 'on',
    };
    localStorage.setItem('knightly-settings', JSON.stringify(state.settings));
    applySettings(state.settings);
    closeModal(); render(); toast('Your preferences have been saved.');
  }
});

async function boot() {
  applySettings(state.settings);
  renderShell('<div class="boot-screen"><span class="brand-mark">♞</span><strong>Loading Knightly…</strong></div>');
  if (supabase) {
    supabase.auth.onAuthStateChange((_event, _session) => { refreshAccount().catch(error => console.error(error)); });
    await refreshAccount();
  } else render();
  // Keep the initial screen useful even before the backend is configured.
  if (state.page === 'home' && state.user) await loadHomeLiveGames();
}

boot().catch(error => { console.error(error); render(); toast('Knightly loaded with limited features.', 'warning'); });
