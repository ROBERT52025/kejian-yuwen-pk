'use strict';

const path = require('path');
const fs = require('fs');
const { scoreForTime, pickMatchRounds, choicesClash, peerIdForCode, randomDigitCode } = Object.assign(
  {},
  require('./game'),
  require('./match')
);
const { MatchRoom, ROOM_PREFIX, CONNECT_FAIL_MSG } = require('./match');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function testScoring() {
  assert(scoreForTime(0, 8000) === 100, 'instant should be 100');
  assert(scoreForTime(8000, 8000) === 20, 'timeout edge should be 20');
  assert(scoreForTime(4000, 8000) === 60, 'mid should be 60');
  assert(scoreForTime(99999, 8000) === 20, 'overtime clamped');
  assert(scoreForTime(1000, 8000) > scoreForTime(5000, 8000), 'faster scores more');
}

function testPacks() {
  const poetry = data.packs.find((p) => p.id === 'poetry');
  const wenyan = data.packs.find((p) => p.id === 'wenyan');
  const notes = data.packs.find((p) => p.id === 'notes');
  const mixed = data.packs.find((p) => p.id === 'mixed');
  assert(poetry && poetry.name === '古诗词', 'poetry pack name');
  assert(wenyan && wenyan.name === '文言文', 'wenyan pack name');
  assert(notes && notes.name === '课下注释', 'notes pack name');
  assert(mixed && mixed.name === '综合', 'mixed pack name');
  assert(poetry.questions.length >= 40, 'poetry count ' + poetry.questions.length);
  assert(wenyan.questions.length >= 40, 'wenyan count ' + wenyan.questions.length);
  assert(notes.questions.length >= 40, 'notes count ' + notes.questions.length);
  assert(mixed.questions.length >= 40, 'mixed count ' + mixed.questions.length);

  const poetryNotes = poetry.questions.filter((q) => q.type === 'note').length;
  const wenyanNotes = wenyan.questions.filter((q) => q.type === 'note').length;
  const mixedNotes = mixed.questions.filter((q) => q.type === 'note').length;
  assert(poetryNotes >= 40, 'poetry notes ' + poetryNotes);
  assert(wenyanNotes >= 40, 'wenyan notes ' + wenyanNotes);
  assert(mixedNotes >= 80, 'mixed includes many notes ' + mixedNotes);

  const ids = new Set();
  for (const pack of data.packs) {
    const seen = new Set();
    for (const q of pack.questions) {
      assert(q.id && q.prompt && q.answer, 'empty entry ' + (q && q.id));
      assert(Array.isArray(q.distractors) && q.distractors.length >= 3, 'need 3 distractors ' + q.id);
      assert(!q.distractors.includes(q.answer), 'answer in distractors ' + q.id);
      assert(new Set([q.answer, ...q.distractors]).size >= 4, 'unique preset options ' + q.id);
      if (pack.id === 'mixed') {
        assert(!ids.has(q.id), 'dup id ' + q.id);
        ids.add(q.id);
      }
      const key = q.prompt + '::' + q.answer;
      assert(!seen.has(key), 'dup prompt+answer ' + key);
      seen.add(key);
    }
    const rounds = pickMatchRounds(pack.questions, 10);
    assert(rounds.length === 10, pack.id + ' 10 rounds');
    for (const r of rounds) {
      assert(r.options.length === 4, '4 options');
      assert(r.options[r.correctIndex] === r.answer, 'correct index ' + r.prompt);
      assert(new Set(r.options).size === 4, 'unique options ' + r.prompt);
      assert(r.prompt && r.answer, 'prompt/answer present');
    }
  }
  assert(!choicesClash('有人', '或许、也许'), 'unrelated not clash');

  const blob = JSON.stringify(data);
  const required = [
    ['有人', '今或闻无罪'],
    ['等到', '比至陈'],
    ['增加', '为秦益敌'],
    ['称王', '今独王陈'],
    ['十分之六七', '十六七'],
    ['社会地位低微', '卑鄙'],
    ['表示期望', '庶'],
    ['功效', '讨贼兴复之效'],
    ['参与', '又何间焉'],
    ['间或', '时时而间进'],
    ['皇上派', '上使外将兵'],
    ['今始至陈而王之 / 示天下私', '示天下私'],
  ];
  for (const [ans, hint] of required) {
    assert(blob.includes(ans), 'missing answer ' + ans);
    assert(blob.includes(hint), 'missing hint ' + hint);
  }
}

