import { describe, expect, it } from 'vitest';
import { groupNeedsReassignment } from '../src/lib/unit-status';

describe('groupNeedsReassignment', () => {
  it.each(['Unit 42 Inactive', 'HOMETIME - 6304', 'Home time - 6304', 'Driver terminated', 'HOME Unit 4562 Rafael Rosario', 'Home 2789 Stefan Trueit'])('flags %s', title => {
    expect(groupNeedsReassignment(title)).toBe(true);
  });

  it('does not flag a normal group', () => {
    expect(groupNeedsReassignment('PTI Unit 6304')).toBe(false);
  });

  it('does not flag a name that only contains the letters of home', () => {
    expect(groupNeedsReassignment('Unit 6304 Homer Jones')).toBe(false);
  });
});
