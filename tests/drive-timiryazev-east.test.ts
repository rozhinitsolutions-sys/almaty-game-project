import { it } from 'vitest';
import { driveYards } from './helpers/cityDrive';

it('дворы у Тимирязева, восток', () => driveYards('дворы у Тимирязева, восток', 100, 2650, 800, 3450), 180000);