function testNeverWrongAnswer() {
  for (const pack of data.packs) {
    for (let i = 0; i < 30; i++) {
      const rounds = pickMatchRounds(pack.questions, 10);
      for (const r of rounds) {
        const src = pack.questions.find((q) => q.prompt === r.prompt && q.answer === r.answer);
        assert(src, 'round not from bank');
        assert(r.options[r.correctIndex] === src.answer, 'would show wrong key');
        assert(!r.options.slice().filter((o, idx) => idx !== r.correctIndex).includes(src.answer), 'answer duplicated');
      }
    }
  }
}

function testRoomCodes() {
  const code = randomDigitCode();
  assert(/^\d{4}$/.test(code), '4 digit code: ' + code);
  assert(peerIdForCode('7') === ROOM_PREFIX + '0007', 'pad code');
  assert(peerIdForCode('2048') === 'kejianwenyanpk-2048', 'peer id mapping');
  assert(ROOM_PREFIX === 'kejianwenyanpk-', 'prefix distinct from English game');
  assert(/WiFi/.test(CONNECT_FAIL_MSG), 'fail copy mentions WiFi');
}

function collect(room) {
  const inbox = {};
  room.setEmitter((playerId, msg) => {
    inbox[playerId] = inbox[playerId] || [];
    inbox[playerId].push(msg);
  });
  return inbox;
}

function last(inbox, playerId, type) {
  const list = inbox[playerId] || [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].type === type) return list[i];
  }
  return null;
}

function testDefenseAndTimeout() {
  const pack = data.packs.find((p) => p.id === 'mixed');
  const room = new MatchRoom({
    packId: pack.id,
    packName: pack.name,
    pack,
    hostName: '爸爸',
    total: 10,
    roundMs: 8000,
    gapMs: 2500,
  });
  const guest = room.addGuest('儿子');
  assert(!guest.error && guest.player, 'guest joined');
  const third = room.addGuest('路人');
  assert(third.error && /满/.test(third.error), 'room full: ' + (third.error || ''));

  const inbox = collect(room);
  const hostId = room.hostId;
  const guestId = guest.player.id;
  const started = room.start(0);
  assert(started.ok && !started.error, 'match starts');
  assert(room.current, 'round open');
  assert(last(inbox, hostId, 'round').word === last(inbox, guestId, 'round').word, 'same prompt');
  assert(
    last(inbox, hostId, 'round').options.join('|') === last(inbox, guestId, 'round').options.join('|'),
    'same options'
  );

  const correct = room.current.correctIndex;
  const wrong = correct === 0 ? 1 : 0;
  const otherWrong = [0, 1, 2, 3].find((i) => i !== correct && i !== wrong);

  const def = room.answer(hostId, wrong, 500);
  assert(def.defended, 'defense triggered');
  assert(room.players[0].defenseLeft === 0, 'defense consumed');
  assert(!room.current.answers[hostId].locked, 'can pick again');
  const defMsg = last(inbox, hostId, 'defense');
  assert(defMsg && defMsg.message === '触发防御，抵消一次', 'defense copy');
  const opp = last(inbox, guestId, 'opponent_defense');
  assert(opp && opp.name === '爸爸', 'opponent notified');

  const blocked = room.answer(hostId, wrong, 700);
  assert(blocked.ignored, 'disabled option blocked');

  room.answer(hostId, otherWrong, 800);
  assert(room.current.answers[hostId].locked, 'second miss locks');
  assert(last(inbox, hostId, 'answer_ack').correct === false, 'wrong ack');

  const wait = room.finishRound('timeout', 8000);
  assert(wait > 0, 'gap after timeout');
  const result = last(inbox, guestId, 'round_result');
  assert(result.results[guestId].timedOut, 'guest timed out');
  assert(result.results[guestId].score === 0, 'timeout scores 0');
  assert(result.results[hostId].score === 0, 'wrong scores 0');
  assert(room.players.find((p) => p.id === guestId).missed[0].picked === '未作答', 'missed as 未作答');
  assert(room.players.find((p) => p.id === guestId).missed[0].prompt, 'missed has prompt');
}

