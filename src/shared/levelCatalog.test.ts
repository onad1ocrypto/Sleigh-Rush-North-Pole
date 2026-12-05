import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL_CATALOG,
  type LevelUnlockFlags,
  countUnlockedLevels,
  isLevelUnlocked,
} from './levelCatalog';

const NONE_UNLOCKED: LevelUnlockFlags = {
  level2Unlocked: false,
  level3Unlocked: false,
  level4Unlocked: false,
  level5Unlocked: false,
  level6Unlocked: false,
  level7Unlocked: false,
  level8Unlocked: false,
  level9Unlocked: false,
  level10Unlocked: false,
};

const ALL_UNLOCKED: LevelUnlockFlags = {
  level2Unlocked: true,
  level3Unlocked: true,
  level4Unlocked: true,
  level5Unlocked: true,
  level6Unlocked: true,
  level7Unlocked: true,
  level8Unlocked: true,
  level9Unlocked: true,
  level10Unlocked: true,
};

test('LEVEL_CATALOG lists levels 1 through 10 in ascending order', () => {
  assert.equal(LEVEL_CATALOG.length, 10);
  assert.deepEqual(
    LEVEL_CATALOG.map((item) => item.id),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
});

test('fresh progress unlocks only Level 1', () => {
  assert.equal(isLevelUnlocked(1, NONE_UNLOCKED), true);
  assert.equal(isLevelUnlocked(2, NONE_UNLOCKED), false);
  assert.equal(isLevelUnlocked(10, NONE_UNLOCKED), false);
  assert.equal(countUnlockedLevels(NONE_UNLOCKED), 1);
});

test('full progress unlocks all 10 levels cleanly', () => {
  for (const item of LEVEL_CATALOG) {
    assert.equal(isLevelUnlocked(item.id, ALL_UNLOCKED), true);
  }
  assert.equal(countUnlockedLevels(ALL_UNLOCKED), 10);
});
