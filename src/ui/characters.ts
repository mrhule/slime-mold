/**
 * The embellishments' cast (docs/design-language.md 5C): a proposal, not yet approved and with no
 * art. Each character is plain data, so renaming one or swapping the badge for a portrait later
 * touches only this file. The lines are deadpan patriotic propaganda; plain gameplay text stays plain.
 */

export type CharacterId = 'mortimer' | 'narrator' | 'commissar' | 'warlord';

export interface Character {
  name: string;
  /** a short title under the name */
  role: string;
  /** shown in the placeholder badge until there is a portrait */
  initials: string;
  /** the badge colour */
  color: string;
}

export const CHARACTERS: Record<CharacterId, Character> = {
  mortimer: { name: 'Mortimer P. Mold', role: 'Hero of the Forest Floor', initials: 'MM', color: '#f2c744' },
  narrator: { name: 'The Narrator', role: 'Naturalist. Beetle. Witness.', initials: 'N', color: '#c9b78a' },
  commissar: { name: 'Commissar Spore', role: 'Ministry of Spreading', initials: 'CS', color: '#e8872b' },
  warlord: { name: 'The Rival Warlord', role: 'Enemy of the Spores', initials: 'RW', color: '#4fb0e8' },
};

/** the big moments a character speaks at: the director's stings plus the end of a round */
export type Moment = 'fading' | 'stand' | 'rally' | 'again' | 'victory' | 'defeat';

export const MOMENTS: Record<Moment, { who: CharacterId; lines: readonly string[] }> = {
  rally: {
    who: 'mortimer',
    lines: [
      'Citizens of the damp! The enemy has been sighted. Glory has never been so close, or so slimy.',
      'Every vein a volunteer! Every spore a patriot! Forward, to the crumbs of destiny!',
    ],
  },
  again: {
    who: 'warlord',
    lines: [
      'You again, little yellow smear? My plates are polished. My hunger is official.',
      'The Glorious Blue Network remembers. The Glorious Blue Network is annoyed.',
    ],
  },
  fading: {
    who: 'narrator',
    lines: [
      'A temporary strategic shrinking, the Ministry assures us. I am told to call it "advancing inward".',
      'The colony grows smaller, which official sources describe as "more concentrated, and therefore stronger".',
    ],
  },
  stand: {
    who: 'commissar',
    lines: ['Yes! Yes! Use the music to turn you into the mindless killing machine. Consume. Consume all!'],
  },
  victory: {
    who: 'mortimer',
    lines: [
      'The forest floor is ours! As was foretold by me, several minutes ago!',
      'Another glorious victory for the people of the mold. Medals will be grown at once.',
    ],
  },
  defeat: {
    who: 'narrator',
    lines: [
      'The colony has been liberated of its territory. The Ministry calls it a tactical nap.',
      'And so the mold returns to the soil, from which, I am assured, it will be back. Probably angrier.',
    ],
  },
};

/** who speaks at a moment and which of their lines: `pick` chooses among them (any integer, wrapped) */
export function lineFor(moment: Moment, pick = 0): { character: Character; text: string } {
  const m = MOMENTS[moment];
  const n = m.lines.length;
  return { character: CHARACTERS[m.who], text: m.lines[((Math.floor(pick) % n) + n) % n] as string };
}