function testTenRoundEnd() {
  const pack = data.packs.find((p) => p.id === 'notes');
  const room = new MatchRoom({
    packId: pack.id,
    packName: pack.name,
    pack,
    hostName: '选手1',
    total: 10,
    roundMs: 8000,
    gapMs: 2500,
  });
  const g = room.addGuest('选手2');
  const inbox = collect(room);
  const hostId = room.hostId;
  const guestId = g.player.id;
  let now = 10000;
  const started = room.start(now);
  assert(started.ok, 'start');
  assert(last(inbox, hostId, 'round').total === 10, '10 rounds planned');

  let sawCorrect = false;
  let sawWrong = false;
  let ended = null;

  for (let n = 1; n <= 10; n++) {
    assert(room.round === n, 'round ' + n);
    const q = room.current;
    assert(q.options.length === 4, '4 options in play');
    room.answer(hostId, q.correctIndex, now + 200);
    sawCorrect = true;
    let result;
    if (n === 1) {
      const wrong = q.correctIndex === 0 ? 1 : 0;
      const def = room.answer(guestId, wrong, now + 400);
      assert(def.defended, 'guest defense on first miss');
      const wrong2 = [0, 1, 2, 3].find((i) => i !== q.correctIndex && i !== wrong);
      result = room.answer(guestId, wrong2, now + 600);
      sawWrong = true;
    } else if (n === 2) {
      const wrong = q.correctIndex === 0 ? 1 : 0;
      result = room.answer(guestId, wrong, now + 400);
      sawWrong = true;
    } else {
      result = room.answer(guestId, q.correctIndex, now + 400);
    }
    assert(result.roundOver, 'round ' + n + ' finishes when both lock');
    const rr = last(inbox, hostId, 'round_result');
    assert(rr && rr.round === n, 'result for round ' + n);
    now += 8000;
    const next = room.advanceAfterGap(now);
    if (n < 10) {
      assert(!next.ended, 'not ended before 10');
      assert(room.status === 'playing', 'still playing');
    } else {
      assert(next.ended, 'ended after 10');
      ended = last(inbox, hostId, 'match_end');
    }
  }

  assert(ended, 'match_end emitted');
  assert(ended.winner === hostId, 'faster correct host wins');
  assert(ended.tie === false, 'not a tie');
  assert(typeof ended.scores[hostId] === 'number' && ended.scores[hostId] > ended.scores[guestId], 'scores');
  assert(Array.isArray(ended.missed[guestId]) && ended.missed[guestId].length >= 2, 'guest missed questions');
  assert(room.status === 'finished', 'status finished');
  assert(sawCorrect && sawWrong, 'saw both correct and wrong');
}

function testFightAndChars() {
  const fight = require('./fight');
  assert(fight.charById('chiheng').name === '赤衡', 'chiheng name');
  assert(fight.charById('lanche').name === '岚澈', 'lanche name');
  assert(fight.otherCharId('chiheng') === 'lanche', 'other char');
  const clash = fight.posesFromResults({ correct: true }, { correct: true });
  assert(clash.a === 'attack' && clash.b === 'attack', 'both correct clash');
  const hit = fight.posesFromResults({ correct: true }, { correct: false, timedOut: true });
  assert(hit.a === 'attack' && hit.b === 'hit', 'winner attacks loser is hit');
  assert(fight.hpFromMissed([]) === 10, 'full hp');
  assert(fight.hpFromMissed([1, 2, 3]) === 7, 'missed drop hp');

  const pack = data.packs.find((p) => p.id === 'poetry');
  const room = new MatchRoom({
    packId: pack.id,
    packName: pack.name,
    pack,
    hostName: '爸爸',
    hostCharId: 'chiheng',
  });
  assert(room.publicPlayers()[0].charId === 'chiheng', 'host char');
  const g = room.addGuest('儿子', 'lanche');
  assert(g.player.charId === 'lanche', 'guest char');
  const set = room.setChar(room.hostId, 'lanche');
  assert(set.ok && room.publicPlayers()[0].charId === 'lanche', 'setChar in lobby');
  room.start(0);
  const late = room.setChar(room.hostId, 'chiheng');
  assert(late.error && /开始/.test(late.error), 'cannot change mid-match');
}

function main() {
  testScoring();
  testPacks();
  testNeverWrongAnswer();
  testRoomCodes();
  testDefenseAndTimeout();
  testTenRoundEnd();
  testFightAndChars();
  console.log('unit tests ok');
}

main();
