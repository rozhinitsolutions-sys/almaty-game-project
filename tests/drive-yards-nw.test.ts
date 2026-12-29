import { it } from 'vitest';
import { driveCore } from './helpers/cityDrive';

it('дворы, северо-запад', () => driveCore('дворы, северо-запад', 6, (e) => e.rank === 4 && e.line[0]! < 0 && e.line[1]! < 0), 110000);
