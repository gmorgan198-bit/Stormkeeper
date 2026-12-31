import './style.css';
import { errorText, installErrorDisplay, showError } from './core/errors';
import { Game } from './game';

installErrorDisplay();
try {
  const game = new Game(document.getElementById('view') as HTMLCanvasElement, document.getElementById('ui')!);
  if (new URLSearchParams(location.search).has('test')) {
    const { waveParity } = await import('./world/waveParity');
    Object.assign(window, { game, waveParity: () => waveParity(game.renderer, game.waves) });
  }
  await game.load();
} catch (e) {
  showError(`Stormkeeper could not start.\n${errorText(e)}`);
}
