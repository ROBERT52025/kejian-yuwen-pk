'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WordPKGame = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function normalizeChoice(s) {
    return String(s || '')
      .replace(/（.*?）|\(.*?\)/g, '')
      .replace(/\s+/g, '')
      .trim();
  }

  function choicesClash(a, b) {
    const na = normalizeChoice(a);
    const nb = normalizeChoice(b);
    if (!na || !nb) return true;
    if (na === nb) return true;
    if (na.includes(nb) || nb.includes(na)) return true;
    return false;
  }

  function questionBank(packOrList) {
    if (!packOrList) return [];
    if (Array.isArray(packOrList)) return packOrList;
    return packOrList.questions || packOrList.words || [];
  }

  function uniquePush(list, used, value) {
    const key = normalizeChoice(value);
    if (!key || used.has(key)) return false;
    if ([...used].some((u) => u.includes(key) || key.includes(u))) return false;
    used.add(key);
    list.push(value);
    return true;
  }

  function pickDistractors(question, bank, count) {
    const need = count == null ? 3 : count;
    const answer = question.answer;
    const picked = [];
    const used = new Set([normalizeChoice(answer)]);

    const preset = Array.isArray(question.distractors) ? question.distractors : [];
    for (const d of preset) {
      if (choicesClash(d, answer)) continue;
      uniquePush(picked, used, d);
      if (picked.length === need) return picked;
    }

    const sameType = shuffle(
      bank.filter((q) => q && q.id !== question.id && q.answer && !choicesClash(q.answer, answer))
    );
    const prefer = sameType.filter((q) => q.type === question.type);
    const rest = sameType.filter((q) => q.type !== question.type);
    for (const q of prefer.concat(rest)) {
      uniquePush(picked, used, q.answer);
      if (picked.length === need) break;
    }
    return picked;
  }

  function buildRound(question, bank) {
    let distractors = pickDistractors(question, bank, 3);
    if (distractors.length < 3) {
      const extra = bank
        .filter((q) => q && q.id !== question.id && q.answer && q.answer !== question.answer)
        .map((q) => q.answer);
      for (const zh of shuffle(extra)) {
        if (distractors.indexOf(zh) === -1 && !choicesClash(zh, question.answer)) {
          distractors.push(zh);
        }
        if (distractors.length === 3) break;
      }
    }
    const options = shuffle([question.answer, ...distractors.slice(0, 3)]);
    return {
      id: question.id,
      type: question.type || '',
      source: question.source || '',
      prompt: question.prompt,
      answer: question.answer,
      options,
      correctIndex: options.indexOf(question.answer),
    };
  }

  function pickMatchRounds(bank, n) {
    const count = n == null ? 10 : n;
    const list = questionBank(bank);
    if (!list || list.length < 4) {
      throw new Error('题库太小，无法出题');
    }
    const selected = shuffle(list).slice(0, Math.min(count, list.length));
    return selected.map((q) => buildRound(q, list));
  }

  function scoreForTime(elapsedMs, limitMs) {
    const t = Math.min(Math.max(0, elapsedMs), limitMs);
    return Math.max(20, Math.round(100 - (t / limitMs) * 80));
  }

  return {
    shuffle,
    normalizeChoice,
    choicesClash,
    questionBank,
    pickDistractors,
    buildRound,
    pickMatchRounds,
    scoreForTime,
    // aliases kept so older tests/helpers can still require them
    normalizeGloss: normalizeChoice,
    glossesClash: choicesClash,
  };
});
