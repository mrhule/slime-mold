/**
 * Spoken-word stings: short narrated pieces played over the music at the big turns of a round
 * (docs/opera-prompts.md). The director below decides when from plain numbers, with no world access,
 * and the rally (first contact with an enemy) plays at most once a round. The doom stings may come back, but not twice within
 * DOOM_REPEAT seconds, and the fading one only after the mold has recovered since it last played.
 */

export type StingId = 'fading' | 'stand' | 'rally' | 'again';

/** the two recordings, one picked at random each time, when the molds meet again (a new contact a minute or more after the last) */
export const AGAIN_FILES = ['second-contact-option-1.mp3', 'second-contact-option-2.mp3'] as const;

export interface StingDef {
  id: StingId;
  /** file in public/operas */
  file: string;
  /** the narrator card's heading */
  title: string;
  /** the narrator card's text (the words of the recording) */
  caption: string;
  /** a big popup shown as the sting starts, to say why the music changed; an empty `sub` is filled with the director's reason */
  announce?: { heading: string; sub: string };
}

export const STINGS: Record<StingId, StingDef> = {
  fading: {
    id: 'fading',
    file: 'doom-fading.mp3',
    title: 'A strategic shrinking',
    caption: 'The veins grow thin... the light grows dim... and still, the mold endures. But for how long?',
    announce: { heading: 'Advancing inward!', sub: '' },
  },
  stand: {
    id: 'stand',
    file: 'doom-stand.mp3',
    title: 'The Ministry demands a last stand',
    caption: 'They have taken our fields. They have taken our roots. But they will NOT take... THE KINGDOM.',
    announce: { heading: 'Not one spore back!', sub: '' },
  },
  rally: {
    id: 'rally',
    file: 'doom-rally.mp3',
    title: 'The glorious tide has turned',
    caption: 'Mold! The tide has turned! The leaves tremble! The snails retreat! Spread, and the whole forest floor shall be OURS!',
    announce: { heading: 'The enemy is sighted!', sub: '' },
  },
  again: {
    id: 'again',
    file: AGAIN_FILES[0],
    title: 'The enemy returns, as predicted',
    caption: 'They remember too, little mold... the rivals have grown. But so... have we. Spread! Spread, and let them REMEMBER... the weight of the mold!',
    announce: { heading: 'They dare return!', sub: '' },
  },
};

/** the song played as a new round begins after a victory; the director never picks it, main.ts plays it on the round change */
export const ROUND_SONG: StingDef = {
  id: 'rally',
  file: 'The_Spores_Remember.mp3',
  title: 'The spores remember (by decree)',
  caption: 'The battle is over... the fields lie quiet... and beneath the leaves, the mold rests. But the spores... the spores remember. Rise, little mold! The forest floor awaits! Spread... and spread... AGAIN!',
  announce: { heading: 'Onward, to the next floor!', sub: 'The spores remember. The spores are required to remember.' },
};

/** what the director reads each frame: plain values */
export interface StingSnapshot {
  /** game seconds into the round (does not run while paused) */
  seconds: number;
  /** false in menus, when paused or after the round ends */
  playing: boolean;
  /** the player's vein cells, and the cells of all living rivals together */
  playerCells: number;
  enemyCells: number;
  /** the player's cells touching an enemy cell (zero until the molds first meet) */
  frontCells: number;
}

/** a new contact counts as meeting again only this long after the last contact that played a sting or video */
const REMEET = 60;

/** no sting in the first seconds of a round, and none within this long of the last one */
const QUIET_START = 45;
const COOLDOWN = 60;
/** the same doom sting does not repeat within this long */
const DOOM_REPEAT = 120;
/** fading: the mold is down to this share of the most cells it has held, once it has held enough to matter */
const FADING_SHARE = 0.4;
const FADING_PEAK = 25;
/** the last stand: the player's share of all living veins (theirs plus the enemies') gained this much, then lost this much from the top */
const STAND_GAIN = 0.04;
const STAND_LOSS = 0.03;
/** the last stand does not play when the player's share has climbed this much over the recovery window */
const RECOVER_WINDOW = 10;
const COMEBACK_WINDOW = 20;
const RECOVER_MIN_SPAN = 2;
const RECOVER_MARGIN = 0.01;
/** first contact while the player holds less than this share of all veins is an attack, not a rally: the last stand plays instead */
const CONTACT_LOSING = 0.4;
/** fading also plays when the player is down to this share against rivals who hold at least FADING_PEAK cells */
const OUTGUNNED_SHARE = 0.25;

