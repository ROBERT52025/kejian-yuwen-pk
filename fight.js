'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WordPKFight = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const CHARACTERS = {
    chiheng: {
      id: 'chiheng',
      name: '赤衡',
      subtitle: '近身拳法',
      accent: 'coral',
      poses: {
        idle: 'assets/chiheng-idle.webp',
        attack: 'assets/chiheng-attack.webp',
        hit: 'assets/chiheng-hit.webp',
        defend: 'assets/chiheng-defend.webp',
        win: 'assets/chiheng-win.webp',
        lose: 'assets/chiheng-lose.webp',
        portrait: 'assets/chiheng-portrait.webp',
      },
    },
    lanche: {
      id: 'lanche',
      name: '岚澈',
      subtitle: '掌风护体',
      accent: 'teal',
      poses: {
        idle: 'assets/lanche-idle.webp',
        attack: 'assets/lanche-attack.webp',
        hit: 'assets/lanche-hit.webp',
        defend: 'assets/lanche-defend.webp',
        win: 'assets/lanche-win.webp',
        lose: 'assets/lanche-lose.webp',
        portrait: 'assets/lanche-portrait.webp',
      },
    },
  };

  const STAGE = 'assets/stage-rooftop.webp';
  const MAX_HP = 10;
  const IDS = Object.keys(CHARACTERS);

  function normalizeChar(id) {
    return CHARACTERS[id] ? id : null;
  }

  function charById(id) {
    return CHARACTERS[normalizeChar(id)] || CHARACTERS.chiheng;
  }

  function otherCharId(id) {
    const n = normalizeChar(id);
    return n === 'lanche' ? 'chiheng' : 'lanche';
  }

  function sprite(charId, pose) {
    const c = charById(charId);
    return c.poses[pose] || c.poses.idle;
  }

  function poseFromResult(self, opponent) {
    if (!self) return 'idle';
    if (self.correct) return 'attack';
    return 'hit';
  }

  function posesFromResults(a, b) {
    return {
      a: poseFromResult(a, b),
      b: poseFromResult(b, a),
    };
  }

  function hpFromMissed(missed) {
    const n = Array.isArray(missed) ? missed.length : 0;
    return Math.max(0, MAX_HP - n);
  }

  function preload() {
    const urls = [STAGE];
    for (const c of Object.values(CHARACTERS)) {
      for (const src of Object.values(c.poses)) urls.push(src);
    }
    for (const src of urls) {
      const img = new Image();
      img.src = src;
    }
  }

  return {
    CHARACTERS,
    STAGE,
    MAX_HP,
    IDS,
    normalizeChar,
    charById,
    otherCharId,
    sprite,
    poseFromResult,
    posesFromResults,
    hpFromMissed,
    preload,
  };
});
