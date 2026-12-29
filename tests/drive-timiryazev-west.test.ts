import { it } from 'vitest';
import { driveYards } from './helpers/cityDrive';

it('дворы у Тимирязева, запад', () => driveYards('дворы у Тимирязева, запад', -600, 2650, 100, 3450), 180000);
