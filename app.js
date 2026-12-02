(() => {
  const app = document.getElementById('app');
  const game = window.WordPKGame;
  const matchLib = window.WordPKMatch;
  const CONNECT_FAIL_MSG = matchLib.CONNECT_FAIL_MSG;
  const ROOM_MISSING_MSG = matchLib.ROOM_MISSING_MSG;

  const PEER_CDNS = [
    'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js',
  ];

  // Prefer local (same-WiFi) ICE host candidates first; STUN is only a fallback.
  // No TURN server is used.
  const PEER_OPTIONS = {
    host: '0.peerjs.com',
    port: 443,
    path: '/',
    secure: true,
    pingInterval: 5000,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
      iceCandidatePoolSize: 2,
    },
    debug: 0,
  };

  const state = {
    screen: 'home',
    name: localStorage.getItem('wenyanpk-name') || '',
    packId: localStorage.getItem('wenyanpk-pack') || 'mixed',
    packs: [],
    error: '',
    room: null,
    you: null,
    play: null,
    end: null,
    solo: null,
    banner: '',
    notice: '',
    busy: '',
    role: null,
    peer: null,
    conn: null,
    guestConn: null,
    guestId: null,
    match: null,
    roomCode: '',
    hostTimers: [],
    joinCode: '',
    myCharId: localStorage.getItem('wenyanpk-char') || 'chiheng',
    fightPoses: { left: 'idle', right: 'idle' },
    fightImpact: false,
    hp: {},
  };

  const fight = window.WordPKFight;

  function $(sel, root = document) {
    return root.querySelector(sel);
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function typeLabel(type) {
    const map = {
      complete: '名句补全',
      meaning: '诗句意思',
      word: '加点实词',
      translate: '句子翻译',
      punctuate: '断句',
      note: '课下注释',
    };
    return map[type] || '';
  }

  function packById(id) {
    return state.packs.find((p) => p.id === id) || state.packs[0];
  }

  function sidesFrom(players) {
    const list = players && players.length ? players : [];
    const me = list.find((p) => p.id === state.you) || list[0];
    const other = list.find((p) => p.id !== (me && me.id)) || list[1];
    return { me, other };
  }

  function charOf(player, fallbackOtherOf) {
    if (player && fight.normalizeChar(player.charId)) return player.charId;
    if (player && player.id === state.you) return fight.normalizeChar(state.myCharId) || 'chiheng';
    if (fallbackOtherOf) return fight.otherCharId(fallbackOtherOf);
    return 'lanche';
  }

  function stageHtml(opts) {
    const o = opts || {};
    const leftPose = o.leftPose || 'idle';
    const rightPose = o.rightPose || 'idle';
    const cls = ['stage'];
    if (o.compact) cls.push('compact');
    if (o.lobby) cls.push('lobby');
    if (o.impact) cls.push('impact');
    const leftSrc = o.leftChar ? fight.sprite(o.leftChar, leftPose) : '';
    const rightSrc = o.rightChar ? fight.sprite(o.rightChar, rightPose) : '';
    return `<div class="${cls.join(' ')}" aria-hidden="true">
      ${leftSrc ? `<img class="fighter left flip pose-${esc(leftPose)}" src="${esc(leftSrc)}" alt="" />` : ''}
      ${rightSrc ? `<img class="fighter right pose-${esc(rightPose)}" src="${esc(rightSrc)}" alt="" />` : ''}
    </div>`;
  }

  function charPickerHtml() {
    return fight.IDS.map((id) => {
      const c = fight.charById(id);
      const on = state.myCharId === id ? ' on' : '';
      return `<button class="char-pick${on}" data-char="${esc(id)}" type="button">
        <img src="${esc(c.poses.portrait)}" alt="${esc(c.name)}" />
        <b>${esc(c.name)}</b>
        <span>${esc(c.subtitle)}</span>
      </button>`;
    }).join('');
  }

  function bindCharPicker() {
    app.querySelectorAll('[data-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = fight.normalizeChar(btn.getAttribute('data-char'));
        if (!id) return;
        pickMyChar(id);
        render();
      });
    });
  }

  function pushLobby() {
    if (!state.match) return;
    const base = Object.assign({ type: 'lobby', code: state.roomCode }, state.match.publicState());
    if (state.guestConn) sendTo(state.guestConn, Object.assign({}, base, { you: state.guestId }));
    onServer(Object.assign({}, base, { you: state.you }));
  }

  function pickMyChar(id) {
    state.myCharId = id;
    localStorage.setItem('wenyanpk-char', id);
    if (state.role === 'host' && state.match && state.match.status !== 'playing') {
      state.match.setChar(state.you, id);
      pushLobby();
      return true;
    }
    if (state.role === 'guest' && state.conn) {
      sendTo(state.conn, { type: 'pick_char', charId: id });
      if (state.room && state.room.players) {
        const me = state.room.players.find((p) => p.id === state.you);
        if (me) me.charId = id;
      }
    }
    return false;
  }

  function resetHp(players) {
    state.hp = {};
    (players || []).forEach((p) => {
      state.hp[p.id] = fight.MAX_HP;
    });
  }

  function hpPips(player) {
    if (!player) return '';
    const hp = state.hp[player.id] != null ? state.hp[player.id] : fight.MAX_HP;
    const cells = Array.from({ length: fight.MAX_HP }, (_, i) => `<i class="${i < hp ? 'on' : ''}"></i>`).join('');
    return `<div class="hp-pips" title="体力 ${hp}/${fight.MAX_HP}">${cells}</div>`;
  }

  function applyFightResult(results, players) {
    const { me, other } = sidesFrom(players);
    const a = results && me ? results[me.id] : null;
    const b = results && other ? results[other.id] : null;
    const poses = fight.posesFromResults(a, b);
    state.fightPoses = { left: poses.a, right: poses.b };
    state.fightImpact = Boolean((a && a.correct) || (b && b.correct) || (a && !a.correct) || (b && !b.correct));
    if (a && !a.correct && me) state.hp[me.id] = Math.max(0, (state.hp[me.id] != null ? state.hp[me.id] : fight.MAX_HP) - 1);
    if (b && !b.correct && other) state.hp[other.id] = Math.max(0, (state.hp[other.id] != null ? state.hp[other.id] : fight.MAX_HP) - 1);
  }

  function applyEndPoses(end) {
    const { me, other } = sidesFrom(end && end.players);
    if (end && end.tie) {
      state.fightPoses = { left: 'idle', right: 'idle' };
    } else if (end && end.winner && me && end.winner === me.id) {
      state.fightPoses = { left: 'win', right: 'lose' };
    } else {
      state.fightPoses = { left: 'lose', right: 'win' };
    }
    state.fightImpact = false;
    if (end && end.missed) {
      for (const p of end.players || []) {
        state.hp[p.id] = fight.hpFromMissed(end.missed[p.id]);
      }
    }
  }

  function currentStageOpts(extra) {
    const players =
      (state.play && state.play.players) ||
      (state.end && state.end.players) ||
      (state.room && state.room.players) ||
      [];
    const { me, other } = sidesFrom(players);
    const leftChar = charOf(me);
    const rightChar = other ? charOf(other, leftChar) : null;
    return Object.assign(
      {
        leftChar,
        rightChar,
        leftPose: state.fightPoses.left,
        rightPose: state.fightPoses.right,
        impact: state.fightImpact,
      },
      extra || {}
    );
  }

  function defaultName(fallback) {
    return (state.name || '').trim() || fallback;
  }

  async function loadPacks() {
    const res = await fetch('questions.json', { cache: 'no-cache' });
    const data = await res.json();
    state.packs = data.packs || [];
    if (!packById(state.packId) && state.packs[0]) state.packId = state.packs[0].id;
  }

  function showBanner(text) {
    state.banner = text;
    render();
    setTimeout(() => {
      if (state.banner === text) {
        state.banner = '';
        const el = document.querySelector('.banner');
        if (el) el.classList.remove('show');
      }
    }, 1800);
  }


  function applyRound(msg) {
    let endsAt = msg.endsAt;
    if (msg.serverNow != null) {
      endsAt = msg.endsAt + (Date.now() - msg.serverNow);
    }
    state.play = {
      round: msg.round,
      total: msg.total,
      word: msg.prompt || msg.word,
      prompt: msg.prompt || msg.word,
      type: msg.qType || '',
      source: msg.source || '',
      options: msg.options,
      endsAt: endsAt,
      limitMs: msg.limitMs || 8000,
      scores: msg.scores || {},
      defenseLeft: msg.defenseLeft || {},
      players: msg.players || (state.room && state.room.players) || [],
      locked: Boolean(msg.locked),
      picked: null,
      disabledOptions: msg.disabledOptions || [],
      result: msg.result || null,
    };
    if (state.room && msg.players) state.room.players = msg.players;
    if (msg.round === 1) resetHp(state.play.players);
    state.fightPoses = { left: 'idle', right: 'idle' };
    state.fightImpact = false;
  }

  function onServer(msg) {
    if (msg.type === 'error') {
      state.error = msg.message;
      state.busy = '';
      render();
      return;
    }
    if (msg.type === 'created' || msg.type === 'joined' || msg.type === 'rejoined' || msg.type === 'lobby') {
      state.error = '';
      state.busy = '';
      state.room = Object.assign({}, state.room || {}, msg);
      state.you = msg.you || state.you;
      state.screen = 'lobby';
      if (msg.snapshot && msg.type === 'rejoined' && msg.status === 'playing') {
        applyRound(msg.snapshot);
        state.screen = 'play';
      }
      state.notice = '';
      render();
      return;
    }
    if (msg.type === 'round') {
      applyRound(msg);
      state.screen = 'play';
      state.notice = '';
      render();
      return;
    }
    if (msg.type === 'defense') {
      if (state.play) {
        state.play.disabledOptions = msg.disabledOptions || [];
        state.play.locked = false;
        state.play.picked = null;
        if (msg.defenseLeft != null && state.you) {
          state.play.defenseLeft = state.play.defenseLeft || {};
          state.play.defenseLeft[state.you] = msg.defenseLeft;
        }
      }
      state.fightPoses = Object.assign({}, state.fightPoses, { left: 'defend' });
      showBanner('触发防御，抵消一次');
      return;
    }
    if (msg.type === 'opponent_defense') {
      state.notice = `${msg.name} 触发了防御`;
      if (state.play && msg.defenseLeft) state.play.defenseLeft = msg.defenseLeft;
      state.fightPoses = Object.assign({}, state.fightPoses, { right: 'defend' });
      render();
      return;
    }
    if (msg.type === 'answer_ack') {
      if (state.play) {
        state.play.locked = msg.locked;
        state.play.picked = msg.optionIndex;
      }
      state.notice = '已锁定，等待对方…';
      render();
      return;
    }
    if (msg.type === 'round_result') {
      if (state.play) {
        state.play.result = msg;
        state.play.locked = true;
        state.play.scores = msg.scores;
        if (msg.players) state.play.players = msg.players;
        applyFightResult(msg.results, state.play.players);
      }
      state.notice = '';
      render();
      return;
    }
    if (msg.type === 'match_end') {
      state.end = msg;
      state.screen = 'end';
      state.play = null;
      clearHostTimers();
      applyEndPoses(msg);
      render();
      return;
    }
    if (msg.type === 'opponent_left') {
      state.notice = `${msg.name || '对手'} 暂时离开，可以等他重连`;
      if (msg.players && state.room) state.room.players = msg.players;
      render();
      return;
    }
    if (msg.type === 'opponent_rejoined') {
      state.notice = `${msg.name || '对手'} 已回来`;
      if (msg.players && state.room) state.room.players = msg.players;
      render();
      return;
    }
  }

  function startTimer() {
    const el = document.querySelector('.timer');
    const num = document.querySelector('.timer span');
    if (!el || !state.play || state.play.result) return;
    const tick = () => {
      if (!state.play || state.play.result) return;
      const left = Math.max(0, state.play.endsAt - Date.now());
      const p = left / state.play.limitMs;
      el.style.setProperty('--p', String(p * 100));
      if (num) num.textContent = String(Math.ceil(left / 1000));
      if (left > 0) requestAnimationFrame(tick);
    };
    tick();
  }

  function render() {
    if (state.screen === 'home') renderHome();
    else if (state.screen === 'join') renderJoin();
    else if (state.screen === 'lobby') renderLobby();
    else if (state.screen === 'play') renderPlay();
    else if (state.screen === 'end') renderEnd();
    else if (state.screen === 'solo') renderSolo();
    afterRender();
  }

  function afterRender() {
    if (state.banner) {
      requestAnimationFrame(() => {
        const el = document.querySelector('.banner');
        if (el) el.classList.add('show');
      });
    }
    if (state.screen === 'play' || state.screen === 'solo') startTimer();
  }

  function renderHome() {
    const packs = state.packs
      .map(
        (p) => `
        <button class="pack ${state.packId === p.id ? 'on' : ''}" data-pack="${esc(p.id)}" type="button">
          <b>${esc(p.name)}</b>
          <span>${esc(p.subtitle)} · ${(p.questions || p.words || []).length} 题</span>
        </button>`
      )
      .join('');
    app.innerHTML = `
      <div class="top-title">
        <div class="badge">课间对战</div>
        <h1>语文 PK</h1>
        <p class="sub">古诗词、文言文和课下注释，同一链接就能玩。答对出招，答错挨打。一方开房间，另一方输入 4 位房间号加入。也可先单人挑战电脑。</p>
      </div>
      <div class="panel">
        <label for="name">你的名字（可留空）</label>
        <input id="name" type="text" maxlength="12" placeholder="选手1" value="${esc(state.name)}" autocomplete="nickname" />
        <label>选择角色（可跳过）</label>
        <div class="char-list">${charPickerHtml()}</div>
        <label>选择题库</label>
        <div class="pack-list">${packs}</div>
        <div class="actions">
          <button class="btn btn-gold" id="create" type="button"${state.busy ? ' disabled' : ''}>创建房间</button>
          <button class="btn btn-coral" id="join" type="button"${state.busy ? ' disabled' : ''}>加入房间</button>
          <button class="btn btn-teal" id="solo" type="button"${state.busy ? ' disabled' : ''}>单人挑战电脑</button>
        </div>
        ${state.busy ? `<div class="busy">${esc(state.busy)}</div>` : ''}
        ${state.error ? `<div class="err">${esc(state.error)}</div>` : ''}
      </div>
    `;
    $('#name').addEventListener('input', (e) => {
      state.name = e.target.value;
      localStorage.setItem('wenyanpk-name', state.name);
    });
    bindCharPicker();
    app.querySelectorAll('[data-pack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.packId = btn.getAttribute('data-pack');
        localStorage.setItem('wenyanpk-pack', state.packId);
        render();
      });
    });
    $('#create').addEventListener('click', () => {
      state.error = '';
      createHostRoom();
    });
    $('#join').addEventListener('click', () => {
      state.error = '';
      state.joinCode = '';
      state.screen = 'join';
      render();
    });
    $('#solo').addEventListener('click', () => startSolo());
  }

  function renderJoin() {
    const digits = (state.joinCode || '').slice(0, 4);
    const slots = [0, 1, 2, 3]
      .map((i) => `<span class="${digits[i] ? '' : 'empty'}">${esc(digits[i] || '')}</span>`)
      .join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清空', '0', '删除']
      .map((k) => {
        const ghost = k === '清空' || k === '删除' ? ' ghost' : '';
        return `<button class="key${ghost}" type="button" data-key="${esc(k)}">${esc(k)}</button>`;
      })
      .join('');
    app.innerHTML = `
      <div class="top-title">
        <div class="badge">加入房间</div>
        <h1>输入房间号</h1>
      </div>
      <div class="panel">
        <label>4 位房间号</label>
        <div class="pin-slots" id="pins">${slots}</div>
        <div class="keypad">${keys}</div>
        <div class="actions">
          <button class="btn btn-gold" id="go" type="button"${state.busy || digits.length < 4 ? ' disabled' : ''}>${state.busy ? '正在加入…' : '加入对战'}</button>
          <button class="btn btn-ghost" id="back" type="button">返回</button>
        </div>
        ${state.busy ? `<div class="busy">${esc(state.busy)}</div>` : ''}
        ${state.error ? `<div class="err">${esc(state.error)}</div>` : ''}
      </div>
    `;
    app.querySelectorAll('[data-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.busy) return;
        const k = btn.getAttribute('data-key');
        if (k === '清空') state.joinCode = '';
        else if (k === '删除') state.joinCode = (state.joinCode || '').slice(0, -1);
        else if ((state.joinCode || '').length < 4) state.joinCode = (state.joinCode || '') + k;
        state.error = '';
        render();
        if (state.joinCode.length === 4) joinGuestRoom(state.joinCode);
      });
    });
    $('#go').addEventListener('click', () => {
      if ((state.joinCode || '').length < 4) {
        state.error = '请输入 4 位房间号';
        render();
        return;
      }
      joinGuestRoom(state.joinCode);
    });
    $('#back').addEventListener('click', () => {
      if (state.busy) return;
      state.error = '';
      state.busy = '';
      state.screen = 'home';
      render();
    });
  }

  function renderLobby() {
    const room = state.room || {};
    const players = (room.players || []).map((p) => esc(p.name)).join('  vs  ') || '等待中';
    const ready = (room.players || []).length >= 2;
    const isHost = state.role === 'host' || room.hostId === state.you;
    app.innerHTML = `
      <div class="top-title">
        <div class="badge">${esc(room.packName || '对战房间')}</div>
        <h1>房间号</h1>
      </div>
      <div class="panel code-box">
        <div class="code">${esc(room.code || state.roomCode)}</div>
        <p class="hint">把这个号码告诉另一台设备，打开同一个网址后点「加入房间」。两台请连着同一个 WiFi。</p>
        <p class="hint" style="margin-top:12px">当前选手：${players}${ready ? '' : ' <span class="wait-dot">…</span>'}</p>
        ${stageHtml(Object.assign(currentStageOpts({ lobby: true, impact: false }), { leftPose: 'idle', rightPose: 'idle' }))}
        <label>选择你的角色（可跳过）</label>
        <div class="char-list">${charPickerHtml()}</div>
        <div class="actions">
          ${
            isHost
              ? `<button class="btn btn-gold" id="start" type="button" ${ready ? '' : 'disabled'}>${ready ? '开始对战' : '等待对手加入'}</button>`
              : `<button class="btn btn-gold" type="button" disabled>${ready ? '等房主开始' : '已加入，等待开始'}</button>`
          }
          <button class="btn btn-ghost" id="back" type="button">返回首页</button>
        </div>
        ${state.notice ? `<div class="status-line">${esc(state.notice)}</div>` : ''}
        ${state.error ? `<div class="err">${esc(state.error)}</div>` : ''}
      </div>
    `;
    bindCharPicker();
    const start = $('#start');
    if (start && !start.disabled) start.addEventListener('click', () => hostStartMatch());
    $('#back').addEventListener('click', () => {
      teardownNet();
      state.room = null;
      state.screen = 'home';
      render();
    });
  }

  function playerSides(players, scores, defenseLeft) {
    const list = players && players.length ? players : [];
    const me = list.find((p) => p.id === state.you) || list[0];
    const other = list.find((p) => p.id !== (me && me.id)) || list[1];
    const sides = [
      { key: 'a', p: me },
      { key: 'b', p: other },
    ];
    return sides
      .map(({ key, p }) => {
        if (!p) {
          return `<div class="side ${key}"><div class="who">电脑</div><div class="score">0</div></div>`;
        }
        const mine = p.id === state.you ? ' me' : '';
        const sc = scores && scores[p.id] != null ? scores[p.id] : p.score || 0;
        const def = defenseLeft && defenseLeft[p.id] != null ? defenseLeft[p.id] : p.defenseLeft;
        const cname = fight.normalizeChar(p.charId) ? fight.charById(p.charId).name : '';
        return `
          <div class="side ${key}${mine}">
            <div class="who">${esc(p.name)}${p.id === state.you ? '（我）' : ''}${cname ? ' · ' + esc(cname) : ''}</div>
            <div class="score">${sc}</div>
            <div class="shield ${def ? '' : 'off'}">${def ? '防御 ×1' : '防御已用'}</div>
            ${hpPips(p)}
          </div>`;
      })
      .join('');
  }

  function optionsHtml(play) {
    const res = play.result;
    return play.options
      .map((opt, i) => {
        let cls = 'opt';
        if (play.disabledOptions.includes(i)) cls += ' off';
        if (play.picked === i && !res) cls += ' on';
        if (res) {
          if (i === res.correctIndex) cls += ' ok';
          else if (play.picked === i || (res.results && res.results[state.you] && res.results[state.you].choice === i))
            cls += ' bad';
        }
        return `<button class="${cls}" data-i="${i}" type="button" ${play.locked || res ? 'disabled' : ''}>${esc(opt)}</button>`;
      })
      .join('');
  }

  function renderPlay() {
    const p = state.play;
    const left = Math.max(0, Math.ceil((p.endsAt - Date.now()) / 1000));
    const sides = playerSides(p.players, p.scores, p.defenseLeft);
    let resultLine = '';
    if (p.result) {
      const mine = p.result.results && p.result.results[state.you];
      if (mine && mine.correct) resultLine = `<div class="result-pop">你答对了，本轮 <b class="ok">+${mine.score}</b></div>`;
      else if (mine && mine.timedOut) resultLine = `<div class="result-pop">时间到。正确答案：<b class="ok">${esc(p.result.answer || p.result.correctZh)}</b></div>`;
      else resultLine = `<div class="result-pop">没选对。正确答案：<b class="ok">${esc(p.result.answer || p.result.correctZh)}</b></div>`;
    }
    app.innerHTML = `
      <div class="banner">${esc(state.banner || '触发防御，抵消一次')}</div>
      <div class="hud">
        ${sides}
        <div class="round-clock" style="order:0;grid-column:2;grid-row:1">
          <div class="timer" style="--p:${(left / (p.limitMs / 1000)) * 100}"><span>${left}</span></div>
          <div class="round-num">第 ${p.round} / ${p.total} 题</div>
        </div>
      </div>
      ${stageHtml(currentStageOpts())}
      <div class="word-card">
        ${p.source || p.type ? `<div class="q-meta">${esc([typeLabel(p.type), p.source].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="word">${esc(p.prompt || p.word)}</div>
      </div>
      <div class="options">${optionsHtml(p)}</div>
      ${resultLine}
      <div class="status-line">${esc(state.notice)}</div>
    `;
    fixHud();
    app.querySelectorAll('.opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (p.locked || p.result) return;
        const i = Number(btn.dataset.i);
        p.picked = i;
        sendAnswer(i);
        render();
      });
    });
  }

  function fixHud() {
    const hud = document.querySelector('.hud');
    if (!hud) return;
    const sides = [...hud.querySelectorAll('.side')];
    const clock = hud.querySelector('.round-clock');
    if (sides.length === 2 && clock) {
      hud.innerHTML = '';
      hud.append(sides[0], clock, sides[1]);
    }
  }

  function renderEnd() {
    const e = state.end;
    const players = e.players || [];
    const me = players.find((p) => p.id === state.you);
    const other = players.find((p) => p.id !== state.you);
    let title = '平局';
    if (e.winner === state.you) title = '你赢了！';
    else if (e.winner) title = '对手获胜';
    const missed = (e.missed && e.missed[state.you]) || [];
    const rows = missed.length
      ? missed
          .map(
            (m) =>
              `<tr><td>${esc(m.prompt || m.en)}</td><td>${esc(m.answer || m.zh)}</td><td>${esc(m.picked)}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="3">本局全对，厉害！</td></tr>';
    const leftChar = charOf(me);
    const rightChar = charOf(other, leftChar);
    app.innerHTML = `
      <div class="panel end-card">
        <div class="badge">本局结束</div>
        <h2>${title}</h2>
        ${stageHtml({ leftChar, rightChar, leftPose: state.fightPoses.left, rightPose: state.fightPoses.right, compact: true })}
        <div class="score-row">
          <div>
            <div class="who">${esc(me ? me.name : '我')}（我）</div>
            <div class="score">${me ? me.score : 0}</div>
          </div>
          <div>
            <div class="who">${esc(other ? other.name : '对手')}</div>
            <div class="score">${other ? other.score : 0}</div>
          </div>
        </div>
        <div class="missed">
          <h3>你错过的题</h3>
          <table>
            <thead><tr><th>题目</th><th>正确答案</th><th>你的选择</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="actions">
          <button class="btn btn-gold" id="again" type="button">返回首页再来一局</button>
        </div>
      </div>
    `;
    $('#again').addEventListener('click', () => {
      teardownNet();
      state.room = null;
      state.end = null;
      state.solo = null;
      state.you = null;
      state.notice = '';
      state.error = '';
      state.fightPoses = { left: 'idle', right: 'idle' };
      state.fightImpact = false;
      state.hp = {};
      state.screen = 'home';
      render();
    });
  }

  // ---------- Networking (PeerJS). Loaded only when creating / joining a room. ----------
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('script ' + src));
      document.head.appendChild(s);
    });
  }

  async function loadPeerJS() {
    if (window.Peer) return window.Peer;
    let last = null;
    for (const src of PEER_CDNS) {
      try {
        await loadScript(src);
        if (window.Peer) return window.Peer;
      } catch (err) {
        last = err;
      }
    }
    throw last || new Error('PeerJS unavailable');
  }

  function openPeer(Peer, id) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = id ? new Peer(id, PEER_OPTIONS) : new Peer(PEER_OPTIONS);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          peer.destroy();
        } catch (_) {}
        reject(new Error('timeout'));
      }, 12000);
      peer.once('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(peer);
      });
      peer.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          peer.destroy();
        } catch (_) {}
        reject(err);
      });
    });
  }

  function sendTo(conn, obj) {
    if (!conn) return;
    try {
      if (conn.open) conn.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
    } catch (_) {}
  }

  function parseMsg(raw) {
    if (raw == null) return null;
    if (typeof raw === 'object' && !Array.isArray(raw) && raw.type) return raw;
    try {
      return JSON.parse(String(raw));
    } catch (_) {
      return null;
    }
  }

  function clearHostTimers() {
    for (const t of state.hostTimers) clearTimeout(t);
    state.hostTimers = [];
  }

  function armHostTimer(ms, fn) {
    const id = setTimeout(fn, Math.max(0, ms));
    state.hostTimers.push(id);
    return id;
  }

  function armRoundTimeout(waitMs) {
    clearHostTimers();
    armHostTimer(waitMs, () => {
      if (!state.match || state.match.status !== 'playing') return;
      if (!state.match.current || state.match.current.finished) return;
      const wait = state.match.finishRound('timeout', Date.now());
      armGap(wait);
    });
  }

  function armGap(wait) {
    clearHostTimers();
    armHostTimer(wait, () => {
      if (!state.match) return;
      const next = state.match.advanceAfterGap(Date.now());
      if (!next.ended) armRoundTimeout(next.waitMs);
    });
  }

  function attachHostEmitter(room, code) {
    room.setEmitter((playerId, msg) => {
      if (playerId === state.you) onServer(msg);
      else sendTo(state.guestConn, msg);
    });
    state.match = room;
    state.roomCode = code;
  }

  function handleGuestData(msg) {
    if (!msg || !state.match) return;
    if (msg.type === 'answer') {
      const result = state.match.answer(state.guestId, msg.optionIndex, Date.now());
      if (result && result.roundOver) armGap(result.waitMs);
    } else if (msg.type === 'leave') {
      const p = state.match.markDisconnected(state.guestId);
      onServer({
        type: 'opponent_left',
        name: p ? p.name : '对手',
        players: state.match.publicPlayers(),
      });
    } else if (msg.type === 'pick_char') {
      state.match.setChar(state.guestId, msg.charId);
      pushLobby();
    } else if (msg.type === 'ping') {
      sendTo(state.guestConn, { type: 'pong', t: Date.now() });
    }
  }

  function bindGuestConnection(conn, player, rejoined) {
    state.guestConn = conn;
    state.guestId = player.id;
    conn.on('data', (raw) => {
      const msg = parseMsg(raw);
      handleGuestData(msg);
    });
    conn.on('close', () => {
      if (state.guestConn !== conn) return;
      if (!state.match) return;
      const p = state.match.markDisconnected(state.guestId);
      if (state.screen === 'home') return;
      onServer({
        type: 'opponent_left',
        name: p ? p.name : '对手',
        players: state.match.publicPlayers(),
      });
    });
    conn.on('error', () => {});
    if (rejoined) {
      const payload = Object.assign(
        {
          type: 'rejoined',
          you: player.id,
          code: state.roomCode,
          snapshot: state.match.snapshotFor(player.id),
        },
        state.match.publicState()
      );
      sendTo(conn, payload);
      onServer({
        type: 'opponent_rejoined',
        name: player.name,
        players: state.match.publicPlayers(),
      });
    }
  }

  function onIncomingConnection(conn) {
    const onceOpen = () => {
      const joinTimer = setTimeout(() => {
        try {
          conn.close();
        } catch (_) {}
      }, 8000);
      const onData = (raw) => {
        const msg = parseMsg(raw);
        if (!msg) return;
        if (msg.type === 'join' || msg.type === 'rejoin') {
          clearTimeout(joinTimer);
          conn.off('data', onData);
          const result = state.match.addGuest(msg.name, msg.charId);
          if (result.error) {
            sendTo(conn, { type: 'error', message: result.error });
            setTimeout(() => {
              try {
                conn.close();
              } catch (_) {}
            }, 200);
            return;
          }
          bindGuestConnection(conn, result.player, result.rejoined);
          if (!result.rejoined) {
            sendTo(
              conn,
              Object.assign(
                { type: 'joined', you: result.player.id, code: state.roomCode },
                state.match.publicState()
              )
            );
            onServer(
              Object.assign(
                { type: 'lobby', you: state.match.hostId, code: state.roomCode },
                state.match.publicState()
              )
            );
          }
        }
      };
      conn.on('data', onData);
    };
    if (conn.open) onceOpen();
    else conn.once('open', onceOpen);
  }

  async function createHostRoom() {
    state.busy = '正在创建房间…';
    state.error = '';
    render();
    let Peer;
    try {
      Peer = await loadPeerJS();
    } catch (_) {
      state.busy = '';
      state.error = CONNECT_FAIL_MSG;
      render();
      return;
    }
    const tried = new Set();
    let peer = null;
    let code = '';
    let lastErr = null;
    for (let i = 0; i < 8; i++) {
      code = matchLib.randomDigitCode(tried);
      tried.add(code);
      try {
        peer = await openPeer(Peer, matchLib.peerIdForCode(code));
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const typ = err && err.type;
        if (typ === 'unavailable-id') continue;
        break;
      }
    }
    if (!peer) {
      state.busy = '';
      state.error = lastErr && lastErr.type === 'unavailable-id' ? '房间号忙碌，请再点一次创建房间' : CONNECT_FAIL_MSG;
      render();
      return;
    }
    const pack = packById(state.packId);
    const room = new matchLib.MatchRoom({
      packId: pack.id,
      packName: pack.name,
      pack: pack,
      hostName: defaultName('选手1'),
      hostCharId: state.myCharId,
    });
    state.role = 'host';
    state.you = room.hostId;
    state.peer = peer;
    attachHostEmitter(room, code);
    peer.on('connection', onIncomingConnection);
    peer.on('error', () => {
      if (state.screen === 'lobby' && !(state.room && state.room.players && state.room.players.length >= 2)) {
        state.notice = CONNECT_FAIL_MSG;
        render();
      }
    });
    peer.on('disconnected', () => {
      try {
        peer.reconnect();
      } catch (_) {}
    });
    state.busy = '';
    state.error = '';
    onServer(Object.assign({ type: 'created', you: room.hostId, code: code }, room.publicState()));
  }

  async function joinGuestRoom(code) {
    const digits = String(code || '').replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      state.error = '请输入 4 位房间号';
      render();
      return;
    }
    state.busy = '正在加入房间…';
    state.error = '';
    render();
    let Peer;
    try {
      Peer = await loadPeerJS();
    } catch (_) {
      state.busy = '';
      state.error = CONNECT_FAIL_MSG;
      render();
      return;
    }
    let peer;
    try {
      peer = await openPeer(Peer, null);
    } catch (_) {
      state.busy = '';
      state.error = CONNECT_FAIL_MSG;
      render();
      return;
    }
    state.peer = peer;
    state.role = 'guest';
    const hostId = matchLib.peerIdForCode(digits);
    const conn = peer.connect(hostId, { reliable: true, serialization: 'json' });
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      teardownNet();
      state.busy = '';
      state.error = message;
      state.screen = 'join';
      render();
    };
    const timer = setTimeout(() => fail(CONNECT_FAIL_MSG), 15000);
    peer.on('error', (err) => {
      const typ = err && err.type;
      if (typ === 'peer-unavailable') fail(ROOM_MISSING_MSG);
      else fail(CONNECT_FAIL_MSG);
    });
    conn.on('error', () => fail(CONNECT_FAIL_MSG));
    conn.on('open', () => {
      sendTo(conn, { type: 'join', name: defaultName('选手2'), charId: state.myCharId });
    });
    conn.on('data', (raw) => {
      const msg = parseMsg(raw);
      if (!msg) return;
      if (!settled && (msg.type === 'joined' || msg.type === 'rejoined' || msg.type === 'error')) {
        settled = true;
        clearTimeout(timer);
        if (msg.type === 'error') {
          teardownNet();
          state.busy = '';
          state.error = msg.message;
          state.screen = 'join';
          render();
          return;
        }
        state.conn = conn;
        state.roomCode = digits;
        state.busy = '';
      }
      if (msg.type === 'error' && !state.conn) return;
      onServer(msg);
    });
    conn.on('close', () => {
      if (!settled) {
        fail(CONNECT_FAIL_MSG);
        return;
      }
      if (state.screen === 'play' || state.screen === 'lobby') {
        state.notice = CONNECT_FAIL_MSG;
        render();
      }
    });
  }

  function hostStartMatch() {
    if (state.role !== 'host' || !state.match) return;
    const result = state.match.start(Date.now());
    if (result.error) {
      state.error = result.error;
      render();
      return;
    }
    if (result.already) return;
    armRoundTimeout(result.waitMs);
  }

  function sendAnswer(idx) {
    if (state.screen === 'solo') return;
    if (state.role === 'host' && state.match) {
      const result = state.match.answer(state.you, idx, Date.now());
      if (result && result.roundOver) armGap(result.waitMs);
      return;
    }
    sendTo(state.conn, { type: 'answer', optionIndex: idx });
  }

  function teardownNet() {
    clearHostTimers();
    try {
      if (state.conn && state.conn.open) sendTo(state.conn, { type: 'leave' });
    } catch (_) {}
    try {
      if (state.conn) state.conn.close();
    } catch (_) {}
    try {
      if (state.guestConn) state.guestConn.close();
    } catch (_) {}
    try {
      if (state.peer) state.peer.destroy();
    } catch (_) {}
    state.peer = null;
    state.conn = null;
    state.guestConn = null;
    state.guestId = null;
    state.match = null;
    state.role = null;
    state.roomCode = '';
    state.busy = '';
  }

  // ---------- Solo vs computer (fully offline; does not use PeerJS) ----------
  function startSolo() {
    const pack = packById(state.packId);
    const youName = defaultName('选手1');
    state.solo = {
      pack,
      rounds: game.pickMatchRounds(pack.questions || pack.words, 10),
      round: 0,
      limitMs: 8000,
      you: { id: 'you', name: youName, score: 0, defenseLeft: 1, missed: [], charId: state.myCharId || 'chiheng' },
      bot: { id: 'bot', name: '电脑同学', score: 0, defenseLeft: 1, missed: [], charId: fight.otherCharId(state.myCharId) },
      current: null,
      timers: [],
    };
    state.you = 'you';
    state.role = 'solo';
    state.screen = 'solo';
    resetHp([state.solo.you, state.solo.bot]);
    state.fightPoses = { left: 'idle', right: 'idle' };
    state.fightImpact = false;
    beginSoloRound();
  }

  function clearSoloTimers() {
    if (!state.solo) return;
    for (const t of state.solo.timers) clearTimeout(t);
    state.solo.timers = [];
  }

  function beginSoloRound() {
    clearSoloTimers();
    const s = state.solo;
    s.round += 1;
    if (s.round > s.rounds.length) {
      finishSolo();
      return;
    }
    const q = s.rounds[s.round - 1];
    const now = Date.now();
    s.current = {
      ...q,
      startedAt: now,
      endsAt: now + s.limitMs,
      youLocked: false,
      botLocked: false,
      youChoice: null,
      botChoice: null,
      youCorrect: false,
      botCorrect: false,
      youScore: 0,
      botScore: 0,
      youTimeout: false,
      disabledOptions: [],
      result: null,
    };
    state.fightPoses = { left: 'idle', right: 'idle' };
    state.fightImpact = false;
    applySoloPlay();
    render();
    scheduleBot(s);
    s.timers.push(setTimeout(() => endSoloRound(), s.limitMs + 30));
  }

  function scheduleBot(s) {
    const q = s.current;
    const think = 1600 + Math.random() * 4200;
    const accuracy = s.pack.id === 'poetry' ? 0.62 : 0.55;
    s.timers.push(
      setTimeout(() => {
        if (!s.current || s.current.result || s.current.botLocked) return;
        const correctFirst = Math.random() < accuracy;
        if (correctFirst) {
          lockBot(s, q.correctIndex, true);
          return;
        }
        const wrongs = q.options.map((_, i) => i).filter((i) => i !== q.correctIndex);
        const wrong = wrongs[Math.floor(Math.random() * wrongs.length)];
        if (s.bot.defenseLeft > 0) {
          s.bot.defenseLeft = 0;
          state.fightPoses = Object.assign({}, state.fightPoses, { right: 'defend' });
          state.notice = '电脑同学 触发了防御';
          applySoloPlay();
          render();
          s.timers.push(
            setTimeout(() => {
              if (!s.current || s.current.result || s.current.botLocked) return;
              const ok = Math.random() < 0.55;
              lockBot(s, ok ? q.correctIndex : wrongs.filter((i) => i !== wrong)[0] ?? wrong, ok);
            }, 600 + Math.random() * 1400)
          );
        } else {
          lockBot(s, wrong, false);
        }
      }, think)
    );
  }

  function lockBot(s, idx, correct) {
    const c = s.current;
    if (!c || c.botLocked || c.result) return;
    c.botLocked = true;
    c.botChoice = idx;
    c.botCorrect = correct;
    if (correct) {
      c.botScore = game.scoreForTime(Date.now() - c.startedAt, s.limitMs);
      s.bot.score += c.botScore;
    } else {
      c.botScore = 0;
      s.bot.missed.push({ en: c.prompt || c.en, zh: c.answer || c.zh, prompt: c.prompt || c.en, answer: c.answer || c.zh, picked: c.options[idx] });
    }
    maybeEndSoloRound();
    applySoloPlay();
    render();
  }

  function soloAnswer(idx) {
    const s = state.solo;
    const c = s.current;
    if (!c || c.youLocked || c.result) return;
    if (c.disabledOptions.includes(idx)) return;
    const correct = idx === c.correctIndex;
    if (correct) {
      c.youLocked = true;
      c.youChoice = idx;
      c.youCorrect = true;
      c.youScore = game.scoreForTime(Date.now() - c.startedAt, s.limitMs);
      s.you.score += c.youScore;
      maybeEndSoloRound();
      applySoloPlay();
      render();
      return;
    }
    if (s.you.defenseLeft > 0) {
      s.you.defenseLeft = 0;
      c.disabledOptions.push(idx);
      c.youChoice = null;
      state.fightPoses = Object.assign({}, state.fightPoses, { left: 'defend' });
      showBanner('触发防御，抵消一次');
      applySoloPlay();
      return;
    }
    c.youLocked = true;
    c.youChoice = idx;
    c.youCorrect = false;
    c.youScore = 0;
    s.you.missed.push({ en: c.prompt || c.en, zh: c.answer || c.zh, prompt: c.prompt || c.en, answer: c.answer || c.zh, picked: c.options[idx] });
    maybeEndSoloRound();
    applySoloPlay();
    render();
  }

  function maybeEndSoloRound() {
    const c = state.solo.current;
    if (c && c.youLocked && c.botLocked) endSoloRound();
  }

  function endSoloRound() {
    const s = state.solo;
    const c = s.current;
    if (!c || c.result) return;
    if (!c.youLocked) {
      c.youLocked = true;
      c.youTimeout = true;
      c.youCorrect = false;
      c.youScore = 0;
      s.you.missed.push({ en: c.prompt || c.en, zh: c.answer || c.zh, prompt: c.prompt || c.en, answer: c.answer || c.zh, picked: '未作答' });
    }
    if (!c.botLocked) {
      c.botLocked = true;
      c.botCorrect = false;
      c.botScore = 0;
      s.bot.missed.push({ en: c.prompt || c.en, zh: c.answer || c.zh, prompt: c.prompt || c.en, answer: c.answer || c.zh, picked: '未作答' });
    }
    c.result = {
      correctIndex: c.correctIndex,
      correctZh: c.answer || c.zh,
      answer: c.answer || c.zh,
      results: {
        you: { choice: c.youChoice, correct: c.youCorrect, score: c.youScore, timedOut: c.youTimeout },
        bot: { choice: c.botChoice, correct: c.botCorrect, score: c.botScore },
      },
    };
    applyFightResult(c.result.results, [s.you, s.bot]);
    applySoloPlay();
    render();
    clearSoloTimers();
    s.timers.push(
      setTimeout(() => {
        if (s.round >= s.rounds.length) finishSolo();
        else beginSoloRound();
      }, 2200)
    );
  }

  function applySoloPlay() {
    const s = state.solo;
    const c = s.current;
    state.play = {
      round: s.round,
      total: s.rounds.length,
      word: c.prompt || c.en,
      prompt: c.prompt || c.en,
      type: c.type || '',
      source: c.source || '',
      options: c.options,
      endsAt: c.endsAt,
      limitMs: s.limitMs,
      scores: { you: s.you.score, bot: s.bot.score },
      defenseLeft: { you: s.you.defenseLeft, bot: s.bot.defenseLeft },
      players: [s.you, s.bot],
      locked: c.youLocked || Boolean(c.result),
      picked: c.youChoice,
      disabledOptions: c.disabledOptions,
      result: c.result,
    };
    if (c.youLocked && !c.result) state.notice = '已锁定，等待电脑…';
    else state.notice = '';
  }

  function finishSolo() {
    clearSoloTimers();
    const s = state.solo;
    let winner = null;
    if (s.you.score > s.bot.score) winner = 'you';
    else if (s.bot.score > s.you.score) winner = 'bot';
    state.end = {
      winner,
      tie: winner == null,
      players: [s.you, s.bot],
      scores: { you: s.you.score, bot: s.bot.score },
      missed: { you: s.you.missed, bot: s.bot.missed },
    };
    applyEndPoses(state.end);
    state.screen = 'end';
    state.play = null;
    render();
  }

  function renderSolo() {
    renderPlay();
    app.querySelectorAll('.opt').forEach((btn) => {
      const clone = btn.cloneNode(true);
      btn.parentNode.replaceChild(clone, btn);
      clone.addEventListener('click', () => {
        soloAnswer(Number(clone.dataset.i));
      });
    });
  }

  loadPacks()
    .then(() => {
      if (fight && fight.preload) fight.preload();
      render();
    })
    .catch(() => {
      app.innerHTML = '<div class="panel err">题库加载失败，请刷新再试。</div>';
    });
})();