export class StingDirector {
  /** the rally has played this round */
  private rallied = false;
  /** when each doom sting last played, and whether the mold has grown back since the fading one */
  private doomAt = new Map<StingId, number>();
  private recovered = true;
  private lastAt = -Infinity;
  private peakCells = 0;
  private low = Infinity;
  private high = 0;
  private highCells = 0;
  private prevCells = 0;
  private prevShare: number | null = null;
  /** why the last sting was picked, in words for the player */
  lastReason = '';
  /** the recording to play for the last pick (the "again" sting alternates between two) */
  lastFile: string | null = null;
  /** the molds are touching now, and a new contact is waiting for its sting */
  private touching = false;
  /** the molds have touched at least once this round */
  private met = false;
  private againPending = false;
  /** when the last contact that had a sting or video began, in round seconds */
  private lastContactAt = -Infinity;
  /** the player's share and size over the last several seconds, to tell a collapse from a comeback */
  private history: { t: number; share: number; cells: number }[] = [];

  /** `random` picks between the two "again" recordings; tests pass their own */
  constructor(private readonly random: () => number = Math.random) {}

  /** a new round: everything may play again */
  rebase(): void {
    this.rallied = false;
    this.doomAt.clear();
    this.recovered = true;
    this.lastAt = -Infinity;
    this.peakCells = 0;
    this.low = Infinity;
    this.high = 0;
    this.highCells = 0;
    this.prevCells = 0;
    this.prevShare = null;
    this.touching = false;
    this.met = false;
    this.againPending = false;
    this.lastContactAt = -Infinity;
    this.history = [];
  }

  /** the first contact was marked some other way (a video), so the rally and the last stand do not also play for it */
  useContact(seconds: number): void {
    this.rallied = true;
    this.lastContactAt = seconds;
    this.touching = true;
    this.met = true;
  }

  /** the sting could not play (audio blocked or muted): let it come up again later */
  release(id: StingId): void {
    if (id === 'again') this.againPending = this.touching;
    else if (id === 'rally') this.rallied = false;
    else this.doomAt.delete(id);
  }

