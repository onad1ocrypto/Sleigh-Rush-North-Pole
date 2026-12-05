import type { LevelId } from './gameCore';

export interface LevelUnlockFlags {
  level2Unlocked: boolean;
  level3Unlocked: boolean;
  level4Unlocked: boolean;
  level5Unlocked: boolean;
  level6Unlocked: boolean;
  level7Unlocked: boolean;
  level8Unlocked: boolean;
  level9Unlocked: boolean;
  level10Unlocked: boolean;
}

export interface LevelCatalogItem {
  id: LevelId;
  label: string;
  name: string;
}

export const LEVEL_CATALOG: readonly LevelCatalogItem[] = [
  { id: 1, label: '01', name: 'North Pole Run' },
  { id: 2, label: '02', name: 'Aurora Sky' },
  { id: 3, label: '03', name: 'Pine Forest' },
  { id: 4, label: '04', name: 'Aurora Flight' },
  { id: 5, label: '05', name: 'Twisty Road' },
  { id: 6, label: '06', name: 'Storm Flight' },
  { id: 7, label: '07', name: 'Twilight Village Loop' },
  { id: 8, label: '08', name: 'Deep Pine Descent' },
  { id: 9, label: '09', name: 'Whiteout Village Run' },
  { id: 10, label: '10', name: 'Final Aurora Delivery' },
] as const;

export function isLevelUnlocked(id: LevelId, flags: LevelUnlockFlags): boolean {
  switch (id) {
    case 1:
      return true;
    case 2:
      return flags.level2Unlocked;
    case 3:
      return flags.level3Unlocked;
    case 4:
      return flags.level4Unlocked;
    case 5:
      return flags.level5Unlocked;
    case 6:
      return flags.level6Unlocked;
    case 7:
      return flags.level7Unlocked;
    case 8:
      return flags.level8Unlocked;
    case 9:
      return flags.level9Unlocked;
    case 10:
      return flags.level10Unlocked;
  }
}

export function countUnlockedLevels(flags: LevelUnlockFlags): number {
  let count = 0;
  for (const item of LEVEL_CATALOG) {
    if (isLevelUnlocked(item.id, flags)) count += 1;
  }
  return count;
}
