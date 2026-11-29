import { describe, expect, it } from 'vitest';
import { STINGS } from '../../../src/audio/stings';
import { CHARACTERS, MOMENTS, lineFor } from '../../../src/ui/characters';

describe('embellishment characters', () => {
  it('Commissar Spore gives the Last Stand line', () => {
    const said = lineFor('stand', 7);
    expect(said.character).toBe(CHARACTERS.commissar);
    expect(said.text).toBe('Yes! Yes! Use the music to turn you into the mindless killing machine. Consume. Consume all!');
  });

  it('every sting and round end has a speaker and a line, and any pick wraps into range', () => {
    for (const moment of [...Object.keys(STINGS), 'victory', 'defeat'] as (keyof typeof MOMENTS)[]) {
      for (const pick of [0, 1, 2.7, 99, -3]) expect(lineFor(moment, pick).text).toMatch(/\S/);
    }
    expect(lineFor('rally', 1).text).toBe(MOMENTS.rally.lines[1]);
  });
});
