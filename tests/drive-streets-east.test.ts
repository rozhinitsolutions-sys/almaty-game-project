import { it } from 'vitest';
import { driveCore } from './helpers/cityDrive';

it('все улицы восточной половины квартала', () => driveCore('улицы, восток', 12, (e) => e.rank < 4 && e.line[0]! >= 0), 110000);
