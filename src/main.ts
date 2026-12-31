import './style.css';
import { errorText, installErrorDisplay, showError } from './core/errors';
import { Game } from './game';

installErrorDisplay();
try {
  const game = new Game(document.getElementById('view') as HTMLCanvasElement, document.getElementById('ui')!);
  if (new URLSearchParams(location.search).has('test')) (window as unknown as { game: Game }).game = game;
  await game.load();
} catch (e) {
  showError(`Stormkeeper could not start.\n${errorText(e)}`);
}
