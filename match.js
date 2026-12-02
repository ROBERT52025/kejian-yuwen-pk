'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./game'));
  } else {
    root.WordPKMatch = factory(root.WordPKGame);
  }
})(typeof self !== 'undefined' ? self : this, function (game) {
  const { pickMatchRounds, scoreForTime } = game;

  const ROOM_PREFIX = 'kejianwenyanpk-';
  const CONNECT_FAIL_MSG =
    '连不上对方，请确认两台都连着同一个 WiFi 后再试，或先用单机模式';
  const ROOM_MISSING_MSG =
    '房间不存在，请核对房间号。若号码无误，请确认两台都连着同一个 WiFi 后再试，或先用单机模式';

  function peerIdForCode(code) {
    const digits = String(code || '').replace(/\D/g, '').slice(0, 4).padStart(4, '0');
    return ROOM_PREFIX + digits;
  }

  function randomDigitCode(exclude) {
    for (let i = 0; i < 80; i++) {
      const c = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
      if (!exclude || !exclude.has(c)) return c;
    }
    return String(Math.floor(Math.random() * 10000)).padStart(4, '0');
  }

  function newId() {
    return (
      'p' +
      Math.random().toString(36).slice(2, 10) +
      Math.random().toString(36).slice(2, 6)
    );
  }

  function safeName(name, fallback) {
    const n = String(name || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 12);
    return n || fallback;
  }

  class MatchRoom {
    constructor(opts) {
      const o = opts || {};
      this.packId = o.packId || 'mixed';
      this.packName = o.packName || '';
      this.pack = o.pack;
      this.total = o.total == null ? 10 : o.total;
      this.roundMs = o.roundMs == null ? 8000 : o.roundMs;
      this.gapMs = o.gapMs == null ? 2500 : o.gapMs;
      this.status = 'lobby';
      this.players = [];
      this.hostId = null;
      this.round = 0;
      this.rounds = [];
      this.current = null;
      this._emit = null;

      const host = this._makePlayer(safeName(o.hostName, '选手1'), o.hostCharId || null);
      this.hostId = host.id;
      this.players.push(host);
    }

    setEmitter(fn) {
      this._emit = fn;
    }

    emit(playerId, type, payload) {
      const msg = Object.assign({ type: type }, payload || {});
      if (this._emit) this._emit(playerId, msg);
      return msg;
    }

    broadcast(type, payload) {
      const msgs = [];
      for (const p of this.players) {
        msgs.push(this.emit(p.id, type, payload));
      }
      return msgs;
    }

    publicPlayers() {
      return this.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        defenseLeft: p.defenseLeft,
        connected: p.connected,
        isHost: p.id === this.hostId,
        charId: p.charId || null,
      }));
    }

    publicState() {
      return {
        packId: this.packId,
        packName: this.packName,
        status: this.status,
        hostId: this.hostId,
        players: this.publicPlayers(),
        round: this.round,
        total: this.total,
      };
    }

    _makePlayer(name, charId) {
      return {
        id: newId(),
        name: name,
        score: 0,
        defenseLeft: 1,
        connected: true,
        missed: [],
        charId: charId || null,
      };
    }

    addGuest(name, charId) {
      if (this.status === 'finished') {
        return { error: '这局已经结束，请重新开房间' };
      }
      if (this.status === 'playing') {
        const disconnected = this.players.find((p) => p.id !== this.hostId && !p.connected);
        if (disconnected) {
          disconnected.connected = true;
          disconnected.name = safeName(name, disconnected.name);
          if (charId) disconnected.charId = charId;
          return { player: disconnected, rejoined: true };
        }
        return { error: '对战已经开始，无法加入' };
      }
      if (this.players.length >= 2) {
        return { error: '房间已满' };
      }
      const player = this._makePlayer(safeName(name, '选手2'), charId || null);
      if (player.name === this.players[0].name) {
        player.name = player.name === '选手2' ? '选手乙' : player.name + '2';
      }
      this.players.push(player);
      return { player: player };
    }

    setChar(playerId, charId) {
      if (this.status === 'playing') {
        return { error: '对战已经开始' };
      }
      const p = this.findPlayer(playerId);
      if (!p) return { error: '找不到选手' };
      p.charId = charId || null;
      return { ok: true, players: this.publicPlayers() };
    }

    markDisconnected(playerId) {
      const p = this.players.find((x) => x.id === playerId);
      if (p) p.connected = false;
      return p || null;
    }

    markConnected(playerId) {
      const p = this.players.find((x) => x.id === playerId);
      if (p) p.connected = true;
      return p || null;
    }

    findPlayer(playerId) {
      return this.players.find((p) => p.id === playerId) || null;
    }

    start(now) {
      const t = now == null ? Date.now() : now;
      if (this.players.length < 2) {
        return { error: '还要再等一位对手' };
      }
      if (this.status === 'playing') {
        return { ok: true, already: true };
      }
      const bank = this.pack && (this.pack.questions || this.pack.words);
      if (!bank) {
        return { error: '题库还没准备好' };
      }
      this.rounds = pickMatchRounds(bank, this.total);
      this.total = this.rounds.length;
      this.round = 0;
      this.status = 'playing';
      for (const p of this.players) {
        p.score = 0;
        p.defenseLeft = 1;
        p.missed = [];
      }
      const waitMs = this.beginRound(t);
      return { ok: true, waitMs: waitMs };
    }

    beginRound(now) {
      const t = now == null ? Date.now() : now;
      this.round += 1;
      const q = this.rounds[this.round - 1];
      this.current = {
        en: q.prompt,
        zh: q.answer,
        prompt: q.prompt,
        answer: q.answer,
        type: q.type || '',
        source: q.source || '',
        options: q.options,
        correctIndex: q.correctIndex,
        startedAt: t,
        endsAt: t + this.roundMs,
        answers: {},
        finished: false,
      };
      for (const p of this.players) {
        this.current.answers[p.id] = {
          choice: null,
          locked: false,
          usedDefense: false,
          correct: false,
          score: 0,
          disabledOptions: [],
          at: null,
          timedOut: false,
        };
      }
      this.broadcast('round', {
        round: this.round,
        total: this.total,
        word: q.prompt,
        prompt: q.prompt,
        qType: q.type || '',
        source: q.source || '',
        options: q.options,
        endsAt: this.current.endsAt,
        serverNow: t,
        limitMs: this.roundMs,
        players: this.publicPlayers(),
        scores: Object.fromEntries(this.players.map((p) => [p.id, p.score])),
        defenseLeft: Object.fromEntries(this.players.map((p) => [p.id, p.defenseLeft])),
      });
      return this.roundMs + 50;
    }

    answer(playerId, optionIndex, now) {
      const t = now == null ? Date.now() : now;
      if (this.status !== 'playing' || !this.current || this.current.finished) {
        return { ignored: true };
      }
      const player = this.findPlayer(playerId);
      if (!player) return { ignored: true };
      const c = this.current;
      const rec = c.answers[player.id];
      if (!rec || rec.locked) return { ignored: true };

      const idx = Number(optionIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= c.options.length) {
        return { ignored: true };
      }
      if (rec.disabledOptions.indexOf(idx) !== -1) return { ignored: true };
      if (t > c.endsAt + 400) return { ignored: true };

      const correct = idx === c.correctIndex;
      rec.choice = idx;
      rec.at = t;

      if (correct) {
        rec.locked = true;
        rec.correct = true;
        rec.score = scoreForTime(t - c.startedAt, this.roundMs);
        player.score += rec.score;
        this.emit(player.id, 'answer_ack', {
          locked: true,
          correct: true,
          optionIndex: idx,
        });
        return this._maybeFinish(t);
      }

      if (player.defenseLeft > 0 && !rec.usedDefense) {
        player.defenseLeft -= 1;
        rec.usedDefense = true;
        rec.disabledOptions.push(idx);
        rec.choice = null;
        rec.locked = false;
        this.emit(player.id, 'defense', {
          message: '触发防御，抵消一次',
          disabledOptions: rec.disabledOptions.slice(),
          defenseLeft: player.defenseLeft,
        });
        const defenseLeft = Object.fromEntries(
          this.players.map((x) => [x.id, x.defenseLeft])
        );
        for (const p of this.players) {
          if (p.id !== player.id) {
            this.emit(p.id, 'opponent_defense', {
              name: player.name,
              defenseLeft: defenseLeft,
            });
          }
        }
        return { roundOver: false, defended: true };
      }

      rec.locked = true;
      rec.correct = false;
      rec.score = 0;
      this.emit(player.id, 'answer_ack', {
        locked: true,
        correct: false,
        optionIndex: idx,
      });
      return this._maybeFinish(t);
    }

    _maybeFinish(now) {
      if (!this.current || this.current.finished) return { roundOver: false };
      const allLocked = this.players.every((p) => this.current.answers[p.id].locked);
      if (allLocked) {
        const waitMs = this.finishRound('all', now);
        return { roundOver: true, waitMs: waitMs };
      }
      return { roundOver: false };
    }

    finishRound(reason, now) {
      const t = now == null ? Date.now() : now;
      if (!this.current || this.current.finished) return 0;
      this.current.finished = true;

      const c = this.current;
      for (const p of this.players) {
        const rec = c.answers[p.id];
        if (!rec.locked) {
          rec.locked = true;
          rec.correct = false;
          rec.score = 0;
          rec.timedOut = true;
        }
        if (!rec.correct) {
          p.missed.push({
            en: c.prompt || c.en,
            zh: c.answer || c.zh,
            prompt: c.prompt || c.en,
            answer: c.answer || c.zh,
            picked: rec.choice != null ? c.options[rec.choice] : '未作答',
          });
        }
      }

      const results = {};
      for (const p of this.players) {
        const rec = c.answers[p.id];
        results[p.id] = {
          choice: rec.choice,
          correct: rec.correct,
          score: rec.score,
          timedOut: Boolean(rec.timedOut),
          usedDefense: rec.usedDefense,
        };
      }

      this.broadcast('round_result', {
        reason: reason,
        round: this.round,
        total: this.total,
        word: c.prompt || c.en,
        prompt: c.prompt || c.en,
        qType: c.type || '',
        source: c.source || '',
        options: c.options,
        correctIndex: c.correctIndex,
        correctZh: c.answer || c.zh,
        answer: c.answer || c.zh,
        results: results,
        players: this.publicPlayers(),
        scores: Object.fromEntries(this.players.map((p) => [p.id, p.score])),
      });

      const leftover = Math.max(0, c.endsAt - t);
      const wait = reason === 'timeout' ? Math.min(this.gapMs, 1800) : this.gapMs;
      return wait + Math.min(leftover, 200);
    }

    advanceAfterGap(now) {
      if (this.status !== 'playing') return { ended: this.status === 'finished' };
      if (this.round >= this.total) {
        this.endMatch();
        return { ended: true };
      }
      const waitMs = this.beginRound(now);
      return { ended: false, waitMs: waitMs };
    }

    endMatch() {
      this.status = 'finished';
      const scores = this.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
      }));
      scores.sort((a, b) => b.score - a.score);
      let winner = null;
      if (scores.length >= 2 && scores[0].score !== scores[1].score) {
        winner = scores[0].id;
      }
      const missed = Object.fromEntries(this.players.map((p) => [p.id, p.missed]));
      this.broadcast('match_end', {
        winner: winner,
        tie: winner == null,
        players: this.publicPlayers(),
        scores: Object.fromEntries(this.players.map((p) => [p.id, p.score])),
        missed: missed,
      });
    }

    snapshotFor(playerId) {
      if (this.status !== 'playing' || !this.current) return null;
      const c = this.current;
      const mine = c.answers[playerId];
      return {
        round: this.round,
        total: this.total,
        word: c.prompt || c.en,
        prompt: c.prompt || c.en,
        qType: c.type || '',
        source: c.source || '',
        options: c.options,
        endsAt: c.endsAt,
        serverNow: Date.now(),
        limitMs: this.roundMs,
        scores: Object.fromEntries(this.players.map((p) => [p.id, p.score])),
        defenseLeft: Object.fromEntries(this.players.map((p) => [p.id, p.defenseLeft])),
        players: this.publicPlayers(),
        locked: Boolean(mine && mine.locked),
        disabledOptions: mine && mine.disabledOptions ? mine.disabledOptions.slice() : [],
        result: c.finished ? { correctIndex: c.correctIndex, correctZh: c.answer || c.zh, answer: c.answer || c.zh } : null,
      };
    }
  }

  return {
    MatchRoom,
    ROOM_PREFIX,
    CONNECT_FAIL_MSG,
    ROOM_MISSING_MSG,
    peerIdForCode,
    randomDigitCode,
    safeName,
    newId,
  };
});