  update(s: StingSnapshot): StingId | null {
    if (!s.playing) return null;
    this.peakCells = Math.max(this.peakCells, s.playerCells);
    const total = s.playerCells + s.enemyCells;
    const share = total > 0 ? s.playerCells / total : 0;

    // watch for a push that was pushed back, every frame, whether or not a sting may play now. Only a fight
    // counts: while the molds are apart the share moves just because one grows faster, which is no push at all.
    // Likewise, if the player's own mold did not actually lose cells since the peak of the push, another rival
    // booming elsewhere is not being pushed back.
    let pushedBack = false;
    let slipFromHigh = 0;
    if (s.frontCells === 0) {
      this.low = share;
      this.high = 0;
      this.highCells = 0;
    } else {
      this.low = Math.min(this.low, share);
      if (share > this.low + STAND_GAIN && share >= this.high) {
        this.high = share;
        this.highCells = s.playerCells;
      }
      if (this.high > 0 && this.high - share >= STAND_LOSS) {
        slipFromHigh = this.high - share;
        if (s.playerCells < this.highCells) pushedBack = true;
        this.low = share;
        this.high = 0;
        this.highCells = 0;
      }
    }
    // a mold already winning ground back is not making a last stand: compare with both the short recovery window
    // and a longer comeback window (so a small skirmish dip during a sustained comeback still counts as winning back)
    this.history.push({ t: s.seconds, share, cells: s.playerCells });
    while (this.history.length > 1 && (this.history[1] as { t: number }).t <= s.seconds - COMEBACK_WINDOW) this.history.shift();
    const longAgo = this.history[0] as { t: number; share: number; cells: number };
    let shortAgo = longAgo;
    for (const h of this.history) {
      if (h.t <= s.seconds - RECOVER_WINDOW) shortAgo = h;
      else break;
    }
    const shortSpan = s.seconds - shortAgo.t;
    const shortRecovering = shortSpan >= RECOVER_MIN_SPAN && share > shortAgo.share + RECOVER_MARGIN && s.playerCells >= shortAgo.cells;
    const longGain = share - longAgo.share;
    const longRecovering =
      s.seconds - longAgo.t >= RECOVER_MIN_SPAN &&
      longGain > RECOVER_MARGIN &&
      s.playerCells > longAgo.cells &&
      (slipFromHigh === 0 || slipFromHigh < longGain);
    const risingNow = this.prevShare !== null && share > this.prevShare + 0.005 && s.playerCells > this.prevCells;
    const recovering = shortRecovering || longRecovering || risingNow;
    this.prevCells = s.playerCells;
    this.prevShare = share;

    if (s.playerCells > this.peakCells * FADING_SHARE * 1.5) this.recovered = true;
    // first contact with an enemy mold ("the tide has turned") may come at any time, even early
    const contact = s.frontCells > 0 && !this.rallied;
    // a new contact after the first one, a minute or more after the last, waits here for its sting
    const touching = s.frontCells > 0;
    if (touching && !this.touching && this.rallied && s.seconds - this.lastContactAt >= REMEET) this.againPending = true;
    if (!touching) this.againPending = false;
    this.touching = touching;
    if (touching) this.met = true;
    if (s.seconds - this.lastAt < COOLDOWN || (s.seconds < QUIET_START && !contact)) return null;
    // losing by a lot to rivals, whatever the mold's own best size was
    // (only once the molds have actually met: rivals the player has never touched say nothing about how it is doing)
    const outgunned = this.met && s.enemyCells >= FADING_PEAK && share <= OUTGUNNED_SHARE;
    let pick: StingId | null = null;
    let reason = '';
    const shrunk = this.peakCells >= FADING_PEAK && s.playerCells <= this.peakCells * FADING_SHARE;
    if (contact) {
      // met while already behind: the enemy is attacking, so the last stand plays and the rally is used up
      if (share < CONTACT_LOSING && !recovering) {
        this.rallied = true;
        pick = 'stand';
        reason = `A rival hit you while you were behind: you hold ${Math.round(share * 100)}% of the veins.`;
      } else {
        pick = 'rally';
        reason = 'Your mold has made first contact with a rival mold.';
      }
    } else if ((shrunk || outgunned) && this.recovered) {
      pick = 'fading';
      reason = shrunk ? 'Your mold has shrunk to a fraction of its best size.' : `Rivals hold far more than you: you have ${Math.round(share * 100)}% of the veins.`;
    } else if (pushedBack && !recovering) {
      pick = 'stand';
      reason = 'A rival pushed you back from ground you had won.';
    } else if (this.againPending) {
      pick = 'again';
      reason = 'Your mold has met a rival again, a minute or more after the last contact.';
    }
    if (!pick) return null;
    if (pick === 'again') {
      this.againPending = false;
      this.lastContactAt = s.seconds;
      this.lastFile = AGAIN_FILES[Math.min(AGAIN_FILES.length - 1, Math.floor(this.random() * AGAIN_FILES.length))] as string;
    } else if (pick === 'rally') {
      if (this.rallied) return null;
      this.rallied = true;
      this.lastContactAt = s.seconds;
    } else {
      const last = this.doomAt.get(pick);
      if (last !== undefined && s.seconds - last < DOOM_REPEAT) return null;
      this.doomAt.set(pick, s.seconds);
      if (pick === 'fading') this.recovered = false;
    }
    this.lastAt = s.seconds;
    this.lastReason = reason;
    return pick;
  }
}
