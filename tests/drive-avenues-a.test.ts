import { it } from 'vitest';
import { driveAvenue } from './helpers/avenue';

it('проспект целиком: Абая', () => driveAvenue('Абая', /Абая/), 120000);
it('проспект целиком: Тимирязева', () => driveAvenue('Тимирязева', /Тимирязева/), 120000);
