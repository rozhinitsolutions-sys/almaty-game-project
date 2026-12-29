import { CONFIG } from './config';
import './ui/style.css';
import { Game } from './game';
import { LoadError } from './world/progress';
import { StartScreen } from './ui/start';

const query = new URLSearchParams(location.search), test = query.has('test');
const screen = new StartScreen();
const frame = (): Promise<void> => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });

try {
  const game = await Game.create(document.getElementById('view')!, frame);
  game.onLost = () => screen.fail('lost');
  if (test) Object.assign(window, { __game: game, __config: CONFIG });
  // Сценарии проверки (?test) начинаются сразу, без экрана старта; ?test&start показывает и его.
  if ((test && !query.has('start')) || game.sim.model.kind !== 'city') { game.start(); screen.hide(); } else await game.welcome(screen, frame);
  document.body.dataset.ready = '1';
} catch (error) {
  console.error(error);
  const gl = document.createElement('canvas').getContext('webgl2') !== null || 'gpu' in navigator;
  screen.fail(error instanceof LoadError ? 'network' : gl ? 'other' : 'graphics');
}
