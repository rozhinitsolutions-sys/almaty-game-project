import { it } from 'vitest';
import { driveAvenue } from './helpers/avenue';

it('проспект целиком: Аль-Фараби', () => driveAvenue('Аль-Фараби', /Аль-Фараби/i), 120000);
it('проспект целиком: Назарбаева', () => driveAvenue('Назарбаева', /Назарбаева/), 120000);
