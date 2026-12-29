import { it } from 'vitest';
import { driveCore } from './helpers/cityDrive';

it('дворы, юго-запад', () => driveCore('дворы, юго-запад', 6, (e) => e.rank === 4 && e.line[0]! < 0 && e.line[1]! >= 0), 110000);
